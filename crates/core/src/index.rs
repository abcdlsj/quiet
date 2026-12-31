use std::collections::{HashMap, HashSet};
use std::path::Path;

use chrono::{Datelike, TimeZone, Utc};
use rusqlite::{params, Connection, OpenFlags, OptionalExtension};

use crate::error::Result;
use crate::fts_simple::{build_fts_query, register_simple_tokenizer};
use crate::model::{
    BacklinkItem, DocumentKind, DocumentRecord, ExtractedReminder, MonthBucket, PageTreeNode,
    ReminderItem, ReviewMode, SearchResult, StreamListOptions, StreamListResult, ViewQuerySpec,
};

const SCHEMA_VERSION: &str = "5";

/// Input row for inserting/updating a document inside SQLite.
#[derive(Debug, Clone)]
pub struct IndexDocumentInput {
    pub record: DocumentRecord,
    pub body_plain: String,
    pub tags_text: String,
    pub links: Vec<(String, String)>,
    pub assets: Vec<(String, u64, bool)>,
    pub reminders: Vec<ExtractedReminder>,
}

/// SQLite WAL + FTS5 derived index (`DESIGN.md` §3.3).
pub struct IndexDb {
    conn: Connection,
}

impl IndexDb {
    /// Opens or creates the SQLite database at `db_path`, enables WAL mode,
    /// statically registers the `simple` CJK/Pinyin tokenizer, and ensures schema.
    pub fn open(db_path: &Path) -> Result<Self> {
        if let Some(parent) = db_path.parent() {
            std::fs::create_dir_all(parent)?;
        }

        let conn = Connection::open(db_path)?;
        conn.busy_timeout(std::time::Duration::from_millis(10_000))?;
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA synchronous = NORMAL;
             PRAGMA foreign_keys = ON;
             PRAGMA temp_store = MEMORY;
             PRAGMA cache_size = -16000;",
        )?;

        register_simple_tokenizer(&conn)?;

