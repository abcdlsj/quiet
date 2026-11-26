use std::collections::HashMap;
use std::fs::{self, File};
use std::io::Write;
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use ulid::Ulid;

use crate::error::{QuietError, Result};

const SUPPRESSION_TTL: Duration = Duration::from_secs(10);

/// Computes lowercase hex BLAKE3 digest of arbitrary bytes.
pub fn blake3_hex(bytes: &[u8]) -> String {
    blake3::hash(bytes).to_hex().to_string()
}

/// Normalizes a path under `workspace_root` into a canonical forward-slash relative path.
pub fn normalize_rel_path(workspace_root: &Path, abs_path: &Path) -> Result<String> {
    let rel = abs_path
        .strip_prefix(workspace_root)
        .map_err(|_| QuietError::InvalidPath(abs_path.to_path_buf()))?;

    let mut parts = Vec::new();
    for comp in rel.components() {
        match comp {
            Component::Normal(os) => parts.push(os.to_string_lossy().into_owned()),
            Component::CurDir => {}
            _ => return Err(QuietError::InvalidPath(abs_path.to_path_buf())),
        }
    }

    if parts.is_empty() {
        return Err(QuietError::InvalidPath(abs_path.to_path_buf()));
    }

    Ok(parts.join("/"))
}

/// Resolves and validates a relative path inside `workspace_root`, rejecting traversal.
pub fn resolve_safe_path(workspace_root: &Path, rel_path: &str) -> Result<PathBuf> {
    let candidate = Path::new(rel_path);
    if candidate.is_absolute() {
        return Err(QuietError::InvalidPath(candidate.to_path_buf()));
    }

    let mut resolved = workspace_root.to_path_buf();
    for comp in candidate.components() {
        match comp {
            Component::Normal(part) => resolved.push(part),
            Component::CurDir => {}
            _ => return Err(QuietError::InvalidPath(candidate.to_path_buf())),
        }
    }

    Ok(resolved)
}

/// In-memory whitelist that suppresses file-watcher feedback loops caused by
/// Quiet's own writes (DESIGN.md §2.3).
#[derive(Debug, Default)]
pub struct SelfWriteGuard {
    entries: Mutex<HashMap<String, (String, Instant)>>,
}

impl SelfWriteGuard {
    pub fn new() -> Self {
        Self::default()
    }

    /// Registers an expected `(rel_path, blake3_hash)` BEFORE writing to disk so
    /// FSEvents callbacks arriving concurrently can be matched immediately.
    pub fn record(&self, rel_path: &str, content_hash: &str) {
        let mut guard = self.entries.lock().expect("self-write mutex poisoned");
        let now = Instant::now();
        guard.retain(|_, (_, exp)| *exp > now);
        guard.insert(
            rel_path.to_string(),
            (content_hash.to_string(), now + SUPPRESSION_TTL),
        );
    }

    /// Returns `true` if `rel_path` matches a recent self-write with identical content hash.
    pub fn consume_if_matches(&self, rel_path: &str, content_hash: &str) -> bool {
        let mut guard = self.entries.lock().expect("self-write mutex poisoned");
        let now = Instant::now();
        guard.retain(|_, (_, exp)| *exp > now);

        if let Some((expected_hash, _)) = guard.get(rel_path) {
            if expected_hash == content_hash {
                guard.remove(rel_path);
                return true;
            }
        }
        false
    }
}

/// Atomically writes `bytes` to `workspace_root/rel_path` via sibling temp file,
/// `fsync`, and `rename`. Returns the BLAKE3 hex hash of the written bytes.
pub fn atomic_write_bytes(
    workspace_root: &Path,
    rel_path: &str,
    bytes: &[u8],
    self_write_guard: Option<&SelfWriteGuard>,
) -> Result<String> {
    let target = resolve_safe_path(workspace_root, rel_path)?;
    let parent = target
        .parent()
        .ok_or_else(|| QuietError::InvalidPath(target.clone()))?;
    fs::create_dir_all(parent)?;

    let hash = blake3_hex(bytes);
    if let Some(guard) = self_write_guard {
        guard.record(rel_path, &hash);
    }

    let tmp_name = format!(".quiet-{}.tmp", Ulid::new());
    let tmp_path = parent.join(tmp_name);

    {
        let mut file = File::create(&tmp_path)?;
        file.write_all(bytes)?;
        file.sync_all()?;
    }

    if let Err(err) = fs::rename(&tmp_path, &target) {
        let _ = fs::remove_file(&tmp_path);
        return Err(err.into());
    }

    Ok(hash)
}
