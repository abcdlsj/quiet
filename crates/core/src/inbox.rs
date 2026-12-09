//! Following external Markdown files into the workspace Inbox.
//!
//! Temporary/external files are viewed read-only without mutating the source
//! file. When a user explicitly follows one, they can either:
//! - **Copy to Inbox** (`import_external_to_inbox`): copies the file into
//!   `pages/Inbox/<name>.md`, indexes it in SQLite/FTS5, and keeps the source
//!   file untouched.
//! - **Follow in place** (`follow_external_file`): pins the external path in
//!   `.internal/followed.json` so it stays accessible in the sidebar Inbox
//!   across restarts without copying.

use std::fs;
use std::path::Path;

use chrono::{SecondsFormat, Utc};
use serde::{Deserialize, Serialize};
use ulid::Ulid;

use crate::error::{QuietError, Result};
use crate::external::{read_external_document, validate_markdown_file};
use crate::frontmatter::{parse_document, render_document};
use crate::fs_atomic::{atomic_write_bytes, strip_windows_verbatim_prefix};
use crate::model::{DocumentRecord, Frontmatter};
use crate::workspace::{pick_unique_md_filename, sanitize_filename_stem, Workspace};

const FOLLOWED_FILES_FILE: &str = "followed.json";
pub const INBOX_PAGE_REL_PATH: &str = "pages/Inbox.md";
pub const INBOX_DIR_REL_PATH: &str = "pages/Inbox";

/// An external Markdown file pinned in the workspace's sidebar Inbox without copying.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FollowedExternalFile {
    /// Canonical absolute path on disk.
    pub path: String,
    pub title: String,
    pub added_ms: i64,
}

impl Workspace {
    /// Lists external files followed in place (persisted in `.internal/followed.json`).
    /// Entries whose files no longer exist on disk are omitted.
    pub fn list_followed_files(&self) -> Result<Vec<FollowedExternalFile>> {
        let _guard = self.lock_internal_state();
        let entries = self.load_followed_unlocked();
        let mut out = Vec::with_capacity(entries.len());
        for mut entry in entries {
            let p = Path::new(&entry.path);
            if !p.is_file() {
                continue;
            }
            if let Ok(doc) = read_external_document(p) {
                entry.title = doc.title;
            }
            out.push(entry);
        }
        Ok(out)
    }

    /// Pins an external Markdown file in `.internal/followed.json` without copying it.
    pub fn follow_external_file(&self, external_path: &Path) -> Result<Vec<FollowedExternalFile>> {
        let canonical = validate_markdown_file(&external_path.to_string_lossy(), self.root())?;
        let doc = read_external_document(&canonical)?;
        let path_str = canonical.to_string_lossy().into_owned();

        let _guard = self.lock_internal_state();
        let mut entries = self.load_followed_unlocked();
        entries.retain(|e| e.path != path_str);
        entries.insert(
            0,
            FollowedExternalFile {
                path: path_str,
                title: doc.title,
                added_ms: Utc::now().timestamp_millis(),
            },
        );
        self.save_followed_unlocked(&entries)?;
        Ok(entries)
    }

    /// Removes an external file from `.internal/followed.json`.
    pub fn unfollow_external_file(&self, path: &str) -> Result<Vec<FollowedExternalFile>> {
        let normalized = strip_windows_verbatim_prefix(Path::new(path))
            .to_string_lossy()
            .into_owned();
        let _guard = self.lock_internal_state();
        let mut entries = self.load_followed_unlocked();
        entries.retain(|e| e.path != normalized);
        self.save_followed_unlocked(&entries)?;
        Ok(entries)
    }

