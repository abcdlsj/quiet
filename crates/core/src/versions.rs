//! Low-frequency per-document version snapshots ("Version History").
//!
//! Snapshots live inside the device-local workspace state directory at
//! `state_dir()/versions/<doc_id>/<saved_ms>-<hash8>.md` so they never pollute
//! `pages/`, never trigger the file watcher, and stay out of cross-device sync.
//!
//! Capture is intentionally low-frequency yet protective against accidental
//! overwrites or content loss:
//! - Routine edits record a snapshot at most once every [`MIN_SNAPSHOT_INTERVAL_MS`]
//!   (3 minutes).
//! - Large or destructive changes (delta >= [`MAJOR_CHANGE_CHARS`] chars or body
//!   shrinking by more than half) bypass the cooldown and always snapshot the
//!   outgoing content.
//! - Restoring a version always force-snapshots the replaced content first so
//!   every restore is reversible.
//!
//! Retention compacts only *older* snapshots so recent recovery points (last
//! 10 minutes) are never overwritten by subsequent autosaves:
//! - `< 10 min`: keep all
//! - `10 min .. 2 h`: keep newest per 10-minute bucket
//! - `2 h .. 2 d`: keep newest per 1-hour bucket
//! - `>= 2 d`: keep newest per 1-day bucket
//! - Hard cap: [`MAX_VERSIONS_PER_DOC`] (50) snapshots per document.

use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};

use chrono::Utc;
use serde::{Deserialize, Serialize};

use crate::error::{QuietError, Result};
use crate::frontmatter::parse_document;
use crate::fs_atomic::{atomic_write_bytes, blake3_hex};
use crate::model::DocumentRecord;
use crate::workspace::Workspace;

const VERSIONS_DIR: &str = "versions";
/// Hard cap of retained snapshots per document (oldest pruned first).
pub const MAX_VERSIONS_PER_DOC: usize = 50;
/// Minimum interval between routine (small) snapshots for the same document (3 minutes).
pub const MIN_SNAPSHOT_INTERVAL_MS: i64 = 3 * 60 * 1000;
/// Character delta that bypasses cooldown and forces a safety snapshot.
pub const MAJOR_CHANGE_CHARS: usize = 200;
/// Minimum outgoing length before a >50% shrink counts as a destructive change.
const DESTRUCTIVE_SHRINK_MIN_CHARS: usize = 40;
/// Snapshots larger than this are skipped.
const MAX_SNAPSHOT_BYTES: usize = 2 * 1024 * 1024;
/// Maximum preview length shown in the version list.
const PREVIEW_CHARS: usize = 140;

const TEN_MIN_MS: i64 = 10 * 60 * 1000;
const TWO_HOURS_MS: i64 = 2 * 60 * 60 * 1000;
const ONE_HOUR_MS: i64 = 60 * 60 * 1000;
const TWO_DAYS_MS: i64 = 2 * 24 * 60 * 60 * 1000;
const ONE_DAY_MS: i64 = 24 * 60 * 60 * 1000;

/// Metadata for one retained snapshot of a document.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentVersion {
    /// Snapshot identifier (`<saved_ms>-<hash8>`).
    pub id: String,
    pub doc_id: String,
    /// Exact epoch milliseconds when this snapshot was recorded.
    pub saved_ms: i64,
    pub bytes: usize,
    /// 8-character BLAKE3 prefix of the raw Markdown file.
    pub hash: String,
    /// Character count of the Markdown body (excluding frontmatter).
    pub body_chars: usize,
    /// First meaningful line of the body, single line, truncated.
    pub preview: String,
}

/// Full parsed content of a single snapshot for read-only preview in the UI.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentVersionDetail {
    pub id: String,
    pub doc_id: String,
    pub saved_ms: i64,
    pub title: String,
    pub body_markdown: String,
    pub body_chars: usize,
}

fn validate_path_segment(label: &str, value: &str) -> Result<()> {
    if value.is_empty()
        || value == "."
        || value == ".."
        || value.contains('/')
        || value.contains('\\')
        || value.contains('\0')
    {
        return Err(QuietError::InvalidInput(format!(
            "invalid {label}: {value}"
        )));
    }
    Ok(())
}

impl Workspace {
    fn versions_dir(&self, doc_id: &str) -> PathBuf {
        self.state_dir().join(VERSIONS_DIR).join(doc_id)
    }

    fn versions_rel_dir(doc_id: &str) -> String {
        format!("{VERSIONS_DIR}/{doc_id}")
    }

