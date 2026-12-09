//! Local-first persistence for recently viewed pages and external files.
//!
//! Stored per workspace in `.internal/recent.json` so it survives restarts and
//! full index rebuilds (`reindex_all`), while remaining isolated per workspace.

use std::fs;
use std::path::Path;

use chrono::Utc;
use serde::{Deserialize, Serialize};

use crate::error::Result;
use crate::fs_atomic::{atomic_write_bytes, strip_windows_verbatim_prefix};
use crate::workspace::Workspace;

const RECENT_VIEWS_FILE: &str = "recent.json";
/// Maximum number of recently viewed items persisted per workspace.
pub const MAX_RECENT_VIEWS: usize = 30;

/// Kind of recently viewed document.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RecentViewKind {
    Page,
    Stream,
    External,
}

/// One persisted entry in the workspace's recent-view history.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RecentViewEntry {
    /// Deduplication key: document ID for workspace items, canonical path for external files.
    pub key: String,
    pub kind: RecentViewKind,
    /// Document ID for workspace pages/stream notes, `None` for external files.
    pub doc_id: Option<String>,
    /// Workspace-relative path for workspace items, or canonical absolute path for external files.
    pub path: String,
    pub title: String,
    /// Unix epoch milliseconds when last opened/viewed.
    pub viewed_ms: i64,
    /// Workspace root path where this item was viewed.
    pub workspace_path: String,
}

/// Input payload when recording a document view.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RecordRecentViewInput {
    pub key: String,
    pub kind: RecentViewKind,
    pub doc_id: Option<String>,
    pub path: String,
    pub title: String,
}

impl Workspace {
    /// Returns recently viewed items for this workspace, newest first.
    ///
    /// Workspace items are refreshed against the live index (picking up renames
    /// and dropping deleted pages). External files that no longer exist on disk
    /// are omitted.
    pub fn list_recent_views(&self) -> Result<Vec<RecentViewEntry>> {
        let _guard = self.lock_internal_state();
        let raw = self.load_recent_views_unlocked();
        self.reconcile_recent_views(raw)
    }

    /// Records a view, moving the item to the front (deduplicated by `key`),
    /// capping at [`MAX_RECENT_VIEWS`], and persisting to `.internal/recent.json`.
    pub fn record_recent_view(&self, input: RecordRecentViewInput) -> Result<Vec<RecentViewEntry>> {
        let key = input.key.trim().to_string();
        if key.is_empty() {
            return self.list_recent_views();
        }

        let _guard = self.lock_internal_state();
        let mut entries = self.load_recent_views_unlocked();
        entries.retain(|e| e.key != key);

        let now_ms = Utc::now().timestamp_millis();
        entries.insert(
            0,
            RecentViewEntry {
                key,
                kind: input.kind,
                doc_id: input.doc_id,
                path: input.path,
                title: input.title,
                viewed_ms: now_ms,
                workspace_path: self.root().to_string_lossy().into_owned(),
            },
        );
        entries.truncate(MAX_RECENT_VIEWS);
        self.save_recent_views_unlocked(&entries)?;
        self.reconcile_recent_views(entries)
    }

    /// Clears all persisted recent-view history for this workspace.
    pub fn clear_recent_views(&self) -> Result<()> {
        let _guard = self.lock_internal_state();
        self.save_recent_views_unlocked(&[])
    }

    fn load_recent_views_unlocked(&self) -> Vec<RecentViewEntry> {
        let abs = self.state_dir().join(RECENT_VIEWS_FILE);
        let Ok(text) = fs::read_to_string(abs) else {
            return Vec::new();
        };
        serde_json::from_str::<Vec<RecentViewEntry>>(&text)
            .unwrap_or_default()
            .into_iter()
            .map(|mut e| {
                e.workspace_path = strip_windows_verbatim_prefix(Path::new(&e.workspace_path))
                    .to_string_lossy()
                    .into_owned();
                if e.kind == RecentViewKind::External {
                    e.key = strip_windows_verbatim_prefix(Path::new(&e.key))
                        .to_string_lossy()
                        .into_owned();
                    e.path = strip_windows_verbatim_prefix(Path::new(&e.path))
                        .to_string_lossy()
                        .into_owned();
                }
                e
            })
            .collect()
    }

    fn save_recent_views_unlocked(&self, entries: &[RecentViewEntry]) -> Result<()> {
        let json = serde_json::to_vec_pretty(entries)?;
        atomic_write_bytes(self.state_dir(), RECENT_VIEWS_FILE, &json, None)?;
        Ok(())
    }

