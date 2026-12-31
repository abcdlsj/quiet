use std::collections::{HashMap, HashSet};
use std::fs::{self, OpenOptions};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::UNIX_EPOCH;

use chrono::{DateTime, NaiveDate, NaiveDateTime, SecondsFormat, TimeZone, Utc};
use serde::{Deserialize, Serialize};
use ulid::Ulid;
use walkdir::WalkDir;

use crate::error::{QuietError, Result};
use crate::frontmatter::{
    parse_document, render_document, set_agent_processed, set_frontmatter_fields,
    upsert_view_block, ParsedDocument, RESERVED_FRONTMATTER_KEYS,
};
use crate::fs_atomic::{
    atomic_write_bytes, blake3_hex, canonicalize_clean, normalize_rel_path, resolve_safe_path,
    strip_windows_verbatim_prefix, SelfWriteGuard,
};
use crate::index::{IndexDb, IndexDocumentInput};
use crate::model::{
    AddStreamOptions, AppendDocumentOptions, AssetUploadResult, CreatePageOptions,
    DeleteDocumentResult, DocumentDetail, DocumentKind, DocumentRecord, Frontmatter, MonthBucket,
    PageTreeNode, ReviewMode, SearchResult, StreamListOptions, StreamListResult, UnprocessedItem,
    UpdateDocumentOptions, ViewQuerySpec, WorkspaceStats, WorkspaceSummary,
};

const DEFAULT_SORT_ORDER: i64 = 1_000_000;

/// Resolves the workspace root using explicit override -> `QUIET_WORKSPACE` -> `~/Documents/Quiet`.
pub fn resolve_workspace_dir(explicit: Option<&Path>) -> PathBuf {
    if let Some(p) = explicit {
        return p.to_path_buf();
    }
    if let Ok(env_path) = std::env::var("QUIET_WORKSPACE") {
        let trimmed = env_path.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed);
        }
    }
    if let Some(doc_dir) = dirs::document_dir() {
        return doc_dir.join("Quiet");
    }
    if let Some(home) = dirs::home_dir() {
        return home.join("Documents").join("Quiet");
    }
    PathBuf::from("./quiet-workspace")
}

/// Normalizes ephemeral iOS sandbox container UUID prefixes
/// (`/Containers/Data/Application/<UUID>/...`) to a stable logical key so app updates
/// or reinstalls never orphan `sync/config.json`, `sync/state.json`, or `index.db`.
fn normalize_state_key_path(canonical_root: &Path) -> String {
    let raw = canonical_root.to_string_lossy();
    const MARKER: &str = "/Containers/Data/Application/";
    if let Some(pos) = raw.find(MARKER) {
        let after = &raw[pos + MARKER.len()..];
        if let Some(slash) = after.find('/') {
            let uuid_part = &after[..slash];
            let rest = &after[slash + 1..];
            if is_uuid_segment(uuid_part) && !rest.is_empty() {
                return format!("ios-app-container/{rest}");
            }
        }
    }
    raw.into_owned()
}

fn is_uuid_segment(seg: &str) -> bool {
    if seg.len() != 36 {
        return false;
    }
    for (i, b) in seg.bytes().enumerate() {
        let is_dash = matches!(i, 8 | 13 | 18 | 23);
        if is_dash {
            if b != b'-' {
                return false;
            }
        } else if !b.is_ascii_hexdigit() {
            return false;
        }
    }
    true
}

/// Resolves the device-local state directory (`index.db`, `recent.json`, `followed.json`, `sync/`)
/// outside the synced workspace root so iCloud Drive, Syncthing, and Git never touch SQLite WAL files.
pub fn resolve_workspace_state_dir(canonical_root: &Path) -> PathBuf {
    let key_input = normalize_state_key_path(canonical_root);
    let hash = blake3_hex(key_input.as_bytes());
    let key = &hash[..16];

    if let Ok(explicit) = std::env::var("QUIET_STATE_DIR") {
        let trimmed = explicit.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed).join(key);
        }
    }

    // Isolate temp/test workspaces inside system temp dir so tests never pollute user app data.
    let temp_root = canonicalize_clean(&std::env::temp_dir())
        .unwrap_or_else(|_| strip_windows_verbatim_prefix(&std::env::temp_dir()));
    if canonical_root.starts_with(&temp_root) || canonical_root.starts_with(std::env::temp_dir()) {
        return temp_root.join(".quiet-state").join(key);
    }

    if let Some(data_dir) = dirs::data_local_dir() {
        return data_dir.join("app.quiet").join("workspaces").join(key);
    }

    canonical_root.join(".internal")
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct WorkspaceRegistryMeta {
    path: String,
    last_opened_ms: i64,
}

fn resolve_state_parent_dir() -> Option<PathBuf> {
    if let Ok(explicit) = std::env::var("QUIET_STATE_DIR") {
        let trimmed = explicit.trim();
        if !trimmed.is_empty() {
            return Some(PathBuf::from(trimmed));
        }
    }
    dirs::data_local_dir().map(|d| d.join("app.quiet").join("workspaces"))
}

fn record_workspace_meta(state_dir: &Path, canonical_root: &Path) {
    let meta = WorkspaceRegistryMeta {
        path: canonical_root.to_string_lossy().into_owned(),
        last_opened_ms: Utc::now().timestamp_millis(),
    };
    if let Ok(bytes) = serde_json::to_vec_pretty(&meta) {
        let _ = atomic_write_bytes(state_dir, "workspace.json", &bytes, None);
    }
}

fn canonical_or_clean(path: &Path) -> PathBuf {
    canonicalize_clean(path).unwrap_or_else(|_| strip_windows_verbatim_prefix(path))
}

/// Discovers known local Quiet workspaces in strict read-only mode (never creates directories
/// or mutates SQLite state). Always includes the resolved active workspace and default workspace.
pub fn list_known_workspaces(active_override: Option<&Path>) -> Vec<WorkspaceSummary> {
    let active_path = canonical_or_clean(&resolve_workspace_dir(active_override));
    let default_path = canonical_or_clean(&resolve_workspace_dir(None));

    // Map canonical workspace path -> (state_dir, last_opened_ms)
    let mut entries: HashMap<PathBuf, (PathBuf, Option<i64>)> = HashMap::new();

    if let Some(state_root) = resolve_state_parent_dir() {
        if let Ok(read_dir) = fs::read_dir(&state_root) {
            for entry in read_dir.flatten() {
                let dir = entry.path();
                if !dir.is_dir() {
                    continue;
                }
                let meta_path = dir.join("workspace.json");
                let Ok(raw) = fs::read_to_string(&meta_path) else {
                    continue;
                };
                let Ok(meta) = serde_json::from_str::<WorkspaceRegistryMeta>(&raw) else {
                    continue;
                };
                let ws_path = canonical_or_clean(Path::new(&meta.path));
                entries
                    .entry(ws_path)
                    .and_modify(|(existing_state, existing_ts)| {
                        if meta.last_opened_ms > existing_ts.unwrap_or(i64::MIN) {
                            *existing_state = dir.clone();
                            *existing_ts = Some(meta.last_opened_ms);
                        }
                    })
                    .or_insert((dir, Some(meta.last_opened_ms)));
            }
        }
    }

    for required in [&active_path, &default_path] {
        entries.entry(required.clone()).or_insert_with(|| {
            let state_dir = resolve_workspace_state_dir(required);
            let last_opened_ms = fs::read_to_string(state_dir.join("workspace.json"))
                .ok()
                .and_then(|raw| serde_json::from_str::<WorkspaceRegistryMeta>(&raw).ok())
                .map(|m| m.last_opened_ms);
            (state_dir, last_opened_ms)
        });
    }

    let mut summaries: Vec<WorkspaceSummary> = entries
        .into_iter()
        .map(|(ws_path, (state_dir, last_opened_ms))| {
            let exists = ws_path.is_dir();
            let db_path = state_dir.join("index.db");
            let counts = IndexDb::open_read_only_counts(&db_path);
            WorkspaceSummary {
                is_active: ws_path == active_path,
                is_default: ws_path == default_path,
                path: ws_path.to_string_lossy().into_owned(),
                state_dir: state_dir.to_string_lossy().into_owned(),
                exists,
                indexed: counts.is_some(),
                stream_count: counts.map(|(s, _)| s),
                page_count: counts.map(|(_, p)| p),
                last_opened_ms,
            }
        })
        .collect();

    summaries.sort_by(|a, b| {
        b.is_active
            .cmp(&a.is_active)
            .then_with(|| b.is_default.cmp(&a.is_default))
            .then_with(|| b.last_opened_ms.cmp(&a.last_opened_ms))
            .then_with(|| a.path.cmp(&b.path))
    });
    summaries
}

/// Holds both the in-process write mutex and an OS advisory exclusive lock on
/// `<state_dir>/write.lock` so concurrent CLI processes and Desktop never lose
/// read-modify-write updates on the same document.
struct WorkspaceWriteGuard<'a> {
    _mem_guard: std::sync::MutexGuard<'a, ()>,
    _lock_file: fs::File,
}

/// Primary handle to a local Quiet workspace (`DESIGN.md` §3.1).
///
/// Safe to share across threads (`Arc<Workspace>`); SQLite access is serialized
/// via an internal mutex while keeping reads sub-millisecond in WAL mode.
pub struct Workspace {
    root: PathBuf,
    state_dir: PathBuf,
    db_path: PathBuf,
    db: Mutex<IndexDb>,
    self_write_guard: Arc<SelfWriteGuard>,
    /// Serializes read-modify-write updates to local state files (`recent.json`, `followed.json`, etc.).
    internal_state_lock: Mutex<()>,
    /// Serializes per-document version snapshot writes and compaction (independent of `internal_state_lock`).
    versions_lock: Mutex<()>,
    /// Serializes read-modify-write document mutations across threads and processes (paired with `<state_dir>/write.lock`).
    write_lock: Mutex<()>,
    /// Serializes cross-device sync cycles per workspace.
    sync_lock: Mutex<()>,
}