    /// Snapshots `previous_raw` before new content overwrites the document on disk.
    ///
    /// Returns `Ok(true)` when a new snapshot was written, `Ok(false)` when skipped
    /// (empty outgoing body, unchanged body, duplicate of latest snapshot, or within
    /// routine cooldown).
    pub(crate) fn snapshot_before_write(
        &self,
        doc_id: &str,
        previous_raw: &str,
        incoming_body: Option<&str>,
        force: bool,
    ) -> Result<bool> {
        let now_ms = Utc::now().timestamp_millis();
        self.snapshot_before_write_at(doc_id, previous_raw, incoming_body, force, now_ms)
    }

    pub(crate) fn snapshot_before_write_at(
        &self,
        doc_id: &str,
        previous_raw: &str,
        incoming_body: Option<&str>,
        force: bool,
        now_ms: i64,
    ) -> Result<bool> {
        validate_path_segment("doc_id", doc_id)?;
        if previous_raw.len() > MAX_SNAPSHOT_BYTES {
            return Ok(false);
        }

        let parsed = parse_document(previous_raw);
        let old_body = parsed.body_markdown.trim();
        if old_body.is_empty() {
            return Ok(false);
        }
        if let Some(next_body) = incoming_body {
            if next_body.trim() == old_body {
                return Ok(false);
            }
        }

        let _guard = self.lock_versions();
        let existing = self.list_document_versions_unlocked(doc_id)?;
        let hash = blake3_hex(previous_raw.as_bytes());
        let short_hash = &hash[..8];

        // Avoid repeating the immediately preceding snapshot verbatim.
        if existing.first().is_some_and(|v| v.hash == short_hash) {
            return Ok(false);
        }

        let old_chars = old_body.chars().count();
        let major_change = incoming_body.is_some_and(|next_body| {
            let new_chars = next_body.trim().chars().count();
            old_chars.abs_diff(new_chars) >= MAJOR_CHANGE_CHARS
                || (old_chars >= DESTRUCTIVE_SHRINK_MIN_CHARS && new_chars * 2 < old_chars)
        });

        if !force && !major_change {
            if let Some(latest) = existing.first() {
                if now_ms.saturating_sub(latest.saved_ms) < MIN_SNAPSHOT_INTERVAL_MS {
                    return Ok(false);
                }
            }
        }

        // Keep timestamps strictly monotonic even when two forced snapshots happen in 1 ms.
        let saved_ms = existing
            .first()
            .map(|v| now_ms.max(v.saved_ms + 1))
            .unwrap_or(now_ms);
        let id = format!("{saved_ms}-{short_hash}");
        let rel = format!("{}/{id}.md", Self::versions_rel_dir(doc_id));
        atomic_write_bytes(self.state_dir(), &rel, previous_raw.as_bytes(), None)?;

        self.compact_document_versions_unlocked(doc_id, saved_ms)?;
        Ok(true)
    }

    /// Lists retained snapshots for one document, newest first.
    pub fn list_document_versions(&self, doc_id: &str) -> Result<Vec<DocumentVersion>> {
        validate_path_segment("doc_id", doc_id)?;
        let _guard = self.lock_versions();
        self.list_document_versions_unlocked(doc_id)
    }