    fn reconcile_recent_views(
        &self,
        entries: Vec<RecentViewEntry>,
    ) -> Result<Vec<RecentViewEntry>> {
        let mut out = Vec::with_capacity(entries.len());
        for mut entry in entries {
            match entry.kind {
                RecentViewKind::Page | RecentViewKind::Stream => {
                    let lookup = entry.doc_id.as_deref().unwrap_or(&entry.key);
                    let Some(rec) = self.record_by_id(lookup)? else {
                        continue;
                    };
                    entry.doc_id = Some(rec.id.clone());
                    entry.path = rec.rel_path;
                    if !rec.title.is_empty() {
                        entry.title = rec.title;
                    }
                    out.push(entry);
                }
                RecentViewKind::External => {
                    if Path::new(&entry.path).is_file() {
                        out.push(entry);
                    }
                }
            }
        }
        out.sort_by_key(|b| std::cmp::Reverse(b.viewed_ms));
        out.truncate(MAX_RECENT_VIEWS);
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn recent_views_persist_deduplicate_and_survive_reopen_and_reindex() {
        let dir = tempdir().unwrap();
        let ws = Workspace::open(dir.path().join("ws")).unwrap();
        let p1 = ws.create_page("First Page", None).unwrap();
        let p2 = ws.create_page("Second Page", None).unwrap();

        let ext = dir.path().join("scratch.md");
        fs::write(&ext, "# Scratch\n").unwrap();
        let ext_canonical = crate::fs_atomic::canonicalize_clean(&ext).unwrap();

        ws.record_recent_view(RecordRecentViewInput {
            key: p1.id.clone(),
            kind: RecentViewKind::Page,
            doc_id: Some(p1.id.clone()),
            path: p1.rel_path.clone(),
            title: p1.title.clone(),
        })
        .unwrap();

        std::thread::sleep(std::time::Duration::from_millis(2));
        ws.record_recent_view(RecordRecentViewInput {
            key: ext_canonical.to_string_lossy().into_owned(),
            kind: RecentViewKind::External,
            doc_id: None,
            path: ext_canonical.to_string_lossy().into_owned(),
            title: "Scratch".to_string(),
        })
        .unwrap();

        std::thread::sleep(std::time::Duration::from_millis(2));
        ws.record_recent_view(RecordRecentViewInput {
            key: p2.id.clone(),
            kind: RecentViewKind::Page,
            doc_id: Some(p2.id.clone()),
            path: p2.rel_path.clone(),
            title: p2.title.clone(),
        })
        .unwrap();

        // Viewing p1 again promotes it to the top without duplicating.
        std::thread::sleep(std::time::Duration::from_millis(2));
        let after = ws
            .record_recent_view(RecordRecentViewInput {
                key: p1.id.clone(),
                kind: RecentViewKind::Page,
                doc_id: Some(p1.id.clone()),
                path: p1.rel_path.clone(),
                title: p1.title.clone(),
            })
            .unwrap();

        assert_eq!(after.len(), 3);
        assert_eq!(after[0].key, p1.id);
        assert_eq!(after[1].key, p2.id);
        assert_eq!(after[2].kind, RecentViewKind::External);
        assert_eq!(after[0].workspace_path, ws.root().to_string_lossy());

        // Survives full reindex and workspace reopen.
        ws.reindex_all().unwrap();
        drop(ws);

        let reopened = Workspace::open(dir.path().join("ws")).unwrap();
        let loaded = reopened.list_recent_views().unwrap();
        assert_eq!(loaded.len(), 3);
        assert_eq!(loaded[0].key, p1.id);

        // Removing the external file prunes it cleanly on list.
        fs::remove_file(&ext_canonical).unwrap();
        let pruned = reopened.list_recent_views().unwrap();
        assert_eq!(pruned.len(), 2);

        reopened.clear_recent_views().unwrap();
        assert!(reopened.list_recent_views().unwrap().is_empty());
    }

    #[test]
    fn recent_views_are_isolated_per_workspace() {
        let dir = tempdir().unwrap();
        let ws_a = Workspace::open(dir.path().join("a")).unwrap();
        let ws_b = Workspace::open(dir.path().join("b")).unwrap();
        let page_a = ws_a.create_page("Only in A", None).unwrap();

        ws_a.record_recent_view(RecordRecentViewInput {
            key: page_a.id.clone(),
            kind: RecentViewKind::Page,
            doc_id: Some(page_a.id.clone()),
            path: page_a.rel_path.clone(),
            title: page_a.title.clone(),
        })
        .unwrap();

        assert_eq!(ws_a.list_recent_views().unwrap().len(), 1);
        assert!(ws_b.list_recent_views().unwrap().is_empty());
    }
}