impl Workspace {
    /// Opens an existing or new workspace, ensuring the physical directory contract
    /// exists and opening the externalized local `index.db` without blocking on a full disk scan.
    pub fn open(root: impl AsRef<Path>) -> Result<Self> {
        let root = root.as_ref().to_path_buf();
        ensure_workspace_dirs(&root)?;
        let canonical_root =
            canonicalize_clean(&root).unwrap_or_else(|_| strip_windows_verbatim_prefix(&root));
        let state_dir = resolve_workspace_state_dir(&canonical_root);
        Self::open_with_state_dir(canonical_root, state_dir)
    }

    /// Opens a workspace using an explicit device-local state directory.
    pub fn open_with_state_dir(
        root: impl AsRef<Path>,
        state_dir: impl AsRef<Path>,
    ) -> Result<Self> {
        let root = root.as_ref().to_path_buf();
        ensure_workspace_dirs(&root)?;

        let canonical_root =
            canonicalize_clean(&root).unwrap_or_else(|_| strip_windows_verbatim_prefix(&root));
        let state_dir = state_dir.as_ref().to_path_buf();
        fs::create_dir_all(state_dir.join("sync").join("base"))?;
        migrate_legacy_internal_state(&canonical_root, &state_dir);
        migrate_orphaned_ios_container_state(&canonical_root, &state_dir);
        migrate_legacy_windows_verbatim_state(&canonical_root, &state_dir);

        let db_path = state_dir.join("index.db");
        let db = IndexDb::open(&db_path)?;
        record_workspace_meta(&state_dir, &canonical_root);

        Ok(Self {
            root: canonical_root,
            state_dir,
            db_path,
            db: Mutex::new(db),
            self_write_guard: Arc::new(SelfWriteGuard::new()),
            internal_state_lock: Mutex::new(()),
            versions_lock: Mutex::new(()),
            write_lock: Mutex::new(()),
            sync_lock: Mutex::new(()),
        })
    }

    /// Initializes the workspace directory structure and builds the index if empty.
    pub fn init(root: impl AsRef<Path>) -> Result<Self> {
        let ws = Self::open(root)?;
        ws.reindex_all()?;
        Ok(ws)
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    /// Device-local derived state directory (stored outside the synced workspace root).
    pub fn state_dir(&self) -> &Path {
        &self.state_dir
    }

    /// Flushes SQLite WAL frames into the main index database before process exit.
    pub fn checkpoint_index(&self) -> Result<()> {
        let db = self.db.lock().expect("index db mutex poisoned");
        db.checkpoint()
    }

    pub fn self_write_guard(&self) -> Arc<SelfWriteGuard> {
        Arc::clone(&self.self_write_guard)
    }

    pub(crate) fn lock_internal_state(&self) -> std::sync::MutexGuard<'_, ()> {
        self.internal_state_lock
            .lock()
            .expect("internal state mutex poisoned")
    }