        let db = Self { conn };
        db.ensure_schema()?;
        Ok(db)
    }

    /// Flushes the SQLite WAL cleanly before graceful process shutdown / update restart.
    pub fn checkpoint(&self) -> Result<()> {
        self.conn
            .execute_batch("PRAGMA wal_checkpoint(TRUNCATE);")?;
        Ok(())
    }

    /// Reads `(stream_count, page_count)` from an existing `index.db` in strict read-only mode
    /// without creating files or mutating desktop state.
    pub fn open_read_only_counts(db_path: &Path) -> Option<(usize, usize)> {
        if !db_path.is_file() {
            return None;
        }
        let flags = OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX;
        let conn = Connection::open_with_flags(db_path, flags).ok()?;
        let _ = conn.busy_timeout(std::time::Duration::from_millis(2000));
        let stream_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM documents WHERE kind = 'stream'",
                [],
                |row| row.get(0),
            )
            .ok()?;
        let page_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM documents WHERE kind = 'page'",
                [],
                |row| row.get(0),
            )
            .ok()?;
        Some((stream_count.max(0) as usize, page_count.max(0) as usize))
    }

    fn ensure_schema(&self) -> Result<()> {
        self.conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS schema_meta (
                key   TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );",
        )?;

        let existing_version: Option<String> = self
            .conn
            .query_row(
                "SELECT value FROM schema_meta WHERE key = 'version'",
                [],
                |row| row.get(0),
            )
            .optional()?;

        if existing_version.as_deref() != Some(SCHEMA_VERSION) {
            self.conn.execute_batch(
                "DROP TABLE IF EXISTS documents_fts;
                 DROP TABLE IF EXISTS page_links;
                 DROP TABLE IF EXISTS asset_refs;
                 DROP TABLE IF EXISTS reminders;
                 DROP TABLE IF EXISTS documents;",
            )?;
        }

        self.conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS documents (
                id            TEXT PRIMARY KEY,
                rel_path      TEXT NOT NULL UNIQUE,
                kind          TEXT NOT NULL CHECK (kind IN ('stream', 'page')),
                parent_id     TEXT,
                sort_order    INTEGER NOT NULL DEFAULT 0,
                title         TEXT NOT NULL DEFAULT '',
                excerpt       TEXT NOT NULL DEFAULT '',
                preview_markdown TEXT NOT NULL DEFAULT '',
                is_truncated  INTEGER NOT NULL DEFAULT 0,
                char_count    INTEGER NOT NULL DEFAULT 0,
                tags_json     TEXT NOT NULL DEFAULT '[]',
                agent_processed INTEGER NOT NULL DEFAULT 0,
                meta_json     TEXT NOT NULL DEFAULT '{}',
                content_hash  TEXT NOT NULL,
                created_ms    INTEGER NOT NULL,
                updated_ms    INTEGER NOT NULL,
                images_json   TEXT NOT NULL DEFAULT '[]'
            );

            CREATE INDEX IF NOT EXISTS idx_documents_kind_created
                ON documents(kind, created_ms DESC);

            CREATE INDEX IF NOT EXISTS idx_documents_parent_sort
                ON documents(parent_id, sort_order ASC, title ASC);

            CREATE INDEX IF NOT EXISTS idx_documents_kind_processed
                ON documents(kind, agent_processed, created_ms DESC);

            CREATE VIRTUAL TABLE IF NOT EXISTS documents_fts USING fts5(
                doc_id UNINDEXED,
                title,
                body_plain,
                tags_text,
                tokenize = 'simple'
            );

            CREATE TABLE IF NOT EXISTS page_links (
                source_id    TEXT NOT NULL,
                target_id    TEXT NOT NULL,
                context_line TEXT NOT NULL DEFAULT '',
                PRIMARY KEY (source_id, target_id, context_line)
            );

            CREATE INDEX IF NOT EXISTS idx_page_links_target
                ON page_links(target_id);

            CREATE TABLE IF NOT EXISTS asset_refs (
                doc_id       TEXT NOT NULL,
                asset_hash   TEXT NOT NULL,
                byte_size    INTEGER NOT NULL DEFAULT 0,
                local_cached INTEGER NOT NULL DEFAULT 1,
                PRIMARY KEY (doc_id, asset_hash)
            );

            CREATE INDEX IF NOT EXISTS idx_asset_refs_hash
                ON asset_refs(asset_hash);

            CREATE TABLE IF NOT EXISTS reminders (
                doc_id     TEXT NOT NULL,
                line_no    INTEGER NOT NULL,
                fire_at_ms INTEGER NOT NULL,
                snippet    TEXT NOT NULL DEFAULT '',
                is_done    INTEGER NOT NULL DEFAULT 0,
                is_todo    INTEGER NOT NULL DEFAULT 0,
                PRIMARY KEY (doc_id, line_no, fire_at_ms)
            );

            CREATE INDEX IF NOT EXISTS idx_reminders_fire
                ON reminders(is_done, fire_at_ms ASC);",
        )?;

        self.conn.execute(
            "INSERT OR REPLACE INTO schema_meta (key, value) VALUES ('version', ?1)",
            params![SCHEMA_VERSION],
        )?;

        Ok(())
    }

    /// Replaces the entire derived index inside a single SQLite transaction.
    pub fn replace_all(&mut self, docs: &[IndexDocumentInput]) -> Result<()> {
        let tx = self
            .conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        tx.execute_batch(
            "DELETE FROM documents_fts;
             DELETE FROM page_links;
             DELETE FROM asset_refs;
             DELETE FROM reminders;
             DELETE FROM documents;",
        )?;

        {
            let mut doc_stmt = tx.prepare(
                "INSERT INTO documents (
                    id, rel_path, kind, parent_id, sort_order, title, excerpt,
                    is_truncated, char_count, tags_json, agent_processed,
                    meta_json, content_hash, created_ms, updated_ms, images_json,
                    preview_markdown
                ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17)",
            )?;
            let mut fts_stmt = tx.prepare(
                "INSERT INTO documents_fts (doc_id, title, body_plain, tags_text)
                 VALUES (?1, ?2, ?3, ?4)",
            )?;
            let mut link_stmt = tx.prepare(
                "INSERT OR IGNORE INTO page_links (source_id, target_id, context_line)
                 VALUES (?1, ?2, ?3)",
            )?;
            let mut asset_stmt = tx.prepare(
                "INSERT OR REPLACE INTO asset_refs (doc_id, asset_hash, byte_size, local_cached)
                 VALUES (?1, ?2, ?3, ?4)",
            )?;
            let mut reminder_stmt = tx.prepare(
                "INSERT OR REPLACE INTO reminders (doc_id, line_no, fire_at_ms, snippet, is_done, is_todo)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            )?;

            for item in docs {
                let r = &item.record;
                let tags_json = serde_json::to_string(&r.tags)?;
                let images_json = serde_json::to_string(&r.images)?;
                doc_stmt.execute(params![
                    r.id,
                    r.rel_path,
                    r.kind.as_str(),
                    r.parent_id,
                    r.sort_order,
                    r.title,
                    r.excerpt,
                    i64::from(r.is_truncated),
                    r.char_count as i64,
                    tags_json,
                    i64::from(r.agent_processed),
                    r.meta_json,
                    r.content_hash,
                    r.created_ms,
                    r.updated_ms,
                    images_json,
                    r.preview_markdown,
                ])?;

                fts_stmt.execute(params![r.id, r.title, item.body_plain, item.tags_text])?;

                for (target_id, context) in &item.links {
                    link_stmt.execute(params![r.id, target_id, context])?;
                }

                for (asset_hash, byte_size, local_cached) in &item.assets {
                    asset_stmt.execute(params![
                        r.id,
                        asset_hash,
                        *byte_size as i64,
                        i64::from(*local_cached),
                    ])?;
                }

                for rem in &item.reminders {
                    reminder_stmt.execute(params![
                        r.id,
                        rem.line_no as i64,
                        rem.fire_at_ms,
                        rem.snippet,
                        i64::from(rem.is_done),
                        i64::from(rem.is_todo),
                    ])?;
                }
            }
        }

        tx.commit()?;
        Ok(())
    }

    /// Upserts a single document atomically across `documents`, `documents_fts`,
    /// `page_links`, and `asset_refs`.
    pub fn upsert_document(&mut self, item: &IndexDocumentInput) -> Result<()> {
        let tx = self
            .conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let r = &item.record;

        // Clean any conflicting row by either ID or path (handles renames/moves cleanly).
        let mut stale_ids = HashSet::new();
        stale_ids.insert(r.id.clone());
        if let Some(existing_id) = tx
            .query_row(
                "SELECT id FROM documents WHERE rel_path = ?1",
                params![r.rel_path],
                |row| row.get::<_, String>(0),
            )
            .optional()?
        {
            stale_ids.insert(existing_id);
        }

        for id in &stale_ids {
            tx.execute("DELETE FROM documents_fts WHERE doc_id = ?1", params![id])?;
            tx.execute("DELETE FROM page_links WHERE source_id = ?1", params![id])?;
            tx.execute("DELETE FROM asset_refs WHERE doc_id = ?1", params![id])?;
            tx.execute("DELETE FROM reminders WHERE doc_id = ?1", params![id])?;
            tx.execute("DELETE FROM documents WHERE id = ?1", params![id])?;
        }

        let tags_json = serde_json::to_string(&r.tags)?;
        let images_json = serde_json::to_string(&r.images)?;
        tx.execute(
            "INSERT INTO documents (
                id, rel_path, kind, parent_id, sort_order, title, excerpt,
                is_truncated, char_count, tags_json, agent_processed,
                meta_json, content_hash, created_ms, updated_ms, images_json,
                preview_markdown
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17)",
            params![
                r.id,
                r.rel_path,
                r.kind.as_str(),
                r.parent_id,
                r.sort_order,
                r.title,
                r.excerpt,
                i64::from(r.is_truncated),
                r.char_count as i64,
                tags_json,
                i64::from(r.agent_processed),
                r.meta_json,
                r.content_hash,
                r.created_ms,
                r.updated_ms,
                images_json,
                r.preview_markdown,
            ],
        )?;

        tx.execute(
            "INSERT INTO documents_fts (doc_id, title, body_plain, tags_text)
             VALUES (?1, ?2, ?3, ?4)",
            params![r.id, r.title, item.body_plain, item.tags_text],
        )?;

        for (target_id, context) in &item.links {
            tx.execute(
                "INSERT OR IGNORE INTO page_links (source_id, target_id, context_line)
                 VALUES (?1, ?2, ?3)",
                params![r.id, target_id, context],
            )?;
        }

        for (asset_hash, byte_size, local_cached) in &item.assets {
            tx.execute(
                "INSERT OR REPLACE INTO asset_refs (doc_id, asset_hash, byte_size, local_cached)
                 VALUES (?1, ?2, ?3, ?4)",
                params![
                    r.id,
                    asset_hash,
                    *byte_size as i64,
                    i64::from(*local_cached),
                ],
            )?;
        }

        for rem in &item.reminders {
            tx.execute(
                "INSERT OR REPLACE INTO reminders (doc_id, line_no, fire_at_ms, snippet, is_done, is_todo)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![
                    r.id,
                    rem.line_no as i64,
                    rem.fire_at_ms,
                    rem.snippet,
                    i64::from(rem.is_done),
                    i64::from(rem.is_todo),
                ],
            )?;
        }

        tx.commit()?;
        Ok(())
    }

    /// Removes a document and all derived index rows by `rel_path`.
    pub fn remove_by_rel_path(&mut self, rel_path: &str) -> Result<bool> {
        let tx = self
            .conn
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let existing_id: Option<String> = tx
            .query_row(
                "SELECT id FROM documents WHERE rel_path = ?1",
                params![rel_path],
                |row| row.get(0),
            )
            .optional()?;

        let Some(id) = existing_id else {
            return Ok(false);
        };

        tx.execute("DELETE FROM documents_fts WHERE doc_id = ?1", params![id])?;
        tx.execute("DELETE FROM page_links WHERE source_id = ?1", params![id])?;
        tx.execute("DELETE FROM asset_refs WHERE doc_id = ?1", params![id])?;
        tx.execute("DELETE FROM reminders WHERE doc_id = ?1", params![id])?;
        tx.execute("DELETE FROM documents WHERE id = ?1", params![id])?;
        tx.commit()?;
        Ok(true)
    }

    /// Returns a map of `rel_path -> content_hash` for incremental reconciliation.
    pub fn all_path_hashes(&self) -> Result<HashMap<String, String>> {
        let mut stmt = self
            .conn
            .prepare("SELECT rel_path, content_hash FROM documents")?;
        let mut rows = stmt.query([])?;
        let mut map = HashMap::new();
        while let Some(row) = rows.next()? {
            map.insert(row.get(0)?, row.get(1)?);
        }
        Ok(map)
    }

    pub fn document_count(&self) -> Result<usize> {
        let count: i64 = self
            .conn
            .query_row("SELECT COUNT(*) FROM documents", [], |row| row.get(0))?;
        Ok(count.max(0) as usize)
    }

    pub fn get_by_id(&self, id: &str) -> Result<Option<DocumentRecord>> {
        self.conn
            .query_row(
                "SELECT id, rel_path, kind, parent_id, sort_order, title, excerpt,
                        is_truncated, char_count, tags_json, agent_processed,
                        meta_json, content_hash, created_ms, updated_ms, images_json, preview_markdown
                 FROM documents
                 WHERE id = ?1",
                params![id],
                row_to_document,
            )
            .optional()
            .map_err(Into::into)
    }

    pub fn get_by_rel_path(&self, rel_path: &str) -> Result<Option<DocumentRecord>> {
        self.conn
            .query_row(
                "SELECT id, rel_path, kind, parent_id, sort_order, title, excerpt,
                        is_truncated, char_count, tags_json, agent_processed,
                        meta_json, content_hash, created_ms, updated_ms, images_json, preview_markdown
                 FROM documents
                 WHERE rel_path = ?1",
                params![rel_path],
                row_to_document,
            )
            .optional()
            .map_err(Into::into)
    }

    /// Resolves either a document ID or a relative path.
    pub fn get_by_id_or_path(&self, id_or_path: &str) -> Result<Option<DocumentRecord>> {
        if let Some(doc) = self.get_by_id(id_or_path)? {
            return Ok(Some(doc));
        }
        self.get_by_rel_path(id_or_path)
    }

    /// Paginated stream listing ordered by `created_ms DESC`, serving purely from SQLite.
    pub fn list_stream(&self, opts: &StreamListOptions) -> Result<StreamListResult> {
        let limit = opts.limit.unwrap_or(100).min(10_000);
        let offset = opts.offset.unwrap_or(0);

        let month_bounds = opts.month.as_deref().and_then(parse_month_bounds_ms);
        let tag_pattern = opts.tag.as_deref().map(|t| format!("%\"{t}\"%"));

        let mut where_parts = vec!["kind = 'stream'".to_string()];
        let mut params_vec: Vec<rusqlite::types::Value> = Vec::new();

        if let Some((start_ms, end_ms)) = month_bounds {
            where_parts.push("created_ms >= ? AND created_ms < ?".to_string());
            params_vec.push(start_ms.into());
            params_vec.push(end_ms.into());
        }
        if let Some(pat) = tag_pattern {
            where_parts.push("tags_json LIKE ?".to_string());
            params_vec.push(pat.into());
        }

        let where_sql = where_parts.join(" AND ");
        let count_sql = format!("SELECT COUNT(*) FROM documents WHERE {where_sql}");
        let total: i64 = self.conn.query_row(
            &count_sql,
            rusqlite::params_from_iter(params_vec.iter()),
            |row| row.get(0),
        )?;
        let total = total.max(0) as usize;

        let list_sql = format!(
            "SELECT id, rel_path, kind, parent_id, sort_order, title, excerpt,
                    is_truncated, char_count, tags_json, agent_processed,
                    meta_json, content_hash, created_ms, updated_ms, images_json, preview_markdown
             FROM documents
             WHERE {where_sql}
             ORDER BY created_ms DESC, id DESC
             LIMIT ? OFFSET ?"
        );
        let mut list_params = params_vec;
        list_params.push((limit as i64).into());
        list_params.push((offset as i64).into());

        let mut stmt = self.conn.prepare(&list_sql)?;
        let rows = stmt.query_map(
            rusqlite::params_from_iter(list_params.iter()),
            row_to_document,
        )?;
        let mut items = Vec::with_capacity(limit.min(total));
        for row in rows {
            items.push(row?);
        }

        let has_more = offset + items.len() < total;
        Ok(StreamListResult {
            items,
            total,
            has_more,
        })
    }

    /// Computes year-month buckets with exact first offsets for the timeline scrubber ruler.
    pub fn stream_month_buckets(&self) -> Result<Vec<MonthBucket>> {
        let mut stmt = self.conn.prepare(
            "SELECT strftime('%Y-%m', created_ms / 1000, 'unixepoch') AS ym, COUNT(*)
             FROM documents
             WHERE kind = 'stream'
             GROUP BY ym
             ORDER BY ym DESC",
        )?;
        let mut rows = stmt.query([])?;
        let mut buckets = Vec::new();
        let mut running_offset = 0usize;
        while let Some(row) = rows.next()? {
            let month: String = row.get(0)?;
            let count = row.get::<_, i64>(1)?.max(0) as usize;
            buckets.push(MonthBucket {
                month,
                count,
                first_offset: running_offset,
            });
            running_offset += count;
        }
        Ok(buckets)
    }

    /// Returns review cards for Random Walk or On This Day (`DESIGN.md` §7.2).
    pub fn stream_review(&self, mode: ReviewMode, limit: usize) -> Result<Vec<DocumentRecord>> {
        let capped = limit.clamp(1, 50) as i64;
        match mode {
            ReviewMode::RandomWalk => {
                let mut stmt = self.conn.prepare(
                    "SELECT id, rel_path, kind, parent_id, sort_order, title, excerpt,
                            is_truncated, char_count, tags_json, agent_processed,
                            meta_json, content_hash, created_ms, updated_ms, images_json, preview_markdown
                     FROM documents
                     WHERE kind = 'stream'
                     ORDER BY RANDOM()
                     LIMIT ?1",
                )?;
                let rows = stmt.query_map(params![capped], row_to_document)?;
                rows.collect::<std::result::Result<Vec<_>, _>>()
                    .map_err(Into::into)
            }
            ReviewMode::OnThisDay => {
                let now = Utc::now();
                let md = format!("{:02}-{:02}", now.month(), now.day());
                let mut stmt = self.conn.prepare(
                    "SELECT id, rel_path, kind, parent_id, sort_order, title, excerpt,
                            is_truncated, char_count, tags_json, agent_processed,
                            meta_json, content_hash, created_ms, updated_ms, images_json, preview_markdown
                     FROM documents
                     WHERE kind = 'stream'
                       AND strftime('%m-%d', created_ms / 1000, 'unixepoch') = ?1
                     ORDER BY created_ms DESC
                     LIMIT ?2",
                )?;
                let rows = stmt.query_map(params![md, capped], row_to_document)?;
                let mut items: Vec<DocumentRecord> =
                    rows.collect::<std::result::Result<Vec<_>, _>>()?;
                // Fall back to same month across prior years if exact day has no entries.
                if items.is_empty() {
                    let m = format!("{:02}", now.month());
                    let mut fallback = self.conn.prepare(
                        "SELECT id, rel_path, kind, parent_id, sort_order, title, excerpt,
                                is_truncated, char_count, tags_json, agent_processed,
                                meta_json, content_hash, created_ms, updated_ms, images_json, preview_markdown
                         FROM documents
                         WHERE kind = 'stream'
                           AND strftime('%m', created_ms / 1000, 'unixepoch') = ?1
                         ORDER BY RANDOM()
                         LIMIT ?2",
                    )?;
                    let fb_rows = fallback.query_map(params![m, capped], row_to_document)?;
                    items = fb_rows.collect::<std::result::Result<Vec<_>, _>>()?;
                }
                Ok(items)
            }
        }
    }

    /// Queries unprocessed stream entries (`agent_processed != true`) for external AI agents.
    pub fn list_unprocessed_records(
        &self,
        since_ms: Option<i64>,
        limit: usize,
    ) -> Result<Vec<DocumentRecord>> {
        let capped = limit.clamp(1, 5000) as i64;
        if let Some(since) = since_ms {
            let mut stmt = self.conn.prepare(
                "SELECT id, rel_path, kind, parent_id, sort_order, title, excerpt,
                        is_truncated, char_count, tags_json, agent_processed,
                        meta_json, content_hash, created_ms, updated_ms, images_json, preview_markdown
                 FROM documents
                 WHERE kind = 'stream' AND agent_processed = 0 AND created_ms >= ?1
                 ORDER BY created_ms DESC
                 LIMIT ?2",
            )?;
            let rows = stmt.query_map(params![since, capped], row_to_document)?;
            rows.collect::<std::result::Result<Vec<_>, _>>()
                .map_err(Into::into)
        } else {
            let mut stmt = self.conn.prepare(
                "SELECT id, rel_path, kind, parent_id, sort_order, title, excerpt,
                        is_truncated, char_count, tags_json, agent_processed,
                        meta_json, content_hash, created_ms, updated_ms, images_json, preview_markdown
                 FROM documents
                 WHERE kind = 'stream' AND agent_processed = 0
                 ORDER BY created_ms DESC
                 LIMIT ?1",
            )?;
            let rows = stmt.query_map(params![capped], row_to_document)?;
            rows.collect::<std::result::Result<Vec<_>, _>>()
                .map_err(Into::into)
        }
    }

    /// Lists structured pages in deterministic sidebar order with optional parent, tag, and limit filters.
    pub fn list_pages(
        &self,
        parent_id: Option<&str>,
        tag: Option<&str>,
        limit: Option<usize>,
    ) -> Result<Vec<DocumentRecord>> {
        let pages: Vec<DocumentRecord> = if let Some(pid) = parent_id {
            let mut stmt = self.conn.prepare(
                "SELECT id, rel_path, kind, parent_id, sort_order, title, excerpt,
                        is_truncated, char_count, tags_json, agent_processed,
                        meta_json, content_hash, created_ms, updated_ms, images_json, preview_markdown
                 FROM documents
                 WHERE kind = 'page' AND parent_id = ?1
                 ORDER BY sort_order ASC, LOWER(title) ASC, rel_path ASC",
            )?;
            let rows = stmt.query_map(params![pid], row_to_document)?;
            rows.collect::<std::result::Result<Vec<_>, _>>()?
        } else {
            let mut stmt = self.conn.prepare(
                "SELECT id, rel_path, kind, parent_id, sort_order, title, excerpt,
                        is_truncated, char_count, tags_json, agent_processed,
                        meta_json, content_hash, created_ms, updated_ms, images_json, preview_markdown
                 FROM documents
                 WHERE kind = 'page'
                 ORDER BY sort_order ASC, LOWER(title) ASC, rel_path ASC",
            )?;
            let rows = stmt.query_map([], row_to_document)?;
            rows.collect::<std::result::Result<Vec<_>, _>>()?
        };

        let tag_filter = tag
            .map(|t| t.trim().trim_start_matches('#').to_lowercase())
            .filter(|t| !t.is_empty());

        let mut filtered: Vec<DocumentRecord> = if let Some(needle) = tag_filter {
            pages
                .into_iter()
                .filter(|p| {
                    p.tags
                        .iter()
                        .any(|t| t.trim().trim_start_matches('#').eq_ignore_ascii_case(&needle))
                })
                .collect()
        } else {
            pages
        };

        if let Some(lim) = limit {
            filtered.truncate(lim);
        }
        Ok(filtered)
    }

    /// Builds the full hierarchical `pages/` tree with recursive character totals.
    pub fn page_tree(&self) -> Result<Vec<PageTreeNode>> {
        let mut stmt = self.conn.prepare(
            "SELECT id, rel_path, kind, parent_id, sort_order, title, excerpt,
                    is_truncated, char_count, tags_json, agent_processed,
                    meta_json, content_hash, created_ms, updated_ms, images_json, preview_markdown
             FROM documents
             WHERE kind = 'page'
             ORDER BY sort_order ASC, LOWER(title) ASC, rel_path ASC",
        )?;
        let pages: Vec<DocumentRecord> = stmt
            .query_map([], row_to_document)?
            .collect::<std::result::Result<Vec<_>, _>>()?;

        let mut by_parent: HashMap<Option<String>, Vec<DocumentRecord>> = HashMap::new();
        let known_ids: HashSet<String> = pages.iter().map(|p| p.id.clone()).collect();

        for page in pages {
            let parent_key = page
                .parent_id
                .as_ref()
                .filter(|pid| known_ids.contains(*pid))
                .cloned();
            by_parent.entry(parent_key).or_default().push(page);
        }

        Ok(build_tree_recursive(&None, &by_parent))
    }

    /// Returns distinct workspace tags (from frontmatter `tags` and inline `#tag`
    /// tokens in document bodies) ordered by usage frequency desc, then alphabetically.
    pub fn list_tags(&self) -> Result<Vec<String>> {
        let mut counts: HashMap<String, usize> = HashMap::new();

        {
            let mut stmt = self
                .conn
                .prepare("SELECT tags_json FROM documents WHERE tags_json != '[]'")?;
            let rows = stmt.query_map([], |row| row.get::<_, String>(0))?;
            for row in rows {
                let raw = row?;
                if let Ok(tags) = serde_json::from_str::<Vec<String>>(&raw) {
                    for tag in tags {
                        let clean = tag.trim().trim_start_matches('#').to_string();
                        if !clean.is_empty() {
                            *counts.entry(clean).or_insert(0) += 1;
                        }
                    }
                }
            }
        }

        {
            let mut stmt = self
                .conn
                .prepare("SELECT body_plain FROM documents_fts WHERE body_plain LIKE '%#%'")?;
            let rows = stmt.query_map([], |row| row.get::<_, String>(0))?;
            for row in rows {
                let body = row?;
                for tag in extract_inline_hashtags(&body) {
                    *counts.entry(tag).or_insert(0) += 1;
                }
            }
        }

        let mut pairs: Vec<(String, usize)> = counts.into_iter().collect();
        pairs.sort_by(|a, b| {
            b.1.cmp(&a.1)
                .then_with(|| a.0.to_lowercase().cmp(&b.0.to_lowercase()))
        });
        Ok(pairs.into_iter().map(|(tag, _)| tag).collect())
    }

    /// Lists indexed reminders ordered chronologically by `fire_at_ms ASC`.
    pub fn list_reminders(
        &self,
        include_done: bool,
        due_before_ms: Option<i64>,
    ) -> Result<Vec<ReminderItem>> {
        let mut sql = String::from(
            "SELECT r.doc_id, d.title, d.rel_path, d.kind, r.line_no, r.fire_at_ms, r.snippet, r.is_done, r.is_todo
             FROM reminders r
             JOIN documents d ON d.id = r.doc_id
             WHERE 1 = 1",
        );
        if !include_done {
            sql.push_str(" AND r.is_done = 0");
        }
        if due_before_ms.is_some() {
            sql.push_str(" AND r.fire_at_ms <= ?1");
        }
        sql.push_str(" ORDER BY r.fire_at_ms ASC, r.doc_id ASC, r.line_no ASC");

        let mut stmt = self.conn.prepare(&sql)?;
        let map_row = |row: &rusqlite::Row<'_>| {
            let kind_str: String = row.get(3)?;
            let line_no: i64 = row.get(4)?;
            let is_done: i64 = row.get(7)?;
            let is_todo: i64 = row.get(8)?;
            Ok(ReminderItem {
                doc_id: row.get(0)?,
                doc_title: row.get(1)?,
                doc_rel_path: row.get(2)?,
                doc_kind: DocumentKind::from_db(&kind_str),
                line_no: line_no.max(1) as usize,
                fire_at_ms: row.get(5)?,
                snippet: row.get(6)?,
                is_done: is_done != 0,
                is_todo: is_todo != 0,
            })
        };

        let mut out = Vec::new();
        if let Some(cutoff) = due_before_ms {
            let rows = stmt.query_map(params![cutoff], map_row)?;
            for row in rows {
                out.push(row?);
            }
        } else {
            let rows = stmt.query_map([], map_row)?;
            for row in rows {
                out.push(row?);
            }
        }
        Ok(out)
    }

    /// Returns direct children (with their subtrees) for a given parent page ID.
    pub fn page_children(&self, parent_id: &str) -> Result<Vec<PageTreeNode>> {
        let tree = self.page_tree()?;
        Ok(find_children_in_tree(&tree, parent_id).unwrap_or_default())
    }

    /// Returns incoming backlinks to `target_id`.
    pub fn backlinks(&self, target_id: &str) -> Result<Vec<BacklinkItem>> {
        let mut stmt = self.conn.prepare(
            "SELECT d.id, d.title, d.rel_path, l.context_line, d.created_ms, d.excerpt
             FROM page_links l
             JOIN documents d ON d.id = l.source_id
             WHERE l.rowid IN (
                 SELECT MIN(rowid) FROM page_links WHERE target_id = ?1 GROUP BY source_id
             ) AND l.source_id != ?1
             ORDER BY d.updated_ms DESC, d.id",
        )?;
        let rows = stmt.query_map(params![target_id], |row| {
            Ok(BacklinkItem {
                source_id: row.get(0)?,
                source_title: row.get(1)?,
                source_rel_path: row.get(2)?,
                context_line: row.get(3)?,
                source_created_ms: row.get(4)?,
                source_excerpt: row.get(5)?,
            })
        })?;
        rows.collect::<std::result::Result<Vec<_>, _>>()
            .map_err(Into::into)
    }

    /// Executes full-text Chinese + Pinyin search using FTS5 BM25 ranking and snippets.
    pub fn search(&self, query: &str, limit: usize) -> Result<Vec<SearchResult>> {
        let Some(fts_expr) = build_fts_query(query) else {
            return Ok(Vec::new());
        };
        let capped = limit.clamp(1, 200) as i64;

        let mut stmt = self.conn.prepare(
            "WITH top_hits AS (
                SELECT
                    doc_id,
                    bm25(documents_fts, 0.0, 10.0, 1.0, 4.0) AS rank,
                    snippet(documents_fts, 2, '<mark>', '</mark>', '…', 20) AS body_snip,
                    snippet(documents_fts, 1, '<mark>', '</mark>', '…', 12) AS title_snip
                FROM documents_fts
                WHERE documents_fts MATCH ?1
                ORDER BY rank ASC
                LIMIT ?2
             )
             SELECT
                d.id,
                d.rel_path,
                d.kind,
                d.title,
                top_hits.body_snip,
                top_hits.title_snip,
                d.excerpt,
                d.tags_json,
                d.created_ms,
                d.updated_ms,
                top_hits.rank
             FROM top_hits
             JOIN documents d ON d.id = top_hits.doc_id
             ORDER BY top_hits.rank ASC, d.updated_ms DESC",
        )?;

        let rows = stmt.query_map(params![fts_expr, capped], |row| {
            let kind_str: String = row.get(2)?;
            let body_snip: String = row.get(4)?;
            let title_snip: String = row.get(5)?;
            let excerpt: String = row.get(6)?;
            let tags_json: String = row.get(7)?;
            let tags: Vec<String> = serde_json::from_str(&tags_json).unwrap_or_default();

            let snippet = if body_snip.contains("<mark>") {
                body_snip
            } else if title_snip.contains("<mark>") {
                if excerpt.is_empty() {
                    title_snip
                } else {
                    format!("{title_snip} — {}", excerpt.lines().next().unwrap_or(""))
                }
            } else if !body_snip.is_empty() {
                body_snip
            } else {
                excerpt.lines().next().unwrap_or("").to_string()
            };

            Ok(SearchResult {
                id: row.get(0)?,
                rel_path: row.get(1)?,
                kind: DocumentKind::from_db(&kind_str),
                title: row.get(3)?,
                snippet,
                tags,
                created_ms: row.get(8)?,
                updated_ms: row.get(9)?,
                score: row.get(10)?,
            })
        })?;

        rows.collect::<std::result::Result<Vec<_>, _>>()
            .map_err(Into::into)
    }

    /// Executes a safe parameterized query over local SQLite `documents` for `mode: query` view blocks.
    pub fn query_view_rows(
        &self,
        spec: &ViewQuerySpec,
    ) -> Result<Vec<serde_json::Map<String, serde_json::Value>>> {
        let mut where_parts: Vec<String> = Vec::new();
        let mut params_vec: Vec<rusqlite::types::Value> = Vec::new();

        if let Some(kind) = &spec.kind {
            if kind == "stream" || kind == "page" {
                where_parts.push("kind = ?".to_string());
                params_vec.push(kind.clone().into());
            }
        }
        if let Some(tag) = &spec.tag {
            let trimmed = tag.trim();
            if !trimmed.is_empty() {
                where_parts.push("tags_json LIKE ?".to_string());
                params_vec.push(format!("%\"{trimmed}\"%").into());
            }
        }
        if let Some(parent_id) = &spec.parent_id {
            where_parts.push("parent_id = ?".to_string());
            params_vec.push(parent_id.clone().into());
        }
        if let Some(processed) = spec.agent_processed {
            where_parts.push("agent_processed = ?".to_string());
            params_vec.push(i64::from(processed).into());
        }

        let where_clause = if where_parts.is_empty() {
            String::new()
        } else {
            format!("WHERE {}", where_parts.join(" AND "))
        };

        let order_clause = match spec.order_by.as_deref() {
            Some("created_desc") => "ORDER BY created_ms DESC",
            Some("title_asc") => "ORDER BY LOWER(title) ASC, rel_path ASC",
            Some("chars_desc") => "ORDER BY char_count DESC",
            _ => "ORDER BY updated_ms DESC",
        };

        let limit = spec.limit.unwrap_or(50).clamp(1, 200) as i64;
        params_vec.push(limit.into());

        let sql = format!(
            "SELECT id, rel_path, kind, parent_id, sort_order, title, excerpt,
                    is_truncated, char_count, tags_json, agent_processed,
                    meta_json, content_hash, created_ms, updated_ms, images_json, preview_markdown
             FROM documents
             {where_clause}
             {order_clause}
             LIMIT ?"
        );

        let mut stmt = self.conn.prepare(&sql)?;
        let docs: Vec<DocumentRecord> = stmt
            .query_map(
                rusqlite::params_from_iter(params_vec.iter()),
                row_to_document,
            )?
            .collect::<std::result::Result<Vec<_>, _>>()?;

        let mut rows = Vec::with_capacity(docs.len());
        for doc in docs {
            let mut row = serde_json::Map::new();
            // Merge custom frontmatter attributes first so core columns stay authoritative.
            if let Ok(serde_json::Value::Object(meta_obj)) =
                serde_json::from_str::<serde_json::Value>(&doc.meta_json)
            {
                for (k, v) in meta_obj {
                    row.insert(k, v);
                }
            }
            row.insert("id".to_string(), serde_json::Value::String(doc.id));
            row.insert("title".to_string(), serde_json::Value::String(doc.title));
            row.insert(
                "rel_path".to_string(),
                serde_json::Value::String(doc.rel_path),
            );
            row.insert(
                "kind".to_string(),
                serde_json::Value::String(doc.kind.as_str().to_string()),
            );
            row.insert(
                "char_count".to_string(),
                serde_json::Value::from(doc.char_count as u64),
            );
            row.insert(
                "chars".to_string(),
                serde_json::Value::from(doc.char_count as u64),
            );
            row.insert(
                "tags".to_string(),
                serde_json::Value::Array(
                    doc.tags
                        .into_iter()
                        .map(serde_json::Value::String)
                        .collect(),
                ),
            );
            row.insert(
                "agent_processed".to_string(),
                serde_json::Value::Bool(doc.agent_processed),
            );
            row.insert(
                "created_at".to_string(),
                serde_json::Value::String(crate::workspace::ms_to_rfc3339(doc.created_ms)),
            );
            row.insert(
                "updated_at".to_string(),
                serde_json::Value::String(crate::workspace::ms_to_rfc3339(doc.updated_ms)),
            );
            rows.push(row);
        }

        Ok(rows)
    }

    /// Returns `(created_ms, updated_ms)` for every document in an activity scope.
    /// Page subtrees are resolved with a recursive CTE over `parent_id`.
    pub fn activity_timestamps(
        &self,
        scope: &crate::activity::ActivityScope,
    ) -> Result<Vec<(i64, i64)>> {
        use crate::activity::ActivityScope;
        let collect = |stmt: &mut rusqlite::Statement<'_>, p: &[&dyn rusqlite::ToSql]| {
            stmt.query_map(p, |row| Ok((row.get(0)?, row.get(1)?)))?
                .collect::<std::result::Result<Vec<(i64, i64)>, _>>()
        };
        let rows = match scope {
            ActivityScope::Stream => {
                let mut stmt = self.conn.prepare(
                    "SELECT created_ms, updated_ms FROM documents WHERE kind = 'stream'",
                )?;
                collect(&mut stmt, &[])?
            }
            ActivityScope::PageSubtree { root_id } => {
                let mut stmt = self.conn.prepare(
                    "WITH RECURSIVE sub(id, depth) AS (
                        SELECT id, 0 FROM documents WHERE parent_id = ?1 AND kind = 'page'
                        UNION
                        SELECT d.id, sub.depth + 1 FROM documents d
                        JOIN sub ON d.parent_id = sub.id
                        WHERE d.kind = 'page' AND sub.depth < 256
                     )
                     SELECT d.created_ms, d.updated_ms
                     FROM documents d
                     WHERE d.id IN (SELECT id FROM sub) AND d.id != ?1",
                )?;
                collect(&mut stmt, &[root_id])?
            }
        };
        Ok(rows)
    }

    /// Returns aggregate counts and character totals.
    pub fn counts(&self) -> Result<(usize, usize, usize)> {
        let mut stmt = self.conn.prepare(
            "SELECT
                COALESCE(SUM(CASE WHEN kind = 'stream' THEN 1 ELSE 0 END), 0),
                COALESCE(SUM(CASE WHEN kind = 'page' THEN 1 ELSE 0 END), 0),
                COALESCE(SUM(char_count), 0)
             FROM documents",
        )?;
        let (stream_count, page_count, total_chars): (i64, i64, i64) =
            stmt.query_row([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))?;
        Ok((
            stream_count.max(0) as usize,
            page_count.max(0) as usize,
            total_chars.max(0) as usize,
        ))
    }
}

