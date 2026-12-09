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

/// Strips Windows extended-length verbatim path prefixes (`\\?\C:\...` -> `C:\...`,
/// `\\?\UNC\server\share` -> `\\server\share`) that `std::fs::canonicalize` produces
/// on Windows, keeping standard paths readable in the UI and compatible with shell
/// commands (`explorer.exe`, `cmd /C start`). Leaves POSIX and non-verbatim paths
/// untouched.
pub fn strip_windows_verbatim_prefix(path: &Path) -> PathBuf {
    let Some(s) = path.to_str() else {
        return path.to_path_buf();
    };
    if let Some(unc) = s.strip_prefix(r"\\?\UNC\") {
        return PathBuf::from(format!(r"\\{unc}"));
    }
    if let Some(rest) = s.strip_prefix(r"\\?\") {
        let bytes = rest.as_bytes();
        if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
            return PathBuf::from(rest);
        }
    }
    path.to_path_buf()
}

/// `std::fs::canonicalize` with Windows verbatim (`\\?\`) prefixes stripped.
pub fn canonicalize_clean(path: &Path) -> std::io::Result<PathBuf> {
    fs::canonicalize(path).map(|p| strip_windows_verbatim_prefix(&p))
}

/// Normalizes a path under `workspace_root` into a canonical forward-slash relative path.
pub fn normalize_rel_path(workspace_root: &Path, abs_path: &Path) -> Result<String> {
    let clean_root = strip_windows_verbatim_prefix(workspace_root);
    let clean_abs = strip_windows_verbatim_prefix(abs_path);
    let rel = clean_abs
        .strip_prefix(&clean_root)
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strip_windows_verbatim_prefix_handles_drive_unc_and_posix() {
        assert_eq!(
            strip_windows_verbatim_prefix(Path::new(r"\\?\C:\Users\Alice\Quiet")),
            PathBuf::from(r"C:\Users\Alice\Quiet")
        );
        assert_eq!(
            strip_windows_verbatim_prefix(Path::new(r"\\?\d:\notes\inbox.md")),
            PathBuf::from(r"d:\notes\inbox.md")
        );
        assert_eq!(
            strip_windows_verbatim_prefix(Path::new(r"\\?\UNC\nas\share\Quiet")),
            PathBuf::from(r"\\nas\share\Quiet")
        );
        // Volume GUID paths cannot be represented without `\\?\`.
        assert_eq!(
            strip_windows_verbatim_prefix(Path::new(r"\\?\Volume{1234}\Quiet")),
            PathBuf::from(r"\\?\Volume{1234}\Quiet")
        );
        assert_eq!(
            strip_windows_verbatim_prefix(Path::new("/Users/alice/Documents/Quiet")),
            PathBuf::from("/Users/alice/Documents/Quiet")
        );
    }

    #[test]
    fn normalize_rel_path_matches_even_with_mismatched_verbatim_prefix() {
        let root = Path::new(r"C:\Users\Alice\Quiet");
        let abs_verbatim = Path::new(r"\\?\C:\Users\Alice\Quiet").join("pages/notes.md");
        assert_eq!(
            normalize_rel_path(root, &abs_verbatim).unwrap(),
            "pages/notes.md"
        );
    }
}