    pub(crate) fn lock_versions(&self) -> std::sync::MutexGuard<'_, ()> {
        self.versions_lock.lock().expect("versions mutex poisoned")
    }

    fn acquire_write_lock(&self) -> Result<WorkspaceWriteGuard<'_>> {
        let mem_guard = self.write_lock.lock().expect("write mutex poisoned");
        fs::create_dir_all(&self.state_dir)?;
        let lock_path = self.state_dir.join("write.lock");
        let lock_file = OpenOptions::new()
            .create(true)
            .read(true)
            .write(true)
            .truncate(false)
            .open(&lock_path)?;
        lock_file.lock()?;
        Ok(WorkspaceWriteGuard {
            _mem_guard: mem_guard,
            _lock_file: lock_file,
        })
    }

    pub(crate) fn lock_sync(&self) -> std::sync::MutexGuard<'_, ()> {
        self.sync_lock.lock().expect("sync mutex poisoned")
    }

    pub(crate) fn try_lock_sync(
        &self,
    ) -> std::result::Result<
        std::sync::MutexGuard<'_, ()>,
        std::sync::TryLockError<std::sync::MutexGuard<'_, ()>>,
    > {
        self.sync_lock.try_lock()
    }

    pub(crate) fn record_by_id(&self, id: &str) -> Result<Option<DocumentRecord>> {
        let db = self.db.lock().expect("index db mutex poisoned");
        db.get_by_id(id)
    }

    /// Fully rebuilds `.internal/index.db` from `thread/` and `pages/` on disk.
    pub fn reindex_all(&self) -> Result<usize> {
        let discovered = self.scan_all_markdown_files()?;
        let prepared = self.prepare_batch(&discovered)?;
        let count = prepared.len();
        let mut db = self.db.lock().expect("index db mutex poisoned");
        db.replace_all(&prepared)?;
        Ok(count)
    }

    /// Incrementally reconciles the index against disk (fast cold-start background sync).
    /// Only parses files whose BLAKE3 hash changed or that are newly added/removed.
    pub fn sync_index_with_disk(&self) -> Result<(usize, usize)> {
        let existing_hashes = {
            let db = self.db.lock().expect("index db mutex poisoned");
            db.all_path_hashes()?
        };

        let on_disk = self.scan_all_markdown_files()?;
        let on_disk_set: HashSet<String> = on_disk.iter().map(|d| d.rel_path.clone()).collect();

        // If the DB is empty or page hierarchy changed significantly, do a fast full batch rebuild.
        if existing_hashes.is_empty() && !on_disk.is_empty() {
            let count = self.reindex_all()?;
            return Ok((count, 0));
        }

        let mut removed = 0usize;
        for rel_path in existing_hashes.keys() {
            if !on_disk_set.contains(rel_path) {
                let mut db = self.db.lock().expect("index db mutex poisoned");
                if db.remove_by_rel_path(rel_path)? {
                    removed += 1;
                }
            }
        }

        let mut changed_paths = Vec::new();
        for file in &on_disk {
            let unchanged = existing_hashes
                .get(&file.rel_path)
                .is_some_and(|h| h == &file.content_hash);
            if !unchanged {
                changed_paths.push(file.rel_path.clone());
            }
        }

        let updated = changed_paths.len();
        for rel_path in changed_paths {
            let _ = self.index_rel_path(&rel_path)?;
        }

        Ok((updated, removed))
    }

    /// Indexes or updates a single Markdown file given its workspace-relative path.
    pub fn index_rel_path(&self, rel_path: &str) -> Result<Option<DocumentRecord>> {
        let kind = match classify_rel_path(rel_path) {
            Some(k) => k,
            None => return Ok(None),
        };

        let abs_path = resolve_safe_path(&self.root, rel_path)?;
        if !abs_path.is_file() {
            let mut db = self.db.lock().expect("index db mutex poisoned");
            db.remove_by_rel_path(rel_path)?;
            return Ok(None);
        }

        let bytes = fs::read(&abs_path)?;
        let content_hash = blake3_hex(&bytes);
        let raw = String::from_utf8_lossy(&bytes);
        let mtime_ms = file_mtime_ms(&abs_path);
        let parsed = parse_document(&raw);

        let parent_id = if kind == DocumentKind::Page {
            self.resolve_parent_id_from_db(rel_path)?
        } else {
            None
        };
        let sort_order = if kind == DocumentKind::Page {
            self.resolve_sort_order(rel_path)
        } else {
            0
        };

        let id = resolve_doc_id(&parsed.frontmatter, rel_path, kind);
        let title = resolve_title(&parsed, rel_path, kind);
        let (created_ms, updated_ms) =
            resolve_timestamps(&parsed.frontmatter, rel_path, kind, mtime_ms);
        let tags_text = parsed.frontmatter.tags.join(" ");

        let record = DocumentRecord {
            id,
            rel_path: rel_path.to_string(),
            kind,
            parent_id,
            sort_order,
            title,
            excerpt: parsed.excerpt,
            preview_markdown: parsed.preview_markdown,
            is_truncated: parsed.is_truncated,
            char_count: parsed.char_count,
            tags: parsed.frontmatter.tags,
            agent_processed: parsed.frontmatter.agent_processed,
            meta_json: parsed.meta_json,
            content_hash,
            created_ms,
            updated_ms,
            images: parsed.preview_images,
        };

        let assets = self.resolve_asset_metadata(&parsed.asset_hashes);
        let mut links = self.resolve_links_from_db(&parsed.raw_links)?;
        links.retain(|(target_id, _)| *target_id != record.id);

        let input = IndexDocumentInput {
            record: record.clone(),
            body_plain: parsed.body_plain,
            tags_text,
            links,
            assets,
            reminders: parsed.reminders,
        };

        let mut db = self.db.lock().expect("index db mutex poisoned");
        db.upsert_document(&input)?;
        Ok(Some(record))
    }

    /// Removes a deleted file from the index.
    pub fn remove_rel_path(&self, rel_path: &str) -> Result<bool> {
        let mut db = self.db.lock().expect("index db mutex poisoned");
        db.remove_by_rel_path(rel_path)
    }

    /// Creates a new stream entry in `thread/YYYY-MM/<ULID>.md` and updates SQLite.
    pub fn add_stream_entry(&self, content: &str, tags: &[String]) -> Result<DocumentRecord> {
        self.add_stream_entry_with_options(
            content,
            &AddStreamOptions {
                tags: tags.to_vec(),
                ..Default::default()
            },
        )
    }

    /// Creates a new stream entry with optional explicit timestamps, title,
    /// `agent_processed` flag, and extra frontmatter properties.
    ///
    /// When `opts.created_ms` is set, the generated ULID and `thread/YYYY-MM/`
    /// bucket are anchored to that timestamp so historical imports preserve
    /// chronological order and activity heatmaps.
    pub fn add_stream_entry_with_options(
        &self,
        content: &str,
        opts: &AddStreamOptions,
    ) -> Result<DocumentRecord> {
        let trimmed = content.trim();
        if trimmed.is_empty() {
            return Err(QuietError::InvalidInput(
                "stream entry content cannot be empty".to_string(),
            ));
        }
        validate_extra_fields(&opts.extra)?;

        let created_dt = match opts.created_ms {
            Some(ms) => Utc.timestamp_millis_opt(ms).single().ok_or_else(|| {
                QuietError::InvalidInput(format!("created_ms out of range: {ms}"))
            })?,
            None => Utc::now(),
        };
        let updated_dt = match opts.updated_ms {
            Some(ms) => Utc.timestamp_millis_opt(ms).single().ok_or_else(|| {
                QuietError::InvalidInput(format!("updated_ms out of range: {ms}"))
            })?,
            None => created_dt,
        };

        let ulid = match opts.created_ms {
            Some(ms) => Ulid::from_parts(ms.max(0) as u64, Ulid::new().random()),
            None => Ulid::new(),
        };
        let id = ulid.to_string();
        let ym = created_dt.format("%Y-%m").to_string();
        let rel_path = format!("thread/{ym}/{id}.md");

        let clean_tags = clean_tags_list(&opts.tags);
        let clean_title = opts
            .title
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned);

        let fm = Frontmatter {
            id: Some(id),
            title: clean_title,
            created_at: Some(created_dt.to_rfc3339_opts(SecondsFormat::Millis, true)),
            updated_at: Some(updated_dt.to_rfc3339_opts(SecondsFormat::Millis, true)),
            tags: clean_tags,
            agent_processed: opts.agent_processed,
            extra: opts.extra.clone(),
        };

        let markdown = render_document(&fm, trimmed)?;
        atomic_write_bytes(
            &self.root,
            &rel_path,
            markdown.as_bytes(),
            Some(&self.self_write_guard),
        )?;

        self.index_rel_path(&rel_path)?
            .ok_or_else(|| QuietError::NotFound(rel_path))
    }

    /// Looks up the indexed record for a workspace-relative path.
    pub fn record_by_rel_path(&self, rel_path: &str) -> Result<Option<DocumentRecord>> {
        let db = self.db.lock().expect("index db mutex poisoned");
        db.get_by_rel_path(rel_path)
    }

    /// Reads the full document detail from disk on demand (never used for list scrolling).
    pub fn read_document(&self, id_or_path: &str) -> Result<DocumentDetail> {
        let record = self.resolve_document_record(id_or_path)?;

        let abs_path = resolve_safe_path(&self.root, &record.rel_path)?;
        let raw_markdown = fs::read_to_string(&abs_path)?;
        let parsed = parse_document(&raw_markdown);

        let (children, backlinks) = {
            let db = self.db.lock().expect("index db mutex poisoned");
            let children = if record.kind == DocumentKind::Page {
                db.page_children(&record.id)?
            } else {
                Vec::new()
            };
            let backlinks = db.backlinks(&record.id)?;
            (children, backlinks)
        };

        Ok(DocumentDetail {
            record,
            body_markdown: parsed.body_markdown,
            raw_markdown,
            children,
            backlinks,
        })
    }

    pub fn list_stream(&self, opts: &StreamListOptions) -> Result<StreamListResult> {
        let db = self.db.lock().expect("index db mutex poisoned");
        db.list_stream(opts)
    }

    pub fn stream_month_buckets(&self) -> Result<Vec<MonthBucket>> {
        let db = self.db.lock().expect("index db mutex poisoned");
        db.stream_month_buckets()
    }

    pub fn stream_review(&self, mode: ReviewMode, limit: usize) -> Result<Vec<DocumentRecord>> {
        let db = self.db.lock().expect("index db mutex poisoned");
        db.stream_review(mode, limit)
    }

    pub fn page_tree(&self) -> Result<Vec<PageTreeNode>> {
        let db = self.db.lock().expect("index db mutex poisoned");
        db.page_tree()
    }

    /// Lists structured pages in deterministic sidebar order with optional parent, tag, and limit filters.
    pub fn list_pages(
        &self,
        parent: Option<&str>,
        tag: Option<&str>,
        limit: Option<usize>,
    ) -> Result<Vec<DocumentRecord>> {
        let parent_id = if let Some(target) = parent {
            let rec = self.resolve_document_record(target)?;
            if rec.kind != DocumentKind::Page {
                return Err(QuietError::InvalidInput(
                    "parent must be a structured page".to_string(),
                ));
            }
            Some(rec.id)
        } else {
            None
        };
        let db = self.db.lock().expect("index db mutex poisoned");
        db.list_pages(parent_id.as_deref(), tag, limit)
    }

    pub fn list_tags(&self) -> Result<Vec<String>> {
        let db = self.db.lock().expect("index db mutex poisoned");
        db.list_tags()
    }

    pub fn list_reminders(
        &self,
        include_done: bool,
        due_before_ms: Option<i64>,
    ) -> Result<Vec<crate::model::ReminderItem>> {
        let db = self.db.lock().expect("index db mutex poisoned");
        db.list_reminders(include_done, due_before_ms)
    }

    /// Rewrites `favorite: true` and contiguous `favorite_order: 0..n` for the
    /// given page IDs, returning the refreshed page tree.
    pub fn reorder_favorites(&self, ordered_ids: &[String]) -> Result<Vec<PageTreeNode>> {
        for (idx, id) in ordered_ids.iter().enumerate() {
            let mut extra = serde_json::Map::new();
            extra.insert("favorite".to_string(), serde_json::Value::Bool(true));
            extra.insert(
                "favorite_order".to_string(),
                serde_json::Value::from(idx as i64),
            );
            self.update_document(
                id,
                &UpdateDocumentOptions {
                    extra,
                    ..Default::default()
                },
            )?;
        }
        self.page_tree()
    }

    pub fn search(&self, query: &str, limit: usize) -> Result<Vec<SearchResult>> {
        let db = self.db.lock().expect("index db mutex poisoned");
        db.search(query, limit)
    }

    /// Returns unprocessed stream items with full bodies for external AI agents (`quiet list-unprocessed`).
    pub fn list_unprocessed(
        &self,
        since_ms: Option<i64>,
        limit: usize,
    ) -> Result<Vec<UnprocessedItem>> {
        let records = {
            let db = self.db.lock().expect("index db mutex poisoned");
            db.list_unprocessed_records(since_ms, limit)?
        };

        let mut items = Vec::with_capacity(records.len());
        for rec in records {
            let abs = resolve_safe_path(&self.root, &rec.rel_path)?;
            let body = if abs.is_file() {
                let raw = fs::read_to_string(&abs)?;
                parse_document(&raw).body_markdown
            } else {
                rec.excerpt.clone()
            };

            items.push(UnprocessedItem {
                id: rec.id,
                rel_path: rec.rel_path,
                created_at: ms_to_rfc3339(rec.created_ms),
                updated_at: ms_to_rfc3339(rec.updated_ms),
                tags: rec.tags,
                char_count: rec.char_count,
                body,
            });
        }
        Ok(items)
    }

    /// Marks one or more documents as `agent_processed: true` atomically and refreshes index.
    pub fn mark_processed(&self, ids_or_paths: &[String]) -> Result<Vec<DocumentRecord>> {
        let _write_guard = self.acquire_write_lock()?;
        let now_str = Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true);
        let mut updated = Vec::with_capacity(ids_or_paths.len());

        for key in ids_or_paths {
            let rec = {
                let db = self.db.lock().expect("index db mutex poisoned");
                db.get_by_id_or_path(key)?
            }
            .ok_or_else(|| QuietError::NotFound(key.clone()))?;

            let abs = resolve_safe_path(&self.root, &rec.rel_path)?;
            let raw = fs::read_to_string(&abs)?;
            let next = set_agent_processed(&raw, &rec.id, &now_str)?;

            atomic_write_bytes(
                &self.root,
                &rec.rel_path,
                next.as_bytes(),
                Some(&self.self_write_guard),
            )?;

            if let Some(reindexed) = self.index_rel_path(&rec.rel_path)? {
                updated.push(reindexed);
            }
        }

        Ok(updated)
    }

    /// Sets or removes (`null`) extra frontmatter properties of a document,
    /// keeping its body and `updated_at` untouched, and re-indexes it.
    pub fn set_document_properties(
        &self,
        id_or_path: &str,
        fields: &serde_json::Map<String, serde_json::Value>,
    ) -> Result<DocumentRecord> {
        let _write_guard = self.acquire_write_lock()?;
        let rec = {
            let db = self.db.lock().expect("index db mutex poisoned");
            db.get_by_id_or_path(id_or_path)?
        }
        .ok_or_else(|| QuietError::NotFound(id_or_path.to_string()))?;

        let abs = resolve_safe_path(&self.root, &rec.rel_path)?;
        let raw = fs::read_to_string(&abs)?;
        let next = set_frontmatter_fields(&raw, &rec.id, fields)?;
        if next != raw {
            atomic_write_bytes(
                &self.root,
                &rec.rel_path,
                next.as_bytes(),
                Some(&self.self_write_guard),
            )?;
        }

        self.index_rel_path(&rec.rel_path)?
            .ok_or_else(|| QuietError::NotFound(rec.rel_path))
    }

    /// Atomically replaces or appends a ` ```view ` block inside a document and re-indexes it.
    pub fn upsert_view(
        &self,
        doc_id_or_path: &str,
        view_id: &str,
        payload: &str,
    ) -> Result<DocumentRecord> {
        let _write_guard = self.acquire_write_lock()?;
        let rec = {
            let db = self.db.lock().expect("index db mutex poisoned");
            db.get_by_id_or_path(doc_id_or_path)?
        }
        .ok_or_else(|| QuietError::NotFound(doc_id_or_path.to_string()))?;

        let abs = resolve_safe_path(&self.root, &rec.rel_path)?;
        let raw = fs::read_to_string(&abs)?;
        let next = upsert_view_block(&raw, view_id, payload)?;

        atomic_write_bytes(
            &self.root,
            &rec.rel_path,
            next.as_bytes(),
            Some(&self.self_write_guard),
        )?;

        self.index_rel_path(&rec.rel_path)?
            .ok_or_else(|| QuietError::NotFound(rec.rel_path))
    }

    /// Saves edited Markdown body while preserving all existing YAML frontmatter fields
    /// verbatim (including unknown extra fields), updating `updated_at` and optionally `title`.
    pub fn save_document_body(
        &self,
        id_or_path: &str,
        body_markdown: &str,
        new_title: Option<&str>,
    ) -> Result<DocumentRecord> {
        self.save_document_body_inner(id_or_path, body_markdown, new_title, true)
    }

    pub(crate) fn save_document_body_without_snapshot(
        &self,
        id_or_path: &str,
        body_markdown: &str,
        new_title: Option<&str>,
    ) -> Result<DocumentRecord> {
        self.save_document_body_inner(id_or_path, body_markdown, new_title, false)
    }

    fn save_document_body_inner(
        &self,
        id_or_path: &str,
        body_markdown: &str,
        new_title: Option<&str>,
        record_snapshot: bool,
    ) -> Result<DocumentRecord> {
        let rec = {
            let db = self.db.lock().expect("index db mutex poisoned");
            db.get_by_id_or_path(id_or_path)?
        }
        .ok_or_else(|| QuietError::NotFound(id_or_path.to_string()))?;

        let abs = resolve_safe_path(&self.root, &rec.rel_path)?;
        let raw = fs::read_to_string(&abs)?;
        if record_snapshot {
            if let Err(err) = self.snapshot_before_write(&rec.id, &raw, Some(body_markdown), false) {
            eprintln!("[quiet] snapshot_before_write failed for {}: {err}", rec.id);
        }
        }
        let parsed = parse_document(&raw);
        let mut fm = parsed.frontmatter;
        if fm.id.is_none() {
            fm.id = Some(rec.id.clone());
        }
        if fm.created_at.is_none() {
            fm.created_at = Some(ms_to_rfc3339(rec.created_ms));
        }
        fm.updated_at = Some(Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true));
        if let Some(t) = new_title {
            let trimmed = t.trim();
            if !trimmed.is_empty() {
                fm.title = Some(trimmed.to_string());
            }
        }

        let rendered = render_document(&fm, body_markdown)?;
        atomic_write_bytes(
            &self.root,
            &rec.rel_path,
            rendered.as_bytes(),
            Some(&self.self_write_guard),
        )?;

        self.index_rel_path(&rec.rel_path)?
            .ok_or_else(|| QuietError::NotFound(rec.rel_path))
    }

    /// Atomically updates an existing document's body and/or frontmatter fields
    /// while preserving all untouched YAML frontmatter keys.
    pub fn update_document(
        &self,
        id_or_path: &str,
        opts: &UpdateDocumentOptions,
    ) -> Result<DocumentRecord> {
        validate_extra_fields(&opts.extra)?;
        let _write_guard = self.acquire_write_lock()?;

        let rec = self.resolve_document_record(id_or_path)?;
        let abs = resolve_safe_path(&self.root, &rec.rel_path)?;
        let raw = fs::read_to_string(&abs)?;
        if let Some(incoming_body) = opts.body.as_deref() {
            if let Err(err) = self.snapshot_before_write(&rec.id, &raw, Some(incoming_body), false) {
                eprintln!("[quiet] snapshot_before_write failed for {}: {err}", rec.id);
            }
        }
        let parsed = parse_document(&raw);

        let mut fm = parsed.frontmatter;
        if fm.id.is_none() {
            fm.id = Some(rec.id.clone());
        }
        if let Some(created_ms) = opts.created_ms {
            let dt = Utc
                .timestamp_millis_opt(created_ms)
                .single()
                .ok_or_else(|| {
                    QuietError::InvalidInput(format!("created_ms out of range: {created_ms}"))
                })?;
            fm.created_at = Some(dt.to_rfc3339_opts(SecondsFormat::Millis, true));
        } else if fm.created_at.is_none() {
            fm.created_at = Some(ms_to_rfc3339(rec.created_ms));
        }

        if let Some(updated_ms) = opts.updated_ms {
            let dt = Utc
                .timestamp_millis_opt(updated_ms)
                .single()
                .ok_or_else(|| {
                    QuietError::InvalidInput(format!("updated_ms out of range: {updated_ms}"))
                })?;
            fm.updated_at = Some(dt.to_rfc3339_opts(SecondsFormat::Millis, true));
        } else if opts.body.is_some() || opts.title.is_some() || opts.tags.is_some() {
            fm.updated_at = Some(Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true));
        }

        if let Some(t) = opts.title.as_deref() {
            let trimmed = t.trim();
            if !trimmed.is_empty() {
                fm.title = Some(trimmed.to_string());
            }
        }
        if let Some(tags) = &opts.tags {
            fm.tags = clean_tags_list(tags);
        }
        for (key, value) in &opts.extra {
            if value.is_null() {
                fm.extra.remove(key);
            } else {
                fm.extra.insert(key.clone(), value.clone());
            }
        }

        let next_body = opts
            .body
            .as_deref()
            .unwrap_or(parsed.body_markdown.as_str());
        let rendered = render_document(&fm, next_body)?;
        atomic_write_bytes(
            &self.root,
            &rec.rel_path,
            rendered.as_bytes(),
            Some(&self.self_write_guard),
        )?;

        self.index_rel_path(&rec.rel_path)?
            .ok_or_else(|| QuietError::NotFound(rec.rel_path))
    }

    /// Atomically appends Markdown content to an existing document under a cross-process
    /// advisory write lock, preserving all untouched YAML frontmatter keys.
    pub fn append_document(
        &self,
        id_or_path: &str,
        opts: &AppendDocumentOptions,
    ) -> Result<DocumentRecord> {
        validate_extra_fields(&opts.extra)?;
        if opts.content.is_empty() {
            return Err(QuietError::InvalidInput(
                "append content cannot be empty".to_string(),
            ));
        }
        let _write_guard = self.acquire_write_lock()?;

        let rec = self.resolve_document_record(id_or_path)?;
        let abs = resolve_safe_path(&self.root, &rec.rel_path)?;
        let raw = fs::read_to_string(&abs)?;
        let parsed = parse_document(&raw);

        let existing = parsed.body_markdown.trim_end_matches('\n');
        let next_body = if existing.trim().is_empty() {
            opts.content.clone()
        } else {
            let sep = opts.separator.as_deref().unwrap_or("\n\n");
            let addition = if opts.separator.is_none() {
                opts.content.trim_start_matches('\n')
            } else {
                opts.content.as_str()
            };
            format!("{existing}{sep}{addition}")
        };

        if let Err(err) = self.snapshot_before_write(&rec.id, &raw, Some(&next_body), false) {
            eprintln!("[quiet] snapshot_before_write failed for {}: {err}", rec.id);
        }

        let mut fm = parsed.frontmatter;
        if fm.id.is_none() {
            fm.id = Some(rec.id.clone());
        }
        if let Some(created_ms) = opts.created_ms {
            let dt = Utc
                .timestamp_millis_opt(created_ms)
                .single()
                .ok_or_else(|| {
                    QuietError::InvalidInput(format!("created_ms out of range: {created_ms}"))
                })?;
            fm.created_at = Some(dt.to_rfc3339_opts(SecondsFormat::Millis, true));
        } else if fm.created_at.is_none() {
            fm.created_at = Some(ms_to_rfc3339(rec.created_ms));
        }

        if let Some(updated_ms) = opts.updated_ms {
            let dt = Utc
                .timestamp_millis_opt(updated_ms)
                .single()
                .ok_or_else(|| {
                    QuietError::InvalidInput(format!("updated_ms out of range: {updated_ms}"))
                })?;
            fm.updated_at = Some(dt.to_rfc3339_opts(SecondsFormat::Millis, true));
        } else {
            fm.updated_at = Some(Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true));
        }

        if let Some(t) = opts.title.as_deref() {
            let trimmed = t.trim();
            if !trimmed.is_empty() {
                fm.title = Some(trimmed.to_string());
            }
        }
        if let Some(tags) = &opts.tags {
            fm.tags = clean_tags_list(tags);
        }
        for (key, value) in &opts.extra {
            if value.is_null() {
                fm.extra.remove(key);
            } else {
                fm.extra.insert(key.clone(), value.clone());
            }
        }

        let rendered = render_document(&fm, &next_body)?;
        atomic_write_bytes(
            &self.root,
            &rec.rel_path,
            rendered.as_bytes(),
            Some(&self.self_write_guard),
        )?;

        self.index_rel_path(&rec.rel_path)?
            .ok_or_else(|| QuietError::NotFound(rec.rel_path))
    }

    /// Stores raw binary image/attachment bytes under `assets/<blake3[..2]>/<blake3>.<ext>`
    /// with content-addressed deduplication and zero base64 overhead (`DESIGN.md` §3.1 & §8.1).
    pub fn save_binary_asset(&self, bytes: &[u8], ext: &str) -> Result<AssetUploadResult> {
        if bytes.is_empty() {
            return Err(QuietError::InvalidInput(
                "asset payload cannot be empty".to_string(),
            ));
        }

        let clean_ext = sanitize_extension(ext);
        let hash = blake3_hex(bytes);
        let shard = &hash[..2];
        let rel_path = format!("assets/{shard}/{hash}.{clean_ext}");
        let abs_path = resolve_safe_path(&self.root, &rel_path)?;

        let deduplicated = if abs_path.is_file() {
            true
        } else {
            atomic_write_bytes(&self.root, &rel_path, bytes, None)?;
            false
        };

        Ok(AssetUploadResult {
            hash,
            rel_path,
            byte_size: bytes.len() as u64,
            deduplicated,
        })
    }

    /// Creates a new structured page under `pages/` or nested under `parent_id`'s companion folder.
    pub fn create_page(&self, title: &str, parent_id: Option<&str>) -> Result<DocumentRecord> {
        self.create_page_with_options(&CreatePageOptions {
            title: title.to_string(),
            parent: parent_id.map(ToOwned::to_owned),
            ..Default::default()
        })
    }

    /// Creates a new structured page with optional body, parent (ID or relative path),
    /// tags, historical timestamps, extra frontmatter properties, and filename slug.
    pub fn create_page_with_options(&self, opts: &CreatePageOptions) -> Result<DocumentRecord> {
        validate_extra_fields(&opts.extra)?;

        let clean_title = opts.title.trim();
        let display_title = if clean_title.is_empty() {
            "Untitled"
        } else {
            clean_title
        };

        let target_dir_rel = self.resolve_parent_dir_rel(opts.parent.as_deref())?;
        let stem_source = opts
            .slug
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(display_title);
        let stem_base = sanitize_filename_stem(stem_source);
        let file_name = pick_unique_md_filename(&self.root.join(&target_dir_rel), &stem_base);
        let rel_path = format!("{target_dir_rel}/{file_name}");

        let created_dt = match opts.created_ms {
            Some(ms) => Utc.timestamp_millis_opt(ms).single().ok_or_else(|| {
                QuietError::InvalidInput(format!("created_ms out of range: {ms}"))
            })?,
            None => Utc::now(),
        };
        let updated_dt = match opts.updated_ms {
            Some(ms) => Utc.timestamp_millis_opt(ms).single().ok_or_else(|| {
                QuietError::InvalidInput(format!("updated_ms out of range: {ms}"))
            })?,
            None => created_dt,
        };

        let id = match opts.created_ms {
            Some(ms) => Ulid::from_parts(ms.max(0) as u64, Ulid::new().random()).to_string(),
            None => Ulid::new().to_string(),
        };
        let fm = Frontmatter {
            id: Some(id),
            title: Some(display_title.to_string()),
            created_at: Some(created_dt.to_rfc3339_opts(SecondsFormat::Millis, true)),
            updated_at: Some(updated_dt.to_rfc3339_opts(SecondsFormat::Millis, true)),
            tags: clean_tags_list(&opts.tags),
            agent_processed: false,
            extra: opts.extra.clone(),
        };

        let default_body = format!("# {display_title}\n\n");
        let body = opts.body.as_deref().unwrap_or(default_body.as_str());
        let rendered = render_document(&fm, body)?;
        atomic_write_bytes(
            &self.root,
            &rel_path,
            rendered.as_bytes(),
            Some(&self.self_write_guard),
        )?;

        // Append to target directory `_order.json` so ordering stays deterministic.
        let mut order = self.current_sibling_order(&target_dir_rel);
        if !order.iter().any(|e| e == &file_name) {
            order.push(file_name);
        }
        self.write_order_json(&target_dir_rel, &order)?;

        self.index_rel_path(&rel_path)?
            .ok_or_else(|| QuietError::NotFound(rel_path))
    }

    /// Moves and/or reorders a page anywhere in the `pages/` hierarchy (supporting
    /// unlimited nesting and companion child-directory relocation) while persisting `_order.json`.
    pub fn move_page(
        &self,
        page_id: &str,
        new_parent_id: Option<&str>,
        new_index: usize,
    ) -> Result<Vec<PageTreeNode>> {
        let page = self.resolve_document_record(page_id)?;

        if page.kind != DocumentKind::Page {
            return Err(QuietError::InvalidInput(
                "only structured pages can be reordered in the page tree".to_string(),
            ));
        }

        let resolved_parent = match new_parent_id {
            Some(pid) => Some(self.resolve_document_record(pid)?),
            None => None,
        };

        // Prevent cycles: a page cannot be moved into itself or any of its descendants.
        if let Some(target_parent) = &resolved_parent {
            if target_parent.kind != DocumentKind::Page {
                return Err(QuietError::InvalidInput(
                    "parent must be a structured page".to_string(),
                ));
            }
            if target_parent.id == page.id {
                return Err(QuietError::InvalidInput(
                    "cannot move a page into itself".to_string(),
                ));
            }
            if self.is_descendant(&page.id, &target_parent.id)? {
                return Err(QuietError::InvalidInput(
                    "cannot move a page into one of its descendants".to_string(),
                ));
            }
        }

        let old_path = Path::new(&page.rel_path);
        let old_dir_rel = old_path
            .parent()
            .map(|p| p.to_string_lossy().into_owned())
            .unwrap_or_else(|| "pages".to_string());
        let old_file_name = old_path
            .file_name()
            .and_then(|s| s.to_str())
            .ok_or_else(|| QuietError::InvalidPath(old_path.to_path_buf()))?
            .to_string();
        let old_stem = old_path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("Untitled")
            .to_string();

        let target_dir_rel = self.resolve_parent_dir_rel(new_parent_id)?;
        let same_dir = old_dir_rel == target_dir_rel;

        let final_file_name = if same_dir {
            old_file_name.clone()
        } else {
            let target_dir_abs = resolve_safe_path(&self.root, &target_dir_rel)?;
            fs::create_dir_all(&target_dir_abs)?;

            let next_file_name = pick_unique_md_filename(&target_dir_abs, &old_stem);
            let next_stem = Path::new(&next_file_name)
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or(&old_stem)
                .to_string();

            let src_md = resolve_safe_path(&self.root, &page.rel_path)?;
            let dst_rel = format!("{target_dir_rel}/{next_file_name}");
            let dst_md = resolve_safe_path(&self.root, &dst_rel)?;

            // Register destination hash in SelfWriteGuard so move doesn't echo back.
            if let Ok(bytes) = fs::read(&src_md) {
                self.self_write_guard.record(&dst_rel, &blake3_hex(&bytes));
            }
            fs::rename(&src_md, &dst_md)?;

            // Move companion child folder `<old_dir>/<old_stem>/` alongside the page.
            let old_sub_dir = resolve_safe_path(&self.root, &format!("{old_dir_rel}/{old_stem}"))?;
            if old_sub_dir.is_dir() {
                let new_sub_dir =
                    resolve_safe_path(&self.root, &format!("{target_dir_rel}/{next_stem}"))?;
                fs::rename(&old_sub_dir, &new_sub_dir)?;
            }

            // Clean old parent's `_order.json`.
            let mut old_order = self.current_sibling_order(&old_dir_rel);
            old_order.retain(|item| item != &old_file_name && item != &old_stem);
            self.write_order_json(&old_dir_rel, &old_order)?;

            next_file_name
        };

        // Update destination directory `_order.json` with `final_file_name` at `new_index`.
        let mut target_order = self.current_sibling_order(&target_dir_rel);
        let final_stem = Path::new(&final_file_name)
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or(&final_file_name)
            .to_string();
        target_order.retain(|item| item != &final_file_name && item != &final_stem);
        let clamped_idx = new_index.min(target_order.len());
        target_order.insert(clamped_idx, final_file_name);
        self.write_order_json(&target_dir_rel, &target_order)?;

        self.reindex_all()?;
        self.page_tree()
    }

    /// Deletes a document from disk and the derived index. When deleting a
    /// structured page that owns a companion subfolder (`pages/Foo/`), its
    /// nested child pages are also deleted so no orphan folders remain.
    pub fn delete_document(&self, id_or_path: &str) -> Result<DeleteDocumentResult> {
        let rec = self.resolve_document_record(id_or_path)?;
        let abs = resolve_safe_path(&self.root, &rec.rel_path)?;
        let mut deleted_ids = vec![rec.id.clone()];

        if rec.kind == DocumentKind::Page {
            // Collect descendant IDs before removing files so callers can close open views.
            let tree = self.page_tree()?;
            fn collect_descendants(nodes: &[PageTreeNode], target_id: &str, out: &mut Vec<String>) {
                for node in nodes {
                    if node.id == target_id {
                        fn push_all(children: &[PageTreeNode], out: &mut Vec<String>) {
                            for child in children {
                                out.push(child.id.clone());
                                push_all(&child.children, out);
                            }
                        }
                        push_all(&node.children, out);
                        return;
                    }
                    collect_descendants(&node.children, target_id, out);
                }
            }
            collect_descendants(&tree, &rec.id, &mut deleted_ids);

            let rel_path = Path::new(&rec.rel_path);
            let parent_dir_rel = rel_path
                .parent()
                .map(|p| p.to_string_lossy().into_owned())
                .unwrap_or_else(|| "pages".to_string());
            let file_name = rel_path
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or_default()
                .to_string();
            let stem = rel_path
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or_default()
                .to_string();

            if abs.is_file() {
                fs::remove_file(&abs)?;
            }
            let companion_dir_rel = format!("{parent_dir_rel}/{stem}");
            if let Ok(companion_abs) = resolve_safe_path(&self.root, &companion_dir_rel) {
                if companion_abs.is_dir() {
                    fs::remove_dir_all(&companion_abs)?;
                }
            }

            let mut order = self.current_sibling_order(&parent_dir_rel);
            order.retain(|item| item != &file_name && item != &stem);
            if !order.is_empty()
                || self
                    .root
                    .join(&parent_dir_rel)
                    .join("_order.json")
                    .is_file()
            {
                let _ = self.write_order_json(&parent_dir_rel, &order);
            }

            self.reindex_all()?;
        } else {
            if abs.is_file() {
                fs::remove_file(&abs)?;
            }
            self.remove_rel_path(&rec.rel_path)?;
        }

        // Clean up any local version snapshots belonging to deleted documents.
        for id in &deleted_ids {
            let _ = self.clear_document_versions(id);
        }

        let deleted_count = deleted_ids.len();
        Ok(DeleteDocumentResult {
            deleted_ids,
            deleted_count,
        })
    }

    /// Promotes a stream entry into the structured `pages/` tree (`DESIGN.md` §7.3 `Cmd+Shift+P`),
    /// preserving its immutable ULID and frontmatter metadata so references remain intact.
    pub fn promote_stream_to_page(
        &self,
        stream_id: &str,
        title: Option<&str>,
        parent_id: Option<&str>,
    ) -> Result<DocumentRecord> {
        let rec = {
            let db = self.db.lock().expect("index db mutex poisoned");
            db.get_by_id_or_path(stream_id)?
        }
        .ok_or_else(|| QuietError::NotFound(stream_id.to_string()))?;

        if rec.kind != DocumentKind::Stream {
            return Err(QuietError::InvalidInput(
                "document is already a structured page".to_string(),
            ));
        }

        let old_abs = resolve_safe_path(&self.root, &rec.rel_path)?;
        let raw = fs::read_to_string(&old_abs)?;
        let parsed = parse_document(&raw);

        let derived_title = title
            .map(str::trim)
            .filter(|t| !t.is_empty())
            .map(ToOwned::to_owned)
            .or_else(|| parsed.frontmatter.title.clone())
            .or_else(|| parsed.first_heading.clone())
            .or_else(|| {
                parsed
                    .excerpt
                    .lines()
                    .next()
                    .map(|l| l.chars().take(36).collect::<String>())
                    .filter(|s| !s.trim().is_empty())
            })
            .unwrap_or_else(|| format!("Note-{}", &rec.id[..8.min(rec.id.len())]));

        let target_dir_rel = self.resolve_parent_dir_rel(parent_id)?;
        let stem_base = sanitize_filename_stem(&derived_title);
        let file_name = pick_unique_md_filename(&self.root.join(&target_dir_rel), &stem_base);
        let new_rel_path = format!("{target_dir_rel}/{file_name}");

        let mut fm = parsed.frontmatter;
        fm.id = Some(rec.id.clone());
        fm.title = Some(derived_title);
        if fm.created_at.is_none() {
            fm.created_at = Some(ms_to_rfc3339(rec.created_ms));
        }
        fm.updated_at = Some(Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true));

        let rendered = render_document(&fm, &parsed.body_markdown)?;
        atomic_write_bytes(
            &self.root,
            &new_rel_path,
            rendered.as_bytes(),
            Some(&self.self_write_guard),
        )?;

        let _ = fs::remove_file(&old_abs);
        self.remove_rel_path(&rec.rel_path)?;

        let mut order = self.current_sibling_order(&target_dir_rel);
        if !order.iter().any(|e| e == &file_name) {
            order.push(file_name);
        }
        self.write_order_json(&target_dir_rel, &order)?;

        self.index_rel_path(&new_rel_path)?
            .ok_or_else(|| QuietError::NotFound(new_rel_path))
    }

    /// Runs a safe parameterized local query over SQLite for `mode: query` view blocks.
    pub fn query_view_rows(
        &self,
        spec: &ViewQuerySpec,
    ) -> Result<Vec<serde_json::Map<String, serde_json::Value>>> {
        let db = self.db.lock().expect("index db mutex poisoned");
        db.query_view_rows(spec)
    }

    fn resolve_document_record(&self, id_or_path: &str) -> Result<DocumentRecord> {
        let trimmed = id_or_path.trim().trim_start_matches("./");
        let db = self.db.lock().expect("index db mutex poisoned");
        if let Some(rec) = db.get_by_id_or_path(trimmed)? {
            return Ok(rec);
        }
        if !trimmed.starts_with("pages/") && !trimmed.starts_with("thread/") {
            if let Some(rec) = db.get_by_rel_path(&format!("pages/{trimmed}"))? {
                return Ok(rec);
            }
            if !trimmed.ends_with(".md") {
                if let Some(rec) = db.get_by_rel_path(&format!("pages/{trimmed}.md"))? {
                    return Ok(rec);
                }
            }
        }
        Err(QuietError::NotFound(id_or_path.to_string()))
    }

    fn resolve_parent_dir_rel(&self, parent_id_or_path: Option<&str>) -> Result<String> {
        let Some(pid) = parent_id_or_path else {
            return Ok("pages".to_string());
        };
        let parent = self.resolve_document_record(pid)?;

        if parent.kind != DocumentKind::Page {
            return Err(QuietError::InvalidInput(
                "parent must be a structured page".to_string(),
            ));
        }

        let rel_no_ext = parent
            .rel_path
            .strip_suffix(".md")
            .unwrap_or(&parent.rel_path);
        Ok(rel_no_ext.to_string())
    }

    fn is_descendant(&self, ancestor_id: &str, candidate_id: &str) -> Result<bool> {
        let db = self.db.lock().expect("index db mutex poisoned");
        let mut cursor = Some(candidate_id.to_string());
        let mut guard_steps = 0usize;
        while let Some(id) = cursor {
            if id == ancestor_id {
                return Ok(true);
            }
            guard_steps += 1;
            if guard_steps > 256 {
                break;
            }
            cursor = db.get_by_id(&id)?.and_then(|d| d.parent_id);
        }
        Ok(false)
    }

    pub(crate) fn current_sibling_order(&self, dir_rel: &str) -> Vec<String> {
        let dir_abs = self.root.join(dir_rel);
        let existing = load_order_json(&dir_abs);
        let mut disk_md_files: Vec<String> = fs::read_dir(&dir_abs)
            .into_iter()
            .flatten()
            .flatten()
            .filter_map(|e| {
                let path = e.path();
                if path.is_file()
                    && path.extension().and_then(|x| x.to_str()) == Some("md")
                    && !is_hidden_or_temp(&path)
                {
                    path.file_name()
                        .and_then(|n| n.to_str())
                        .map(ToOwned::to_owned)
                } else {
                    None
                }
            })
            .collect();
        disk_md_files.sort_by_key(|a| a.to_lowercase());

        let mut ordered = Vec::new();
        for entry in existing {
            let matched = disk_md_files.iter().find(|f| {
                *f == &entry
                    || Path::new(f).file_stem().and_then(|s| s.to_str()) == Some(entry.as_str())
            });
            if let Some(file_name) = matched {
                if !ordered.contains(file_name) {
                    ordered.push(file_name.clone());
                }
            }
        }
        for file_name in disk_md_files {
            if !ordered.contains(&file_name) {
                ordered.push(file_name);
            }
        }
        ordered
    }

    pub(crate) fn write_order_json(&self, dir_rel: &str, order: &[String]) -> Result<()> {
        let rel_path = format!("{dir_rel}/_order.json");
        let abs = self.root.join(&rel_path);
        let mut order_file = fs::read_to_string(&abs)
            .map(|raw| crate::order::OrderFile::parse_str(&raw))
            .unwrap_or_default();
        let hlc_stamp = crate::order::default_order_hlc("local");
        order_file.apply_ordered_list(order, &hlc_stamp);
        let bytes = order_file.to_pretty_bytes()?;
        atomic_write_bytes(&self.root, &rel_path, &bytes, Some(&self.self_write_guard))?;
        Ok(())
    }

    /// Per-day created / last-edited counts for a collection over the `days`
    /// local days ending at `now_ms` (see [`crate::activity`]).
    pub fn activity_heatmap(
        &self,
        scope: &crate::activity::ActivityScope,
        now_ms: i64,
        tz_offset_minutes: i32,
        days: u32,
    ) -> Result<crate::activity::ActivityHeatmap> {
        if let crate::activity::ActivityScope::PageSubtree { root_id } = scope {
            let root = {
                let db = self.db.lock().expect("index db mutex poisoned");
                db.get_by_id(root_id)?
            }
            .ok_or_else(|| QuietError::NotFound(root_id.clone()))?;
            if root.kind != DocumentKind::Page {
                return Err(QuietError::InvalidInput(
                    "heatmap collections must be structured pages".to_string(),
                ));
            }
        }
        let stamps = {
            let db = self.db.lock().expect("index db mutex poisoned");
            db.activity_timestamps(scope)?
        };
        Ok(crate::activity::bucket_activity(
            &stamps,
            now_ms,
            tz_offset_minutes,
            days,
        ))
    }

    pub fn stats(&self) -> Result<WorkspaceStats> {
        let (stream_count, page_count, total_chars) = {
            let db = self.db.lock().expect("index db mutex poisoned");
            db.counts()?
        };
        let index_bytes = fs::metadata(&self.db_path).map(|m| m.len()).unwrap_or(0);
        Ok(WorkspaceStats {
            workspace_path: self.root.to_string_lossy().into_owned(),
            stream_count,
            page_count,
            total_chars,
            index_bytes,
        })
    }

    /// Resolves a local asset file under `assets/` safely for desktop `asset://` serving.
    pub fn resolve_asset_path(&self, asset_rel: &str) -> Result<PathBuf> {
        let normalized = asset_rel.trim_start_matches('/');
        let rel = if normalized.starts_with("assets/") {
            normalized.to_string()
        } else {
            format!("assets/{normalized}")
        };
        resolve_safe_path(&self.root, &rel)
    }

    pub fn index_is_empty(&self) -> Result<bool> {
        let db = self.db.lock().expect("index db mutex poisoned");
        Ok(db.document_count()? == 0)
    }

    pub(crate) fn all_indexed_path_hashes(&self) -> Result<HashMap<String, String>> {
        let db = self.db.lock().expect("index db mutex poisoned");
        db.all_path_hashes()
    }

    pub(crate) fn scan_all_markdown_files(&self) -> Result<Vec<DiscoveredFile>> {
        let mut files = Vec::new();
        for dir_name in ["thread", "pages"] {
            let base = self.root.join(dir_name);
            if !base.exists() {
                continue;
            }
            for entry in WalkDir::new(&base).follow_links(false) {
                let entry = match entry {
                    Ok(e) => e,
                    Err(_) => continue,
                };
                if !entry.file_type().is_file() {
                    continue;
                }
                let path = entry.path();
                if path.extension().and_then(|e| e.to_str()) != Some("md") {
                    continue;
                }
                if is_hidden_or_temp(path) {
                    continue;
                }
                let Ok(rel_path) = normalize_rel_path(&self.root, path) else {
                    continue;
                };
                let Some(kind) = classify_rel_path(&rel_path) else {
                    continue;
                };
                let bytes = fs::read(path)?;
                let content_hash = blake3_hex(&bytes);
                let mtime_ms = file_mtime_ms(path);
                files.push(DiscoveredFile {
                    rel_path,
                    kind,
                    bytes,
                    content_hash,
                    mtime_ms,
                });
            }
        }
        Ok(files)
    }

    fn prepare_batch(&self, discovered: &[DiscoveredFile]) -> Result<Vec<IndexDocumentInput>> {
        let mut order_cache: HashMap<PathBuf, Vec<String>> = HashMap::new();
        let mut parsed_items: Vec<(String, DocumentKind, String, i64, ParsedDocument)> =
            Vec::with_capacity(discovered.len());

        // Pass 1: parse all files and build lookup tables for parent resolution and wiki links.
        let mut path_to_id: HashMap<String, String> = HashMap::with_capacity(discovered.len());
        let mut title_to_id: HashMap<String, String> = HashMap::with_capacity(discovered.len());
        let mut stem_to_id: HashMap<String, String> = HashMap::with_capacity(discovered.len());

        for file in discovered {
            let raw = String::from_utf8_lossy(&file.bytes);
            let parsed = parse_document(&raw);
            let id = resolve_doc_id(&parsed.frontmatter, &file.rel_path, file.kind);
            let title = resolve_title(&parsed, &file.rel_path, file.kind);

            path_to_id.insert(file.rel_path.clone(), id.clone());
            if !title.is_empty() {
                title_to_id.insert(title.to_lowercase(), id.clone());
            }
            if let Some(stem) = Path::new(&file.rel_path)
                .file_stem()
                .and_then(|s| s.to_str())
            {
                stem_to_id.insert(stem.to_lowercase(), id.clone());
            }

            parsed_items.push((
                file.rel_path.clone(),
                file.kind,
                file.content_hash.clone(),
                file.mtime_ms,
                parsed,
            ));
        }

        // Pass 2: assemble full `IndexDocumentInput` with parent IDs, sort order, links, and assets.
        let mut out = Vec::with_capacity(parsed_items.len());
        for (rel_path, kind, content_hash, mtime_ms, parsed) in parsed_items {
            let id = path_to_id
                .get(&rel_path)
                .cloned()
                .unwrap_or_else(|| resolve_doc_id(&parsed.frontmatter, &rel_path, kind));
            let title = resolve_title(&parsed, &rel_path, kind);
            let (created_ms, updated_ms) =
                resolve_timestamps(&parsed.frontmatter, &rel_path, kind, mtime_ms);

            let parent_id = if kind == DocumentKind::Page {
                resolve_parent_id_in_map(&rel_path, &path_to_id)
            } else {
                None
            };
            let sort_order = if kind == DocumentKind::Page {
                self.resolve_sort_order_cached(&rel_path, &mut order_cache)
            } else {
                0
            };

            let links = parsed
                .raw_links
                .iter()
                .filter_map(|(target, context)| {
                    let target_id =
                        resolve_link_target(target, &path_to_id, &title_to_id, &stem_to_id)?;
                    if target_id == id {
                        return None;
                    }
                    Some((target_id, context.clone()))
                })
                .collect();

            let assets = self.resolve_asset_metadata(&parsed.asset_hashes);
            let tags_text = parsed.frontmatter.tags.join(" ");

            let record = DocumentRecord {
                id,
                rel_path,
                kind,
                parent_id,
                sort_order,
                title,
                excerpt: parsed.excerpt,
                preview_markdown: parsed.preview_markdown,
                is_truncated: parsed.is_truncated,
                char_count: parsed.char_count,
                tags: parsed.frontmatter.tags,
                agent_processed: parsed.frontmatter.agent_processed,
                meta_json: parsed.meta_json,
                content_hash,
                created_ms,
                updated_ms,
                images: parsed.preview_images,
            };

            out.push(IndexDocumentInput {
                record,
                body_plain: parsed.body_plain,
                tags_text,
                links,
                assets,
                reminders: parsed.reminders,
            });
        }

        Ok(out)
    }

    fn resolve_parent_id_from_db(&self, rel_path: &str) -> Result<Option<String>> {
        let db = self.db.lock().expect("index db mutex poisoned");
        for candidate in candidate_parent_paths(rel_path) {
            if let Some(parent) = db.get_by_rel_path(&candidate)? {
                return Ok(Some(parent.id));
            }
        }
        Ok(None)
    }

    fn resolve_links_from_db(
        &self,
        raw_links: &[(String, String)],
    ) -> Result<Vec<(String, String)>> {
        if raw_links.is_empty() {
            return Ok(Vec::new());
        }
        let db = self.db.lock().expect("index db mutex poisoned");
        let mut resolved = Vec::new();
        for (target, context) in raw_links {
            // Keep the edge even when sync delivers the source before the target.
            if let Some(id) = note_link_id(target) {
                resolved.push((id, context.clone()));
                continue;
            }
            let normalized = target
                .split('#')
                .next()
                .unwrap_or(target)
                .trim_start_matches("./");
            if let Some(doc) = db.get_by_id_or_path(normalized)? {
                resolved.push((doc.id, context.clone()));
            } else if let Some(doc) = db.get_by_rel_path(&format!("pages/{normalized}"))? {
                resolved.push((doc.id, context.clone()));
            } else if let Some(doc) = db.get_by_rel_path(&format!("pages/{normalized}.md"))? {
                resolved.push((doc.id, context.clone()));
            }
        }
        Ok(resolved)
    }

    fn resolve_sort_order(&self, rel_path: &str) -> i64 {
        let mut cache = HashMap::new();
        self.resolve_sort_order_cached(rel_path, &mut cache)
    }

    fn resolve_sort_order_cached(
        &self,
        rel_path: &str,
        cache: &mut HashMap<PathBuf, Vec<String>>,
    ) -> i64 {
        let path = Path::new(rel_path);
        let Some(parent_rel) = path.parent() else {
            return DEFAULT_SORT_ORDER;
        };
        let dir_abs = self.root.join(parent_rel);
        let order_list = cache
            .entry(dir_abs.clone())
            .or_insert_with(|| load_order_json(&dir_abs));

        let file_name = path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or_default();
        let stem = path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or_default();

        order_list
            .iter()
            .position(|entry| entry == file_name || entry == stem)
            .map(|idx| idx as i64)
            .unwrap_or(DEFAULT_SORT_ORDER)
    }

    fn resolve_asset_metadata(&self, hashes: &[String]) -> Vec<(String, u64, bool)> {
        hashes
            .iter()
            .map(|hash| {
                let shard = &hash[..2];
                let dir = self.root.join("assets").join(shard);
                let mut found_size = 0u64;
                let mut cached = false;
                if let Ok(entries) = fs::read_dir(&dir) {
                    for entry in entries.flatten() {
                        let name = entry.file_name().to_string_lossy().into_owned();
                        if name.starts_with(hash) {
                            if let Ok(meta) = entry.metadata() {
                                found_size = meta.len();
                                cached = true;
                                break;
                            }
                        }
                    }
                }
                (hash.clone(), found_size, cached)
            })
            .collect()
    }
}

