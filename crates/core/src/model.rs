use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Document classification according to DESIGN.md §1.1 & §3.1.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DocumentKind {
    Stream,
    Page,
}

impl DocumentKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Stream => "stream",
            Self::Page => "page",
        }
    }

    pub fn from_db(value: &str) -> Self {
        match value {
            "page" => Self::Page,
            _ => Self::Stream,
        }
    }
}

/// Lightweight document metadata stored in SQLite for zero-disk-I/O list scrolling.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DocumentRecord {
    pub id: String,
    pub rel_path: String,
    pub kind: DocumentKind,
    pub parent_id: Option<String>,
    pub sort_order: i64,
    pub title: String,
    pub excerpt: String,
    /// Bounded Markdown snippet preserving rich block/inline structure for list & card previews.
    #[serde(default)]
    pub preview_markdown: String,
    pub is_truncated: bool,
    pub char_count: usize,
    pub tags: Vec<String>,
    pub agent_processed: bool,
    pub meta_json: String,
    pub content_hash: String,
    pub created_ms: i64,
    pub updated_ms: i64,
    /// Preview image URLs (canonical `assets/...` or `http(s)://`) in document order.
    #[serde(default)]
    pub images: Vec<String>,
}

/// Full document payload loaded on demand when expanding a stream entry or opening a page.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DocumentDetail {
    pub record: DocumentRecord,
    pub body_markdown: String,
    pub raw_markdown: String,
    pub children: Vec<PageTreeNode>,
    pub backlinks: Vec<BacklinkItem>,
}

/// Incoming link summary from `page_links`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BacklinkItem {
    pub source_id: String,
    pub source_title: String,
    pub source_rel_path: String,
    pub source_created_ms: i64,
    pub source_excerpt: String,
    pub context_line: String,
}

/// Reminder token `@(YYYY-MM-DD [HH:mm] !)` extracted from a Markdown document.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ExtractedReminder {
    pub line_no: usize,
    pub raw_token: String,
    pub fire_at_ms: i64,
    pub snippet: String,
    pub is_done: bool,
    pub is_todo: bool,
}

/// Indexed reminder joined with its owning document metadata.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ReminderItem {
    pub doc_id: String,
    pub doc_title: String,
    pub doc_rel_path: String,
    pub doc_kind: DocumentKind,
    pub line_no: usize,
    pub fire_at_ms: i64,
    pub snippet: String,
    pub is_done: bool,
    pub is_todo: bool,
}

impl ReminderItem {
    /// Deterministic key for fired-notification deduplication.
    pub fn dedup_key(&self) -> String {
        format!("{}:{}:{}", self.doc_id, self.line_no, self.fire_at_ms)
    }
}

/// Query parameters for paginated stream timeline retrieval.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct StreamListOptions {
    pub limit: Option<usize>,
    pub offset: Option<usize>,
    pub month: Option<String>,
    pub tag: Option<String>,
}

/// Paginated stream response.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StreamListResult {
    pub items: Vec<DocumentRecord>,
    pub total: usize,
    pub has_more: bool,
}

/// Year-month bucket for the timeline scrubber ruler (`2026 · 11`).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MonthBucket {
    /// Format: `YYYY-MM`
    pub month: String,
    pub count: usize,
    /// Offset of the first item of this month in the `created_ms DESC` stream.
    pub first_offset: usize,
}

/// Review filter modes for the stream canvas.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ReviewMode {
    RandomWalk,
    OnThisDay,
}

/// Hierarchical node for the sidebar page tree and `quiet tree --json`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PageTreeNode {
    pub id: String,
    pub rel_path: String,
    pub title: String,
    pub excerpt: String,
    #[serde(default)]
    pub preview_markdown: String,
    pub sort_order: i64,
    pub char_count: usize,
    pub total_char_count: usize,
    #[serde(default)]
    pub images: Vec<String>,
    #[serde(default)]
    pub is_favorite: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub favorite_order: Option<i64>,
    pub children: Vec<PageTreeNode>,
}

/// Full-text & Pinyin search result returned by FTS5.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SearchResult {
    pub id: String,
    pub rel_path: String,
    pub kind: DocumentKind,
    pub title: String,
    pub snippet: String,
    pub tags: Vec<String>,
    pub created_ms: i64,
    pub updated_ms: i64,
    pub score: f64,
}