    /// Copies an external Markdown file into `pages/Inbox/`, ensures the `Inbox`
    /// container page exists, indexes it into SQLite/FTS5, and returns the new
    /// workspace `DocumentRecord`. The original external file is never modified.
    pub fn import_external_to_inbox(&self, external_path: &Path) -> Result<DocumentRecord> {
        let canonical = validate_markdown_file(&external_path.to_string_lossy(), self.root())?;
        let raw = fs::read_to_string(&canonical)?;
        let parsed = parse_document(&raw);

        let fallback_stem = canonical
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("Untitled")
            .to_string();
        let title = parsed
            .frontmatter
            .title
            .clone()
            .filter(|t| !t.trim().is_empty())
            .or_else(|| {
                parsed
                    .first_heading
                    .clone()
                    .filter(|t| !t.trim().is_empty())
            })
            .unwrap_or(fallback_stem);

        self.ensure_inbox_container_page()?;

        let inbox_dir_abs = self.root().join(INBOX_DIR_REL_PATH);
        fs::create_dir_all(&inbox_dir_abs)?;

        let stem = sanitize_filename_stem(&title);
        let file_name = pick_unique_md_filename(&inbox_dir_abs, &stem);
        let rel_path = format!("{INBOX_DIR_REL_PATH}/{file_name}");

        let now = Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true);
        let mut fm = parsed.frontmatter;
        fm.id = Some(Ulid::new().to_string());
        fm.title = Some(title);
        if fm.created_at.is_none() {
            fm.created_at = Some(now.clone());
        }
        fm.updated_at = Some(now);
        fm.extra.insert(
            "source_path".to_string(),
            serde_json::Value::String(canonical.to_string_lossy().into_owned()),
        );

        let rendered = render_document(&fm, &parsed.body_markdown)?;
        atomic_write_bytes(
            self.root(),
            &rel_path,
            rendered.as_bytes(),
            Some(&self.self_write_guard()),
        )?;

        // Put newest imported note at the top of Inbox.
        let mut order = self.current_sibling_order(INBOX_DIR_REL_PATH);
        order.retain(|item| item != &file_name);
        order.insert(0, file_name);
        self.write_order_json(INBOX_DIR_REL_PATH, &order)?;

        let record = self
            .index_rel_path(&rel_path)?
            .ok_or_else(|| QuietError::NotFound(rel_path))?;

        // If this path was previously pinned as an external link, remove the link
        // so the sidebar Inbox does not show a duplicate entry.
        let _ = self.unfollow_external_file(&canonical.to_string_lossy());