fn row_to_document(row: &rusqlite::Row<'_>) -> rusqlite::Result<DocumentRecord> {
    let kind_str: String = row.get(2)?;
    let tags_json: String = row.get(9)?;
    let tags: Vec<String> = serde_json::from_str(&tags_json).unwrap_or_default();
    let images_json: String = row.get(15)?;
    let images: Vec<String> = serde_json::from_str(&images_json).unwrap_or_default();
    let preview_markdown: String = row.get(16)?;
    Ok(DocumentRecord {
        id: row.get(0)?,
        rel_path: row.get(1)?,
        kind: DocumentKind::from_db(&kind_str),
        parent_id: row.get(3)?,
        sort_order: row.get(4)?,
        title: row.get(5)?,
        excerpt: row.get(6)?,
        preview_markdown,
        is_truncated: row.get::<_, i64>(7)? != 0,
        char_count: row.get::<_, i64>(8)?.max(0) as usize,
        tags,
        agent_processed: row.get::<_, i64>(10)? != 0,
        meta_json: row.get(11)?,
        content_hash: row.get(12)?,
        created_ms: row.get(13)?,
        updated_ms: row.get(14)?,
        images,
    })
}

fn extract_inline_hashtags(text: &str) -> Vec<String> {
    let mut tags = Vec::new();
    let chars: Vec<char> = text.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        if chars[i] == '#' && (i == 0 || chars[i - 1].is_whitespace()) {
            let start = i + 1;
            let mut end = start;
            while end < chars.len()
                && (chars[end].is_alphanumeric()
                    || chars[end] == '_'
                    || chars[end] == '-'
                    || chars[end] == '/')
            {
                end += 1;
            }
            if end > start {
                let candidate: String = chars[start..end].iter().collect();
                // Skip pure-hex color codes like #fff / #37352f and numeric-only refs like #123
                let all_digits = candidate.chars().all(|c| c.is_ascii_digit());
                let is_hex_color = (candidate.len() == 3 || candidate.len() == 6)
                    && candidate.chars().all(|c| c.is_ascii_hexdigit());
                if !all_digits && !is_hex_color {
                    tags.push(candidate);
                }
                i = end;
                continue;
            }
        }
        i += 1;
    }
    tags
}