/// Stream entry returned by `quiet list-unprocessed` for external AI agents.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UnprocessedItem {
    pub id: String,
    pub rel_path: String,
    pub created_at: String,
    pub updated_at: String,
    pub tags: Vec<String>,
    pub char_count: usize,
    pub body: String,
}

/// Workspace summary counters.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WorkspaceStats {
    pub workspace_path: String,
    pub stream_count: usize,
    pub page_count: usize,
    pub total_chars: usize,
    pub index_bytes: u64,
}

/// Discovered local Quiet workspace summary (read-only).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WorkspaceSummary {
    pub path: String,
    pub state_dir: String,
    pub exists: bool,
    pub is_active: bool,
    pub is_default: bool,
    pub indexed: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stream_count: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub page_count: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_opened_ms: Option<i64>,
}

/// Parsed YAML frontmatter preserving unknown user/agent fields.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Frontmatter {
    pub id: Option<String>,
    pub title: Option<String>,
    pub created_at: Option<String>,
    pub updated_at: Option<String>,
    pub tags: Vec<String>,
    pub agent_processed: bool,
    pub extra: serde_json::Map<String, Value>,
}

/// Notification emitted when external filesystem changes are indexed.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WorkspaceChangeEvent {
    pub changed_paths: Vec<String>,
    pub removed_paths: Vec<String>,
}

/// Result of storing a deduplicated binary asset under `assets/<shard>/<hash>.<ext>`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AssetUploadResult {
    pub hash: String,
    pub rel_path: String,
    pub byte_size: u64,
    pub deduplicated: bool,
}

/// Result of deleting a document (and any nested child pages when deleting a container page).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DeleteDocumentResult {
    pub deleted_ids: Vec<String>,
    pub deleted_count: usize,
}

/// Safe parameterized query specification for `mode: query` declarative view blocks (`DESIGN.md` §3.2).
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct ViewQuerySpec {
    pub kind: Option<String>,
    pub tag: Option<String>,
    pub parent_id: Option<String>,
    pub agent_processed: Option<bool>,
    pub order_by: Option<String>,
    pub limit: Option<usize>,
}

/// Options for creating a stream entry under `thread/YYYY-MM/<ULID>.md`.
#[derive(Debug, Clone, Default)]
pub struct AddStreamOptions {
    pub title: Option<String>,
    pub tags: Vec<String>,
    /// Optional explicit creation timestamp in Unix milliseconds.
    /// Anchors the generated ULID and `thread/YYYY-MM/` bucket to this timestamp.
    pub created_ms: Option<i64>,
    /// Optional explicit last-updated timestamp in Unix milliseconds (defaults to `created_ms`).
    pub updated_ms: Option<i64>,
    pub agent_processed: bool,
    pub extra: serde_json::Map<String, Value>,
}

/// Options for creating a structured page under `pages/`.
#[derive(Debug, Clone, Default)]
pub struct CreatePageOptions {
    pub title: String,
    /// Optional parent page ID or workspace-relative path (e.g. `pages/Novel.md`).
    pub parent: Option<String>,
    /// Optional Markdown body. Defaults to `# <title>\n\n` when omitted.
    pub body: Option<String>,
    pub tags: Vec<String>,
    pub created_ms: Option<i64>,
    pub updated_ms: Option<i64>,
    pub extra: serde_json::Map<String, Value>,
    /// Optional filename stem override instead of sanitizing `title`.
    pub slug: Option<String>,
}

/// Options for atomically updating an existing document's body and/or metadata.
#[derive(Debug, Clone, Default)]
pub struct UpdateDocumentOptions {
    pub body: Option<String>,
    pub title: Option<String>,
    /// Replaces `tags` when `Some`.
    pub tags: Option<Vec<String>>,
    pub created_ms: Option<i64>,
    pub updated_ms: Option<i64>,
    /// Extra frontmatter properties to merge (`null` removes a key).
    pub extra: serde_json::Map<String, Value>,
}

/// Options for atomically appending Markdown content to an existing document.
#[derive(Debug, Clone, Default)]
pub struct AppendDocumentOptions {
    pub content: String,
    /// Separator inserted between existing non-empty body and appended content (defaults to `\n\n`).
    pub separator: Option<String>,
    pub title: Option<String>,
    /// Replaces `tags` when `Some`.
    pub tags: Option<Vec<String>>,
    pub created_ms: Option<i64>,
    pub updated_ms: Option<i64>,
    /// Extra frontmatter properties to merge (`null` removes a key).
    pub extra: serde_json::Map<String, Value>,
}