pub(crate) struct DiscoveredFile {
    pub(crate) rel_path: String,
    pub(crate) kind: DocumentKind,
    pub(crate) bytes: Vec<u8>,
    pub(crate) content_hash: String,
    pub(crate) mtime_ms: i64,
}

fn ensure_workspace_dirs(root: &Path) -> Result<()> {
    fs::create_dir_all(root.join("thread"))?;
    fs::create_dir_all(root.join("pages"))?;
    fs::create_dir_all(root.join("assets"))?;
    Ok(())
}

/// One-time non-destructive migration of legacy `<root>/.internal/{recent,followed}.json`
/// into the externalized device-local `state_dir`.
fn migrate_legacy_internal_state(root: &Path, state_dir: &Path) {
    let legacy_dir = root.join(".internal");
    if !legacy_dir.is_dir() || legacy_dir == state_dir {
        return;
    }
    for file in ["recent.json", "followed.json"] {
        let src = legacy_dir.join(file);
        let dst = state_dir.join(file);
        if src.is_file() && !dst.exists() {
            let _ = fs::copy(&src, &dst);
        }
    }
}

/// One-time migration for iOS installs upgraded from older versions whose `state_dir`
/// hashed the rotating sandbox container UUID: copies the newest sibling's `sync/`
/// config/state and `recent.json` into the new stable `state_dir`.
fn migrate_orphaned_ios_container_state(canonical_root: &Path, state_dir: &Path) {
    if !normalize_state_key_path(canonical_root).starts_with("ios-app-container/") {
        return;
    }
    let dst_sync_cfg = state_dir.join("sync").join("config.json");
    if dst_sync_cfg.is_file() {
        return;
    }
    let Some(parent) = state_dir.parent() else {
        return;
    };
    let Ok(entries) = fs::read_dir(parent) else {
        return;
    };

    let mut best: Option<(std::time::SystemTime, PathBuf)> = None;
    for entry in entries.flatten() {
        let dir = entry.path();
        if dir == state_dir || !dir.is_dir() {
            continue;
        }
        let cfg = dir.join("sync").join("config.json");
        if let Ok(md) = fs::metadata(&cfg) {
            if md.is_file() {
                let mtime = md.modified().unwrap_or(std::time::UNIX_EPOCH);
                if best.as_ref().map(|(t, _)| mtime > *t).unwrap_or(true) {
                    best = Some((mtime, dir));
                }
            }
        }
    }

    let Some((_, legacy_dir)) = best else {
        return;
    };

    copy_state_dir_files(&legacy_dir, state_dir);
}

