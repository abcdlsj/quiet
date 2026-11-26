use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::UNIX_EPOCH;

use chrono::{DateTime, NaiveDate, NaiveDateTime, SecondsFormat, TimeZone, Utc};
use ulid::Ulid;
use walkdir::WalkDir;

use crate::error::{QuietError, Result};
use crate::frontmatter::{
    parse_document, render_document, set_agent_processed, upsert_view_block, ParsedDocument,
};
use crate::fs_atomic::{
    atomic_write_bytes, blake3_hex, normalize_rel_path, resolve_safe_path, SelfWriteGuard,
};
use crate::index::{IndexDb, IndexDocumentInput};
use crate::model::{
    DocumentDetail, DocumentKind, DocumentRecord, Frontmatter, MonthBucket, PageTreeNode,
    ReviewMode, SearchResult, StreamListOptions, StreamListResult, UnprocessedItem, WorkspaceStats,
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

/// Primary handle to a local Quiet workspace (`DESIGN.md` §3.1).
///
/// Safe to share across threads (`Arc<Workspace>`); SQLite access is serialized
/// via an internal mutex while keeping reads sub-millisecond in WAL mode.
pub struct Workspace {
    root: PathBuf,
    db_path: PathBuf,
    db: Mutex<IndexDb>,
    self_write_guard: Arc<SelfWriteGuard>,
}

impl Workspace {
    /// Opens an existing or new workspace, ensuring the physical directory contract
    /// exists and opening `.internal/index.db` without blocking on a full disk scan.
    pub fn open(root: impl AsRef<Path>) -> Result<Self> {
        let root = root.as_ref().to_path_buf();
        ensure_workspace_dirs(&root)?;

        let canonical_root = fs::canonicalize(&root).unwrap_or(root);
        let db_path = canonical_root.join(".internal").join("index.db");
        let db = IndexDb::open(&db_path)?;

        Ok(Self {
            root: canonical_root,
            db_path,
            db: Mutex::new(db),
            self_write_guard: Arc::new(SelfWriteGuard::new()),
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

    pub fn self_write_guard(&self) -> Arc<SelfWriteGuard> {
        Arc::clone(&self.self_write_guard)
    }

    /// Fully rebuilds `.internal/index.db` from `stream/` and `pages/` on disk.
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
            is_truncated: parsed.is_truncated,
            char_count: parsed.char_count,
            tags: parsed.frontmatter.tags,
            agent_processed: parsed.frontmatter.agent_processed,
            meta_json: parsed.meta_json,
            content_hash,
            created_ms,
            updated_ms,
        };

        let assets = self.resolve_asset_metadata(&parsed.asset_hashes);
        let links = self.resolve_links_from_db(&parsed.raw_links)?;

        let input = IndexDocumentInput {
            record: record.clone(),
            body_plain: parsed.body_plain,
            tags_text,
            links,
            assets,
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

    /// Creates a new stream entry in `stream/YYYY-MM/<ULID>.md` and updates SQLite.
    pub fn add_stream_entry(&self, content: &str, tags: &[String]) -> Result<DocumentRecord> {
        let trimmed = content.trim();
        if trimmed.is_empty() {
            return Err(QuietError::InvalidInput(
                "stream entry content cannot be empty".to_string(),
            ));
        }

        let now = Utc::now();
        let ulid = Ulid::new();
        let id = ulid.to_string();
        let ym = now.format("%Y-%m").to_string();
        let rel_path = format!("stream/{ym}/{id}.md");
        let ts = now.to_rfc3339_opts(SecondsFormat::Millis, true);

        let clean_tags: Vec<String> = tags
            .iter()
            .map(|t| t.trim().to_string())
            .filter(|t| !t.is_empty())
            .collect();

        let fm = Frontmatter {
            id: Some(id),
            title: None,
            created_at: Some(ts.clone()),
            updated_at: Some(ts),
            tags: clean_tags,
            agent_processed: false,
            extra: serde_json::Map::new(),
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

    /// Reads the full document detail from disk on demand (never used for list scrolling).
    pub fn read_document(&self, id_or_path: &str) -> Result<DocumentDetail> {
        let record = {
            let db = self.db.lock().expect("index db mutex poisoned");
            db.get_by_id_or_path(id_or_path)?
        }
        .ok_or_else(|| QuietError::NotFound(id_or_path.to_string()))?;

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

    /// Atomically replaces or appends a ` ```view ` block inside a document and re-indexes it.
    pub fn upsert_view(
        &self,
        doc_id_or_path: &str,
        view_id: &str,
        payload: &str,
    ) -> Result<DocumentRecord> {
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

    fn scan_all_markdown_files(&self) -> Result<Vec<DiscoveredFile>> {
        let mut files = Vec::new();
        for dir_name in ["stream", "pages"] {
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
                is_truncated: parsed.is_truncated,
                char_count: parsed.char_count,
                tags: parsed.frontmatter.tags,
                agent_processed: parsed.frontmatter.agent_processed,
                meta_json: parsed.meta_json,
                content_hash,
                created_ms,
                updated_ms,
            };

            out.push(IndexDocumentInput {
                record,
                body_plain: parsed.body_plain,
                tags_text,
                links,
                assets,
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
            let normalized = target.trim_start_matches("./");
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

struct DiscoveredFile {
    rel_path: String,
    kind: DocumentKind,
    bytes: Vec<u8>,
    content_hash: String,
    mtime_ms: i64,
}

fn ensure_workspace_dirs(root: &Path) -> Result<()> {
    fs::create_dir_all(root.join("stream"))?;
    fs::create_dir_all(root.join("pages"))?;
    fs::create_dir_all(root.join("assets"))?;
    fs::create_dir_all(root.join(".internal").join("sync_base"))?;
    Ok(())
}

pub fn classify_rel_path(rel_path: &str) -> Option<DocumentKind> {
    if !rel_path.ends_with(".md") {
        return None;
    }
    if rel_path.starts_with("stream/") {
        Some(DocumentKind::Stream)
    } else if rel_path.starts_with("pages/") {
        Some(DocumentKind::Page)
    } else {
        None
    }
}

fn is_hidden_or_temp(path: &Path) -> bool {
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

fn resolve_doc_id(fm: &Frontmatter, rel_path: &str, kind: DocumentKind) -> String {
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

fn resolve_title(parsed: &ParsedDocument, rel_path: &str, kind: DocumentKind) -> String {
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

fn resolve_link_target(
    raw_target: &str,
    path_to_id: &HashMap<String, String>,
    title_to_id: &HashMap<String, String>,
    stem_to_id: &HashMap<String, String>,
) -> Option<String> {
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
    serde_json::from_str::<Vec<String>>(&text).unwrap_or_default()
}