        Ok(record)
    }

    fn ensure_inbox_container_page(&self) -> Result<DocumentRecord> {
        if let Some(existing) = self.record_by_rel_path(INBOX_PAGE_REL_PATH)? {
            return Ok(existing);
        }
        let abs = self.root().join(INBOX_PAGE_REL_PATH);
        if abs.is_file() {
            if let Some(indexed) = self.index_rel_path(INBOX_PAGE_REL_PATH)? {
                return Ok(indexed);
            }
        }

        let now = Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true);
        let fm = Frontmatter {
            id: Some(Ulid::new().to_string()),
            title: Some("Inbox".to_string()),
            created_at: Some(now.clone()),
            updated_at: Some(now),
            tags: Vec::new(),
            agent_processed: false,
            extra: serde_json::Map::new(),
        };
        let rendered = render_document(&fm, "")?;
        atomic_write_bytes(
            self.root(),
            INBOX_PAGE_REL_PATH,
            rendered.as_bytes(),
            Some(&self.self_write_guard()),
        )?;

        let mut order = self.current_sibling_order("pages");
        order.retain(|item| item != "Inbox.md" && item != "Inbox");
        order.insert(0, "Inbox.md".to_string());
        self.write_order_json("pages", &order)?;

        self.index_rel_path(INBOX_PAGE_REL_PATH)?
            .ok_or_else(|| QuietError::NotFound(INBOX_PAGE_REL_PATH.to_string()))
    }

    fn load_followed_unlocked(&self) -> Vec<FollowedExternalFile> {
        let abs = self.state_dir().join(FOLLOWED_FILES_FILE);
        let Ok(text) = fs::read_to_string(abs) else {
            return Vec::new();
        };
        serde_json::from_str::<Vec<FollowedExternalFile>>(&text)
            .unwrap_or_default()
            .into_iter()
            .map(|mut e| {
                e.path = strip_windows_verbatim_prefix(Path::new(&e.path))
                    .to_string_lossy()
                    .into_owned();
                e
            })
            .collect()
    }

    fn save_followed_unlocked(&self, entries: &[FollowedExternalFile]) -> Result<()> {
        let json = serde_json::to_vec_pretty(entries)?;
        atomic_write_bytes(self.state_dir(), FOLLOWED_FILES_FILE, &json, None)?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn follow_and_unfollow_external_files_persist_across_reopen() {
        let dir = tempdir().unwrap();
        let ws = Workspace::open(dir.path().join("ws")).unwrap();
        let ext = dir.path().join("notes.md");
        fs::write(&ext, "---\ntitle: Reading Notes\n---\n\nHello.\n").unwrap();
        let canonical = crate::fs_atomic::canonicalize_clean(&ext).unwrap();

        let followed = ws.follow_external_file(&ext).unwrap();
        assert_eq!(followed.len(), 1);
        assert_eq!(followed[0].title, "Reading Notes");
        assert_eq!(followed[0].path, canonical.to_string_lossy());
        // Original file is never modified.
        assert_eq!(
            fs::read_to_string(&ext).unwrap(),
            "---\ntitle: Reading Notes\n---\n\nHello.\n"
        );

        drop(ws);
        let reopened = Workspace::open(dir.path().join("ws")).unwrap();
        let loaded = reopened.list_followed_files().unwrap();
        assert_eq!(loaded.len(), 1);
        assert_eq!(loaded[0].title, "Reading Notes");

        let after_unfollow = reopened
            .unfollow_external_file(&canonical.to_string_lossy())
            .unwrap();
        assert!(after_unfollow.is_empty());
    }

    #[test]
    fn import_external_to_inbox_copies_indexes_and_leaves_source_untouched() {
        let dir = tempdir().unwrap();
        let ws = Workspace::open(dir.path().join("ws")).unwrap();
        let ext = dir.path().join("draft.md");
        let original =
            "---\ntitle: Field Report\ntags: [field]\n---\n\nObservations from the ridge.\n";
        fs::write(&ext, original).unwrap();
        let canonical = crate::fs_atomic::canonicalize_clean(&ext).unwrap();

        // Pin first, then import to verify pinned link is deduplicated.
        ws.follow_external_file(&ext).unwrap();
        let imported = ws.import_external_to_inbox(&ext).unwrap();

        assert_eq!(imported.title, "Field Report");
        assert!(imported.rel_path.starts_with("pages/Inbox/"));
        assert_eq!(imported.tags, vec!["field"]);
        assert!(imported.parent_id.is_some());

        // Source file stays byte-for-byte identical.
        assert_eq!(fs::read_to_string(&ext).unwrap(), original);

        // Followed external link was cleaned up to prevent duplicates.
        assert!(ws.list_followed_files().unwrap().is_empty());

        // Searchable in SQLite FTS5 and present under Inbox in page tree.
        let hits = ws.search("Observations", 10).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].id, imported.id);

        let tree = ws.page_tree().unwrap();
        let inbox = tree
            .iter()
            .find(|n| n.rel_path == INBOX_PAGE_REL_PATH)
            .unwrap();
        assert_eq!(inbox.children.len(), 1);
        assert_eq!(inbox.children[0].id, imported.id);
        // `source_path` is stored as a JSON string, so backslashes on Windows are
        // escaped (e.g. `C:\\Users\\...`); compare through the parsed JSON value
        // instead of a raw substring match.
        let meta: serde_json::Value = serde_json::from_str(&imported.meta_json).unwrap();
        assert_eq!(
            meta["source_path"].as_str(),
            Some(canonical.to_string_lossy().as_ref())
        );
    }
}