/// One-time non-destructive migration for Windows installs upgraded from <= v0.8.4
/// whose `state_dir` key hashed the `\\?\` verbatim path returned by `fs::canonicalize`.
fn migrate_legacy_windows_verbatim_state(canonical_root: &Path, state_dir: &Path) {
    let raw = canonical_root.to_string_lossy();
    let bytes = raw.as_bytes();
    let legacy_raw = if bytes.len() >= 3
        && bytes[0].is_ascii_alphabetic()
        && bytes[1] == b':'
        && (bytes[2] == b'\\' || bytes[2] == b'/')
    {
        format!(r"\\?\{raw}")
    } else if let Some(rest) = raw.strip_prefix(r"\\") {
        if rest.starts_with(r"?\") {
            return;
        }
        format!(r"\\?\UNC\{rest}")
    } else {
        return;
    };

    let Some(parent) = state_dir.parent() else {
        return;
    };
    let legacy_hash = blake3_hex(legacy_raw.as_bytes());
    let legacy_dir = parent.join(&legacy_hash[..16]);
    if legacy_dir == state_dir || !legacy_dir.is_dir() {
        return;
    }

    copy_state_dir_files(&legacy_dir, state_dir);
}

fn copy_state_dir_files(legacy_dir: &Path, state_dir: &Path) {
    let legacy_sync = legacy_dir.join("sync");
    let dst_sync = state_dir.join("sync");
    for file in ["config.json", "state.json"] {
        let src = legacy_sync.join(file);
        let dst = dst_sync.join(file);
        if src.is_file() && !dst.exists() {
            let _ = fs::copy(&src, &dst);
        }
    }
    copy_tree_missing_only(&legacy_sync.join("base"), &dst_sync.join("base"));
    copy_tree_missing_only(&legacy_dir.join("versions"), &state_dir.join("versions"));
    for file in ["recent.json", "followed.json", "fired_reminders.json"] {
        let src = legacy_dir.join(file);
        let dst = state_dir.join(file);
        if src.is_file() && !dst.exists() {
            let _ = fs::copy(&src, &dst);
        }
    }
}