fn parse_favorite_meta(meta_json: &str) -> (bool, Option<i64>) {
    let Ok(serde_json::Value::Object(map)) = serde_json::from_str::<serde_json::Value>(meta_json)
    else {
        return (false, None);
    };
    let is_favorite = map
        .get("favorite")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let favorite_order = map.get("favorite_order").and_then(|v| v.as_i64());
    (is_favorite, favorite_order)
}

fn build_tree_recursive(
    parent_id: &Option<String>,
    by_parent: &HashMap<Option<String>, Vec<DocumentRecord>>,
) -> Vec<PageTreeNode> {
    let Some(children_docs) = by_parent.get(parent_id) else {
        return Vec::new();
    };

    children_docs
        .iter()
        .map(|doc| {
            let children = build_tree_recursive(&Some(doc.id.clone()), by_parent);
            let sub_chars: usize = children.iter().map(|c| c.total_char_count).sum();
            let (is_favorite, favorite_order) = parse_favorite_meta(&doc.meta_json);
            PageTreeNode {
                id: doc.id.clone(),
                rel_path: doc.rel_path.clone(),
                title: doc.title.clone(),
                excerpt: doc.excerpt.clone(),
                preview_markdown: doc.preview_markdown.clone(),
                sort_order: doc.sort_order,
                char_count: doc.char_count,
                total_char_count: doc.char_count + sub_chars,
                images: doc.images.clone(),
                is_favorite,
                favorite_order,
                children,
            }
        })
        .collect()
}

