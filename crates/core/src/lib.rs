//! `quiet-core`: local-first storage, frontmatter parsing, SQLite WAL + FTS5
//! Chinese/Pinyin indexing, and self-write-suppressed filesystem watching.
//!
//! This crate is UI-agnostic and shared across the `quiet` CLI, the Tauri desktop
//! host, and future FFI bindings.

pub mod account;
pub mod activity;
pub mod check;
pub mod error;
pub mod external;
pub mod frontmatter;
pub mod fs_atomic;
pub mod fts_simple;
pub mod history;
pub mod inbox;
pub mod index;
pub mod model;
pub mod order;
pub mod starter;
pub mod sync;
pub mod versions;
pub mod watcher;
pub mod workspace;

pub use activity::{ActivityDay, ActivityHeatmap, ActivityScope};
pub use check::{
    BrokenAssetIssue, BrokenLinkIssue, FrontmatterIssue, OrphanDirIssue, WorkspaceCheckReport,
};
pub use error::{QuietError, Result};
pub use external::{
    ExternalDocument, ExternalFileWatcher, OpenTarget, PathCompletion, PathCompletionResponse,
};
pub use history::{RecentViewEntry, RecentViewKind, RecordRecentViewInput, MAX_RECENT_VIEWS};
pub use inbox::{FollowedExternalFile, INBOX_DIR_REL_PATH, INBOX_PAGE_REL_PATH};
pub use model::{
    AddStreamOptions, AppendDocumentOptions, AssetUploadResult, CreatePageOptions,
    DeleteDocumentResult, DocumentDetail, DocumentKind, DocumentRecord, ExtractedReminder,
    MonthBucket, PageTreeNode, ReminderItem, ReviewMode, SearchResult, StreamListOptions,
    StreamListResult, UnprocessedItem, UpdateDocumentOptions, ViewQuerySpec, WorkspaceChangeEvent,
    WorkspaceStats, WorkspaceSummary,
};
pub use starter::{StarterSeedFile, StarterSeedManifest, StarterSeedResult};
pub use sync::{
    MediaSyncPolicy, S3SyncConfig, SyncConflict, SyncOptions, SyncPairingPayload, SyncProgress,
    SyncReport, SyncStatus,
};
pub use versions::{
    DocumentVersion, DocumentVersionDetail, MAJOR_CHANGE_CHARS, MAX_VERSIONS_PER_DOC,
    MIN_SNAPSHOT_INTERVAL_MS,
};
pub use watcher::WorkspaceWatcher;
pub use workspace::{
    list_known_workspaces, resolve_workspace_dir, resolve_workspace_state_dir, Workspace,
};