fn copy_tree_missing_only(src_root: &Path, dst_root: &Path) {
    if !src_root.is_dir() {
        return;
    }
    for entry in WalkDir::new(src_root)
        .follow_links(false)
        .into_iter()
        .flatten()
    {
        if !entry.file_type().is_file() {
            continue;
        }
        if let Ok(rel) = entry.path().strip_prefix(src_root) {
            let target = dst_root.join(rel);
            if !target.exists() {
                if let Some(p) = target.parent() {
                    let _ = fs::create_dir_all(p);
                }
                let _ = fs::copy(entry.path(), &target);
            }
        }
    }
}

pub fn classify_rel_path(rel_path: &str) -> Option<DocumentKind> {
    if !rel_path.ends_with(".md") {
        return None;
    }
    if rel_path.starts_with("thread/") {
        Some(DocumentKind::Stream)
    } else if rel_path.starts_with("pages/") {
        Some(DocumentKind::Page)
    } else {
        None
    }
}

pub(crate) fn is_hidden_or_temp(path: &Path) -> bool {
    path.file_name()
        .and_then(|n| n.to_str())
        .is_some_and(|name| name.starts_with('.') || name.ends_with(".tmp"))
}

fn file_mtime_ms(path: &Path) -> i64 {
    fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or_else(|| Utc::now().timestamp_millis())
}

