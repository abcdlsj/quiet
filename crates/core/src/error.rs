use std::path::PathBuf;
use thiserror::Error;

pub type Result<T> = std::result::Result<T, QuietError>;

#[derive(Debug, Error)]
pub enum QuietError {
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),

    #[error("SQLite error: {0}")]
    Sqlite(#[from] rusqlite::Error),

    #[error("YAML error: {0}")]
    Yaml(#[from] serde_yaml_ng::Error),

    #[error("JSON error: {0}")]
    Json(#[from] serde_json::Error),

    #[error("file watcher error: {0}")]
    Watcher(#[from] notify::Error),

    #[error("document not found: {0}")]
    NotFound(String),

    #[error("invalid path outside workspace: {0}")]
    InvalidPath(PathBuf),

    #[error("invalid input: {0}")]
    InvalidInput(String),

    #[error("internal FTS5 tokenizer initialization failed: {0}")]
    FtsInit(String),

    #[error("sync error: {0}")]
    Sync(String),
}