fn find_children_in_tree(nodes: &[PageTreeNode], target_id: &str) -> Option<Vec<PageTreeNode>> {
    for node in nodes {
        if node.id == target_id {
            return Some(node.children.clone());
        }
        if let Some(found) = find_children_in_tree(&node.children, target_id) {
            return Some(found);
        }
    }
    None
}

fn parse_month_bounds_ms(ym: &str) -> Option<(i64, i64)> {
    let (y_str, m_str) = ym.split_once('-')?;
    let year: i32 = y_str.parse().ok()?;
    let month: u32 = m_str.parse().ok()?;
    if !(1..=12).contains(&month) {
        return None;
    }
    let start = Utc.with_ymd_and_hms(year, month, 1, 0, 0, 0).single()?;
    let (next_year, next_month) = if month == 12 {
        (year + 1, 1)
    } else {
        (year, month + 1)
    };
    let end = Utc
        .with_ymd_and_hms(next_year, next_month, 1, 0, 0, 0)
        .single()?;
    Some((start.timestamp_millis(), end.timestamp_millis()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_favorite_meta_handles_valid_and_invalid_json() {
        assert_eq!(parse_favorite_meta("not valid json"), (false, None));
        assert_eq!(parse_favorite_meta("[]"), (false, None));
        assert_eq!(parse_favorite_meta("{}"), (false, None));
        assert_eq!(
            parse_favorite_meta(r#"{"favorite": "yes", "favorite_order": "0"}"#),
            (false, None)
        );
        assert_eq!(parse_favorite_meta(r#"{"favorite": true}"#), (true, None));
        assert_eq!(
            parse_favorite_meta(r#"{"favorite": true, "favorite_order": 3}"#),
            (true, Some(3))
        );
        assert_eq!(
            parse_favorite_meta(r#"{"favorite": false, "favorite_order": 1}"#),
            (false, Some(1))
        );
    }
}