pub(crate) fn resolve_doc_id(fm: &Frontmatter, rel_path: &str, kind: DocumentKind) -> String {
    if let Some(id) = &fm.id {
        return id.clone();
    }
    if kind == DocumentKind::Stream {
        if let Some(stem) = Path::new(rel_path).file_stem().and_then(|s| s.to_str()) {
            if Ulid::from_string(stem).is_ok() {
                return stem.to_uppercase();
            }
        }
    }
    // Deterministic stable ID when an imported file has no frontmatter ID yet.
    let hash = blake3_hex(rel_path.as_bytes());
    format!("doc_{}", &hash[..22])
}

pub(crate) fn resolve_title(parsed: &ParsedDocument, rel_path: &str, kind: DocumentKind) -> String {
    if let Some(title) = &parsed.frontmatter.title {
        return title.clone();
    }
    if let Some(h1) = &parsed.first_heading {
        return h1.clone();
    }
    match kind {
        DocumentKind::Page => Path::new(rel_path)
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("Untitled")
            .to_string(),
        DocumentKind::Stream => String::new(),
    }
}

fn resolve_timestamps(
    fm: &Frontmatter,
    rel_path: &str,
    kind: DocumentKind,
    mtime_ms: i64,
) -> (i64, i64) {
    let created_ms = fm
        .created_at
        .as_deref()
        .and_then(parse_timestamp_ms)
        .or_else(|| {
            if kind == DocumentKind::Stream {
                Path::new(rel_path)
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .and_then(|stem| Ulid::from_string(stem).ok())
                    .map(|u| u.timestamp_ms() as i64)
            } else {
                None
            }
        })
        .unwrap_or(mtime_ms);

    let updated_ms = fm
        .updated_at
        .as_deref()
        .and_then(parse_timestamp_ms)
        .unwrap_or(mtime_ms.max(created_ms));

    (created_ms, updated_ms)
}