    fn list_document_versions_unlocked(&self, doc_id: &str) -> Result<Vec<DocumentVersion>> {
        let dir = self.versions_dir(doc_id);
        let Ok(entries) = fs::read_dir(&dir) else {
            return Ok(Vec::new());
        };

        let mut out = Vec::new();
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|s| s.to_str()) != Some("md") {
                continue;
            }
            let Some(stem) = path.file_stem().and_then(|s| s.to_str()) else {
                continue;
            };
            let Some((saved_ms, hash)) = parse_version_id(stem) else {
                continue;
            };
            let Ok(raw) = fs::read_to_string(&path) else {
                continue;
            };
            let parsed = parse_document(&raw);
            let body_trimmed = parsed.body_markdown.trim();
            out.push(DocumentVersion {
                id: stem.to_string(),
                doc_id: doc_id.to_string(),
                saved_ms,
                bytes: raw.len(),
                hash: hash.to_string(),
                body_chars: body_trimmed.chars().count(),
                preview: preview_line(body_trimmed),
            });
        }

        out.sort_by(|a, b| b.saved_ms.cmp(&a.saved_ms).then_with(|| b.id.cmp(&a.id)));
        Ok(out)
    }

    /// Reads one retained snapshot for preview (frontmatter stripped into `title` + `body_markdown`).
    pub fn read_document_version(
        &self,
        doc_id: &str,
        version_id: &str,
    ) -> Result<DocumentVersionDetail> {
        validate_path_segment("doc_id", doc_id)?;
        validate_path_segment("version_id", version_id)?;
        let (saved_ms, _) = parse_version_id(version_id)
            .ok_or_else(|| QuietError::InvalidInput(format!("invalid version_id: {version_id}")))?;

        let path = self.versions_dir(doc_id).join(format!("{version_id}.md"));
        if !path.is_file() {
            return Err(QuietError::NotFound(format!(
                "version {version_id} for {doc_id}"
            )));
        }
        let raw = fs::read_to_string(&path)?;
        let parsed = parse_document(&raw);
        let title = parsed.frontmatter.title.unwrap_or_default();
        let body_chars = parsed.body_markdown.trim().chars().count();
        Ok(DocumentVersionDetail {
            id: version_id.to_string(),
            doc_id: doc_id.to_string(),
            saved_ms,
            title,
            body_markdown: parsed.body_markdown,
            body_chars,
        })
    }

    /// Restores a retained snapshot's body into the live document.
    ///
    /// The document's current on-disk body is force-snapshotted first so any
    /// restore can itself be undone.
    pub fn restore_document_version(
        &self,
        doc_id: &str,
        version_id: &str,
    ) -> Result<DocumentRecord> {
        let snap = self.read_document_version(doc_id, version_id)?;
        let rec = self
            .record_by_id(doc_id)?
            .ok_or_else(|| QuietError::NotFound(doc_id.to_string()))?;
        let abs = crate::fs_atomic::resolve_safe_path(self.root(), &rec.rel_path)?;
        let current_raw = fs::read_to_string(&abs)?;

        if let Err(err) =
            self.snapshot_before_write(&rec.id, &current_raw, Some(&snap.body_markdown), true)
        {
            eprintln!("[quiet] snapshot_before_write failed for {}: {err}", rec.id);
        }
        self.save_document_body_without_snapshot(&rec.id, &snap.body_markdown, None)
    }

    /// Removes all retained snapshots for a deleted document.
    pub(crate) fn clear_document_versions(&self, doc_id: &str) -> Result<()> {
        if validate_path_segment("doc_id", doc_id).is_err() {
            return Ok(());
        }
        let _guard = self.lock_versions();
        let dir = self.versions_dir(doc_id);
        if dir.is_dir() {
            fs::remove_dir_all(&dir)?;
        }
        Ok(())
    }

    /// Applies tiered retention compaction + hard cap, removing pruned snapshot files.
    fn compact_document_versions_unlocked(&self, doc_id: &str, now_ms: i64) -> Result<()> {
        let versions = self.list_document_versions_unlocked(doc_id)?;
        if versions.is_empty() {
            return Ok(());
        }

        let dir = self.versions_dir(doc_id);
        let mut kept = 0usize;
        let mut seen_buckets: HashSet<(u8, i64)> = HashSet::new();

        for v in versions {
            let age_ms = now_ms.saturating_sub(v.saved_ms);
            let keep = if kept >= MAX_VERSIONS_PER_DOC {
                false
            } else if age_ms < TEN_MIN_MS {
                true
            } else {
                let (tier, width) = if age_ms < TWO_HOURS_MS {
                    (1u8, TEN_MIN_MS)
                } else if age_ms < TWO_DAYS_MS {
                    (2u8, ONE_HOUR_MS)
                } else {
                    (3u8, ONE_DAY_MS)
                };
                let bucket = v.saved_ms.div_euclid(width);
                seen_buckets.insert((tier, bucket))
            };

            if keep {
                kept += 1;
            } else {
                remove_version_file(&dir, &v.id);
            }
        }
        Ok(())
    }
}

fn remove_version_file(dir: &Path, id: &str) {
    let _ = fs::remove_file(dir.join(format!("{id}.md")));
}

fn parse_version_id(stem: &str) -> Option<(i64, &str)> {
    let (ts_str, hash) = stem.split_once('-')?;
    let ts: i64 = ts_str.parse().ok()?;
    if hash.len() < 4 || !hash.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    Some((ts, hash))
}