pub fn parse_timestamp_ms(value: &str) -> Option<i64> {
    let trimmed = value.trim();
    if let Ok(dt) = DateTime::parse_from_rfc3339(trimmed) {
        return Some(dt.timestamp_millis());
    }
    if let Ok(ndt) = NaiveDateTime::parse_from_str(trimmed, "%Y-%m-%d %H:%M:%S") {
        return Some(Utc.from_utc_datetime(&ndt).timestamp_millis());
    }
    if let Ok(nd) = NaiveDate::parse_from_str(trimmed, "%Y-%m-%d") {
        let ndt = nd.and_hms_opt(0, 0, 0)?;
        return Some(Utc.from_utc_datetime(&ndt).timestamp_millis());
    }
    if let Ok(num) = trimmed.parse::<i64>() {
        // Distinguish seconds vs milliseconds.
        return Some(if num > 10_000_000_000 {
            num
        } else {
            num * 1000
        });
    }
    None
}

pub fn ms_to_rfc3339(ms: i64) -> String {
    Utc.timestamp_millis_opt(ms)
        .single()
        .unwrap_or_else(Utc::now)
        .to_rfc3339_opts(SecondsFormat::Millis, true)
}

/// Computes parent `.md` candidates for a page path under `pages/` (page-as-container rule).
/// Example: `pages/Novel/Vol1/Ch1.md` -> `["pages/Novel/Vol1.md", "pages/Novel.md"]`.
fn candidate_parent_paths(rel_path: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut current = Path::new(rel_path).parent();
    while let Some(dir) = current {
        let dir_str = dir.to_string_lossy();
        if dir_str.is_empty() || dir_str == "pages" {
            break;
        }
        out.push(format!("{dir_str}.md"));
        current = dir.parent();
    }
    out
}

fn resolve_parent_id_in_map(
    rel_path: &str,
    path_to_id: &HashMap<String, String>,
) -> Option<String> {
    for candidate in candidate_parent_paths(rel_path) {
        if let Some(id) = path_to_id.get(&candidate) {
            return Some(id.clone());
        }
    }
    None
}

/// The path remains readable Markdown. A Quiet fragment always wins, even
/// when another note now occupies the original path.
fn note_link_id(target: &str) -> Option<String> {
    let (path, id) = target.split_once("#quiet=")?;
    if !path.to_ascii_lowercase().ends_with(".md") {
        return None;
    }
    Some(
        percent_encoding::percent_decode_str(id)
            .decode_utf8_lossy()
            .into_owned(),
    )
}

pub(crate) fn resolve_link_target(
    raw_target: &str,
    path_to_id: &HashMap<String, String>,
    title_to_id: &HashMap<String, String>,
    stem_to_id: &HashMap<String, String>,
) -> Option<String> {
    if let Some(id) = note_link_id(raw_target) {
        return Some(id);
    }
    let cleaned = raw_target
        .split('#')
        .next()
        .unwrap_or(raw_target)
        .trim()
        .trim_start_matches("./");
    if cleaned.is_empty() {
        return None;
    }

    if let Some(id) = path_to_id.get(cleaned) {
        return Some(id.clone());
    }
    let pages_rel = format!("pages/{cleaned}");
    if let Some(id) = path_to_id.get(&pages_rel) {
        return Some(id.clone());
    }
    let pages_md = format!("pages/{cleaned}.md");
    if let Some(id) = path_to_id.get(&pages_md) {
        return Some(id.clone());
    }

    let lower = cleaned.to_lowercase();
    if let Some(id) = title_to_id.get(&lower) {
        return Some(id.clone());
    }
    let stem = lower.strip_suffix(".md").unwrap_or(&lower);
    stem_to_id.get(stem).cloned()
}

fn load_order_json(dir: &Path) -> Vec<String> {
    let path = dir.join("_order.json");
    let Ok(text) = fs::read_to_string(path) else {
        return Vec::new();
    };
    crate::order::OrderFile::parse_str(&text).ordered_names()
}

fn sanitize_extension(ext: &str) -> String {
    let clean: String = ext
        .trim()
        .trim_start_matches('.')
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .map(|c| c.to_ascii_lowercase())
        .take(8)
        .collect();
    if clean.is_empty() {
        "bin".to_string()
    } else {
        clean
    }
}

pub(crate) fn sanitize_filename_stem(title: &str) -> String {
    let cleaned: String = title
        .trim()
        .chars()
        .map(|c| match c {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' | '\n' | '\r' | '\t' => '-',
            _ => c,
        })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.');
    if trimmed.is_empty() {
        "Untitled".to_string()
    } else {
        trimmed.chars().take(80).collect()
    }
}

pub(crate) fn pick_unique_md_filename(dir: &Path, stem: &str) -> String {
    let first = format!("{stem}.md");
    if !dir.join(&first).exists() {
        return first;
    }
    for n in 2..10_000 {
        let candidate = format!("{stem}-{n}.md");
        if !dir.join(&candidate).exists() {
            return candidate;
        }
    }
    format!("{stem}-{}.md", Ulid::new())
}

fn clean_tags_list(tags: &[String]) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for raw in tags {
        let trimmed = raw.trim();
        if !trimmed.is_empty() && seen.insert(trimmed.to_string()) {
            out.push(trimmed.to_string());
        }
    }
    out
}

fn validate_extra_fields(fields: &serde_json::Map<String, serde_json::Value>) -> Result<()> {
    for key in fields.keys() {
        if key.trim().is_empty() || RESERVED_FRONTMATTER_KEYS.contains(&key.as_str()) {
            return Err(QuietError::InvalidInput(format!(
                "frontmatter field `{key}` is reserved; use its dedicated option instead"
            )));
        }
    }
    Ok(())
}

#[cfg(test)]
mod windows_state_migration_tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn migrates_legacy_windows_verbatim_state_dir() {
        let parent = tempdir().unwrap();
        let clean_root = Path::new(r"C:\Users\Alice\Documents\Quiet");
        let legacy_verbatim = r"\\?\C:\Users\Alice\Documents\Quiet";

        let legacy_key = &blake3_hex(legacy_verbatim.as_bytes())[..16];
        let clean_key = &blake3_hex(clean_root.to_string_lossy().as_bytes())[..16];
        assert_ne!(legacy_key, clean_key);

        let legacy_dir = parent.path().join(legacy_key);
        let state_dir = parent.path().join(clean_key);
        fs::create_dir_all(legacy_dir.join("sync").join("base")).unwrap();
        fs::create_dir_all(state_dir.join("sync").join("base")).unwrap();
        fs::write(legacy_dir.join("recent.json"), r#"[{"key":"1"}]"#).unwrap();
        fs::write(legacy_dir.join("followed.json"), r#"[{"path":"C:\\a.md"}]"#).unwrap();
        fs::write(
            legacy_dir.join("sync").join("config.json"),
            r#"{"endpoint":"https://example.com"}"#,
        )
        .unwrap();

        migrate_legacy_windows_verbatim_state(clean_root, &state_dir);

        assert_eq!(
            fs::read_to_string(state_dir.join("recent.json")).unwrap(),
            r#"[{"key":"1"}]"#
        );
        assert_eq!(
            fs::read_to_string(state_dir.join("followed.json")).unwrap(),
            r#"[{"path":"C:\\a.md"}]"#
        );
        assert_eq!(
            fs::read_to_string(state_dir.join("sync").join("config.json")).unwrap(),
            r#"{"endpoint":"https://example.com"}"#
        );
    }
}