fn preview_line(body: &str) -> String {
    let line = body
        .lines()
        .map(str::trim)
        .find(|l| !l.is_empty() && !l.starts_with("```"))
        .unwrap_or_default()
        .trim_start_matches('#')
        .trim();
    line.chars().take(PREVIEW_CHARS).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::CreatePageOptions;

    fn page_opts(title: &str, body: &str) -> CreatePageOptions {
        CreatePageOptions {
            title: title.into(),
            parent: None,
            body: Some(body.into()),
            ..Default::default()
        }
    }

    fn workspace() -> (tempfile::TempDir, Workspace) {
        let tmp = tempfile::tempdir().unwrap();
        let ws = Workspace::open(tmp.path().join("ws")).unwrap();
        (tmp, ws)
    }

    #[test]
    fn snapshots_previous_body_on_save_and_restores_reversibly() {
        let (_tmp, ws) = workspace();
        let rec = ws
            .create_page_with_options(&page_opts("Notes", "first body content"))
            .unwrap();

        ws.save_document_body(&rec.id, "second body content", None)
            .unwrap();
        let versions = ws.list_document_versions(&rec.id).unwrap();
        assert_eq!(versions.len(), 1);
        assert!(versions[0].preview.contains("first body content"));

        let detail = ws.read_document_version(&rec.id, &versions[0].id).unwrap();
        assert!(detail.body_markdown.contains("first body content"));

        let restored = ws
            .restore_document_version(&rec.id, &versions[0].id)
            .unwrap();
        assert_eq!(restored.id, rec.id);
        let live = ws.read_document(&rec.id).unwrap();
        assert!(live.body_markdown.contains("first body content"));

        // Restoring force-snapshotted the replaced body, so restore is reversible.
        let after = ws.list_document_versions(&rec.id).unwrap();
        assert_eq!(after.len(), 2);
        assert!(after[0].preview.contains("second body content"));
    }

    #[test]
    fn enforces_cooldown_for_small_edits_but_bypasses_for_destructive_changes() {
        let (_tmp, ws) = workspace();
        let base_ms = 1_700_000_000_000i64;
        let long_doc = "A".repeat(120);

        // First edit records a snapshot.
        assert!(ws
            .snapshot_before_write_at("doc-1", &long_doc, Some("small edit"), false, base_ms)
            .unwrap());

        // Routine small edit 30s later is skipped by cooldown.
        assert!(!ws
            .snapshot_before_write_at(
                "doc-1",
                "small edit",
                Some("small edit 2"),
                false,
                base_ms + 30_000,
            )
            .unwrap());

        // Routine small edit 4 minutes later is recorded.
        assert!(ws
            .snapshot_before_write_at(
                "doc-1",
                "small edit 2",
                Some("small edit 3"),
                false,
                base_ms + 4 * 60_000,
            )
            .unwrap());

        // Destructive shrink (>50% loss on >=40 chars) 10s later bypasses cooldown!
        let valuable = "Important paragraph that must never be silently overwritten by a bug.";
        assert!(ws
            .snapshot_before_write_at(
                "doc-1",
                valuable,
                Some("oops"),
                false,
                base_ms + 4 * 60_000 + 10_000,
            )
            .unwrap());

        // Large addition (>=200 chars) 10s later also bypasses cooldown!
        let huge = "B".repeat(260);
        assert!(ws
            .snapshot_before_write_at(
                "doc-1",
                "oops",
                Some(&huge),
                false,
                base_ms + 4 * 60_000 + 20_000,
            )
            .unwrap());

        assert_eq!(ws.list_document_versions("doc-1").unwrap().len(), 4);
    }

    #[test]
    fn skips_empty_or_unchanged_bodies_and_rejects_path_traversal() {
        let (_tmp, ws) = workspace();
        assert!(!ws
            .snapshot_before_write("doc-2", "   \n", Some("new"), false)
            .unwrap());
        assert!(!ws
            .snapshot_before_write("doc-2", "same text\n", Some("same text"), false)
            .unwrap());
        assert!(ws
            .read_document_version("doc-2", "../../etc/passwd")
            .is_err());
        assert!(ws.list_document_versions("../escape").is_err());
    }

    #[test]
    fn compacts_old_buckets_without_touching_recent_ten_minutes() {
        let (_tmp, ws) = workspace();
        let t0 = 1_700_000_000_000i64;
        // Two snapshots in the same 10-minute bucket from 1 hour ago.
        assert!(ws
            .snapshot_before_write_at("doc-3", "old-1", Some("x"), true, t0)
            .unwrap());
        assert!(ws
            .snapshot_before_write_at("doc-3", "old-2", Some("y"), true, t0 + 60_000)
            .unwrap());
        // Now 1 hour later, two recent snapshots 30s apart: both recent stay,
        // while the two old ones collapse into 1 for that 10-minute bucket.
        let now = t0 + ONE_HOUR_MS;
        assert!(ws
            .snapshot_before_write_at("doc-3", "recent-1", Some("z"), true, now)
            .unwrap());
        assert!(ws
            .snapshot_before_write_at("doc-3", "recent-2", Some("w"), true, now + 30_000)
            .unwrap());

        let list = ws.list_document_versions("doc-3").unwrap();
        assert_eq!(list.len(), 3);
        assert!(list[0].preview.contains("recent-2"));
        assert!(list[1].preview.contains("recent-1"));
        assert!(list[2].preview.contains("old-2"));
    }

    #[test]
    fn delete_document_cleans_up_retained_versions() {
        let (_tmp, ws) = workspace();
        let rec = ws
            .create_page_with_options(&page_opts("Temp", "original"))
            .unwrap();
        ws.save_document_body(&rec.id, "updated", None).unwrap();
        assert_eq!(ws.list_document_versions(&rec.id).unwrap().len(), 1);

        ws.delete_document(&rec.id).unwrap();
        assert!(ws.list_document_versions(&rec.id).unwrap().is_empty());
    }
}
