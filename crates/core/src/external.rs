//! Opening arbitrary Markdown files by path.
//!
//! Files inside the workspace resolve to their indexed document; anything else is
//! an "external file": read and saved in place (never copied, never indexed). The
//! helpers here are the trust boundary for user-supplied paths (CLI argv, Apple
//! "open file" events, Cmd+K input), so every entry point canonicalizes and only
//! accepts regular files with a Markdown extension.

use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, UNIX_EPOCH};

use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use ulid::Ulid;

use crate::error::{QuietError, Result};
use crate::frontmatter::{parse_document, split_frontmatter};
use crate::fs_atomic::{blake3_hex, canonicalize_clean, normalize_rel_path};
use crate::model::DocumentRecord;
use crate::workspace::{classify_rel_path, Workspace};

/// Extensions accepted for opening (compared case-insensitively).
pub const MARKDOWN_EXTENSIONS: &[&str] = &["md", "markdown"];

/// Upper bound on directory entries scanned per completion request.
const COMPLETION_SCAN_LIMIT: usize = 5_000;
const WATCH_DEBOUNCE: Duration = Duration::from_millis(80);

pub fn has_markdown_extension(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|ext| {
            MARKDOWN_EXTENSIONS
                .iter()
                .any(|m| ext.eq_ignore_ascii_case(m))
        })
}

fn home_dir() -> Option<PathBuf> {
    std::env::var_os("HOME")
        .filter(|h| !h.is_empty())
        .map(PathBuf::from)
        .or_else(dirs::home_dir)
}

/// Expands a leading `~` / `~/` and joins relative paths onto `base`.
/// Does not touch the filesystem.
pub fn expand_user_path(input: &str, base: &Path) -> PathBuf {
    let trimmed = input.trim();
    if trimmed == "~" {
        if let Some(home) = home_dir() {
            return home;
        }
    }
    if let Some(rest) = trimmed
        .strip_prefix("~/")
        .or_else(|| trimmed.strip_prefix("~\\"))
    {
        if let Some(home) = home_dir() {
            return home.join(rest);
        }
    }
    let candidate = PathBuf::from(trimmed);
    if candidate.is_absolute() {
        candidate
    } else {
        base.join(candidate)
    }
}

/// Validates a user-supplied path and returns its canonical form.
///
/// Accepts only existing regular files (symlinks are followed) whose canonical
/// target has a `.md` / `.markdown` extension.
pub fn validate_markdown_file(input: &str, base: &Path) -> Result<PathBuf> {
    if input.trim().is_empty() {
        return Err(QuietError::InvalidInput("no file path given".to_string()));
    }
    let expanded = expand_user_path(input, base);
    let canonical = canonicalize_clean(&expanded)
        .map_err(|_| QuietError::InvalidInput(format!("file not found: {}", expanded.display())))?;
    let meta = fs::metadata(&canonical)?;
    if !meta.is_file() {
        return Err(QuietError::InvalidInput(format!(
            "not a regular file: {}",
            canonical.display()
        )));
    }
    if !has_markdown_extension(&canonical) {
        return Err(QuietError::InvalidInput(format!(
            "not a Markdown file (expected .md or .markdown): {}",
            canonical.display()
        )));
    }
    Ok(canonical)
}

/// Where a validated path should open.
#[derive(Debug, Clone, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum OpenTarget {
    /// An indexed stream entry or page of the current workspace.
    Workspace {
        path: String,
        record: Box<DocumentRecord>,
    },
    /// Any other Markdown file, edited in place.
    External { path: String },
}

impl Workspace {
    /// Maps a canonical Markdown path to an indexed document when it lives under
    /// `thread/` or `pages/` of this workspace; otherwise it is external.
    pub fn resolve_open_target(&self, canonical: &Path) -> Result<OpenTarget> {
        let path = canonical.to_string_lossy().into_owned();
        if let Ok(rel_path) = normalize_rel_path(self.root(), canonical) {
            if classify_rel_path(&rel_path).is_some() {
                let record = match self.record_by_rel_path(&rel_path)? {
                    Some(rec) => Some(rec),
                    // Not indexed yet (e.g. created moments ago): index on demand.
                    None => self.index_rel_path(&rel_path)?,
                };
                if let Some(record) = record {
                    return Ok(OpenTarget::Workspace {
                        path,
                        record: Box::new(record),
                    });
                }
            }
        }
        Ok(OpenTarget::External { path })
    }
}

/// An out-of-workspace Markdown file loaded for in-place editing.
#[derive(Debug, Clone, Serialize)]
pub struct ExternalDocument {
    pub path: String,
    pub file_name: String,
    pub title: String,
    /// Markdown body without frontmatter (frontmatter is preserved on save).
    pub body_markdown: String,
    pub content_hash: String,
    pub modified_ms: i64,
    pub char_count: usize,
}

fn build_external_document(path: &Path, raw: &str) -> ExternalDocument {
    let parsed = parse_document(raw);
    let file_name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let stem = path
        .file_stem()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| file_name.clone());
    let title = parsed
        .frontmatter
        .title
        .clone()
        .filter(|t| !t.trim().is_empty())
        .unwrap_or(stem);
    let modified_ms = fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or_default();
    ExternalDocument {
        path: path.to_string_lossy().into_owned(),
        file_name,
        title,
        body_markdown: split_frontmatter(raw).1.to_string(),
        content_hash: blake3_hex(raw.as_bytes()),
        modified_ms,
        char_count: parsed.char_count,
    }
}

/// Reads an external Markdown file. `path` must come from [`validate_markdown_file`].
pub fn read_external_document(path: &Path) -> Result<ExternalDocument> {
    let raw = fs::read_to_string(path)?;
    Ok(build_external_document(path, &raw))
}

/// Replaces the body of an external Markdown file in place, keeping everything
/// before the body (BOM, frontmatter, separating blank lines) byte-for-byte.
/// Writes via a sibling temp file + rename and keeps the file's permissions.
/// When `watcher` is given, the new content hash is registered before the rename
/// so the resulting filesystem event is not reported as an external change.
pub fn save_external_document(
    path: &Path,
    body_markdown: &str,
    watcher: Option<&ExternalFileWatcher>,
) -> Result<ExternalDocument> {
    let current = fs::read_to_string(path)?;
    let body_len = split_frontmatter(&current).1.len();
    let prefix = &current[..current.len() - body_len];

    let mut next = String::with_capacity(prefix.len() + body_markdown.len() + 1);
    next.push_str(prefix);
    next.push_str(body_markdown);
    if !body_markdown.is_empty() && !body_markdown.ends_with('\n') {
        next.push('\n');
    }

    let parent = path
        .parent()
        .ok_or_else(|| QuietError::InvalidPath(path.to_path_buf()))?;
    let permissions = fs::metadata(path)?.permissions();
    let tmp_path = parent.join(format!(".quiet-{}.tmp", Ulid::new()));
    if let Some(w) = watcher.filter(|w| w.path() == path) {
        w.note_content_hash(&blake3_hex(next.as_bytes()));
    }
    let write_result = (|| -> std::io::Result<()> {
        {
            let mut file = File::create(&tmp_path)?;
            file.write_all(next.as_bytes())?;
            file.sync_all()?;
        }
        fs::set_permissions(&tmp_path, permissions)?;
        fs::rename(&tmp_path, path)
    })();
    if let Err(err) = write_result {
        let _ = fs::remove_file(&tmp_path);
        return Err(err.into());
    }

    Ok(build_external_document(path, &next))
}

/// One Cmd+K path completion candidate.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct PathCompletion {
    /// Replacement for the typed query, in the user's own form (keeps `~/`, `./`).
    pub display: String,
    /// Absolute path.
    pub path: String,
    pub is_dir: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct PathCompletionResponse {
    /// The query expanded to an absolute path (not canonicalized).
    pub resolved: String,
    /// True when `resolved` is an openable Markdown file.
    pub is_markdown_file: bool,
    pub entries: Vec<PathCompletion>,
}

/// Lists directories and Markdown files matching the last path segment of `input`
/// (case-insensitive prefix). Hidden entries are skipped unless the typed segment
/// starts with `.`. Directories sort first.
pub fn complete_markdown_path(input: &str, base: &Path, limit: usize) -> PathCompletionResponse {
    let typed = input.trim_start();
    let resolved = expand_user_path(typed, base);
    let is_markdown_file =
        has_markdown_extension(&resolved) && fs::metadata(&resolved).is_ok_and(|m| m.is_file());

    let (dir_display, prefix) = if typed == "~" {
        ("~/".to_string(), "")
    } else {
        match typed.rfind(['/', '\\']) {
            Some(idx) => (typed[..=idx].to_string(), &typed[idx + 1..]),
            None => (String::new(), typed),
        }
    };
    let dir = if dir_display.is_empty() {
        base.to_path_buf()
    } else {
        expand_user_path(&dir_display, base)
    };
    let prefix_lower = prefix.to_lowercase();
    let show_hidden = prefix.starts_with('.');

    let mut found: Vec<(bool, String)> = Vec::new();
    if let Ok(read_dir) = fs::read_dir(&dir) {
        for entry in read_dir.take(COMPLETION_SCAN_LIMIT).flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.starts_with('.') && !show_hidden {
                continue;
            }
            if name.starts_with(".quiet-") && name.ends_with(".tmp") {
                continue;
            }
            if !name.to_lowercase().starts_with(&prefix_lower) {
                continue;
            }
            // Follow symlinks so linked folders/files behave like their targets.
            let Ok(meta) = fs::metadata(entry.path()) else {
                continue;
            };
            if meta.is_dir() {
                found.push((true, name));
            } else if meta.is_file() && has_markdown_extension(Path::new(&name)) {
                found.push((false, name));
            }
        }
    }
    found.sort_by(|a, b| {
        b.0.cmp(&a.0)
            .then_with(|| a.1.to_lowercase().cmp(&b.1.to_lowercase()))
    });

    let dir_sep = if dir_display.ends_with('\\') {
        "\\"
    } else {
        "/"
    };
    let entries = found
        .into_iter()
        .take(limit)
        .map(|(is_dir, name)| {
            let suffix = if is_dir { dir_sep } else { "" };
            PathCompletion {
                display: format!("{dir_display}{name}{suffix}"),
                path: dir.join(&name).to_string_lossy().into_owned(),
                is_dir,
            }
        })
        .collect();

    PathCompletionResponse {
        resolved: resolved.to_string_lossy().into_owned(),
        is_markdown_file,
        entries,
    }
}

/// Watches a single external file for changes made by other programs.
///
/// Watches the parent directory (non-recursive) so editors that save via
/// rename-over keep being observed. Changes whose content hash equals the last
/// known hash (including Quiet's own saves, see [`Self::note_content_hash`]) are
/// ignored. Dropping the watcher stops it.
pub struct ExternalFileWatcher {
    _watcher: RecommendedWatcher,
    path: PathBuf,
    last_hash: Arc<Mutex<String>>,
}

impl ExternalFileWatcher {
    pub fn start<F>(path: PathBuf, initial_hash: String, on_change: F) -> Result<Self>
    where
        F: Fn(&Path) + Send + 'static,
    {
        let parent = path
            .parent()
            .ok_or_else(|| QuietError::InvalidPath(path.clone()))?
            .to_path_buf();
        let file_name = path
            .file_name()
            .ok_or_else(|| QuietError::InvalidPath(path.clone()))?
            .to_os_string();
        let last_hash = Arc::new(Mutex::new(initial_hash));

        let (tx, rx) = mpsc::channel::<()>();
        let mut watcher =
            notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
                let Ok(event) = res else {
                    return;
                };
                if matches!(event.kind, EventKind::Create(_) | EventKind::Modify(_))
                    && event
                        .paths
                        .iter()
                        .any(|p| p.file_name() == Some(file_name.as_os_str()))
                {
                    let _ = tx.send(());
                }
            })?;
        watcher.watch(&parent, RecursiveMode::NonRecursive)?;

        let worker_path = path.clone();
        let worker_hash = Arc::clone(&last_hash);
        thread::Builder::new()
            .name("quiet-external-watcher".to_string())
            .spawn(move || {
                // Exits once the notify watcher (sole sender owner) is dropped.
                while rx.recv().is_ok() {
                    loop {
                        match rx.recv_timeout(WATCH_DEBOUNCE) {
                            Ok(()) => continue,
                            Err(RecvTimeoutError::Timeout) => break,
                            Err(RecvTimeoutError::Disconnected) => return,
                        }
                    }
                    let Ok(bytes) = fs::read(&worker_path) else {
                        continue;
                    };
                    let hash = blake3_hex(&bytes);
                    let changed = {
                        let mut last = worker_hash.lock().expect("hash lock poisoned");
                        if *last == hash {
                            false
                        } else {
                            *last = hash;
                            true
                        }
                    };
                    if changed {
                        on_change(&worker_path);
                    }
                }
            })?;

        Ok(Self {
            _watcher: watcher,
            path,
            last_hash,
        })
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    /// Records content Quiet itself just wrote so the resulting event is ignored.
    pub fn note_content_hash(&self, hash: &str) {
        *self.last_hash.lock().expect("hash lock poisoned") = hash.to_string();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc::channel;
    use tempfile::tempdir;

    #[test]
    fn validate_accepts_markdown_and_canonicalizes() {
        let dir = tempdir().unwrap();
        fs::create_dir(dir.path().join("sub")).unwrap();
        fs::write(dir.path().join("note.md"), "# hi\n").unwrap();
        fs::write(dir.path().join("Upper.MARKDOWN"), "x").unwrap();

        let got = validate_markdown_file("sub/../note.md", dir.path()).unwrap();
        assert_eq!(got, canonicalize_clean(&dir.path().join("note.md")).unwrap());
        assert!(validate_markdown_file("Upper.MARKDOWN", dir.path()).is_ok());
    }

    #[test]
    fn validate_rejects_missing_dirs_and_other_extensions() {
        let dir = tempdir().unwrap();
        fs::write(dir.path().join("a.txt"), "x").unwrap();
        fs::create_dir(dir.path().join("folder.md")).unwrap();

        let msg = |p: &str| {
            validate_markdown_file(p, dir.path())
                .unwrap_err()
                .to_string()
        };
        assert!(msg("missing.md").contains("file not found"));
        assert!(msg("a.txt").contains("not a Markdown file"));
        assert!(msg("folder.md").contains("not a regular file"));
        assert!(msg("  ").contains("no file path"));
    }

    #[cfg(unix)]
    #[test]
    fn validate_checks_symlink_target_extension() {
        let dir = tempdir().unwrap();
        fs::write(dir.path().join("real.txt"), "x").unwrap();
        std::os::unix::fs::symlink(dir.path().join("real.txt"), dir.path().join("link.md"))
            .unwrap();
        assert!(validate_markdown_file("link.md", dir.path()).is_err());
    }

    #[test]
    fn expand_handles_tilde_and_relative() {
        #[cfg(windows)]
        let (base, abs) = (Path::new(r"C:\base"), r"C:\abs.md");
        #[cfg(not(windows))]
        let (base, abs) = (Path::new("/base"), "/abs.md");
        assert_eq!(expand_user_path("x/y.md", base), base.join("x/y.md"));
        assert_eq!(expand_user_path(abs, base), PathBuf::from(abs));
        let home = home_dir().unwrap();
        assert_eq!(expand_user_path("~/n.md", base), home.join("n.md"));
        assert_eq!(expand_user_path(r"~\n.md", base), home.join("n.md"));
        assert_eq!(expand_user_path("~", base), home);
    }

    #[test]
    fn save_preserves_frontmatter_and_permissions() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("doc.md");
        let original = "---\ntitle: Keep Me\ncustom: [1, 2]\n---\n\n# Old\n\nbody\n";
        fs::write(&path, original).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&path, fs::Permissions::from_mode(0o640)).unwrap();
        }

        let doc = read_external_document(&path).unwrap();
        assert_eq!(doc.title, "Keep Me");
        assert_eq!(doc.body_markdown, "# Old\n\nbody\n");

        let saved = save_external_document(&path, "# New", None).unwrap();
        let on_disk = fs::read_to_string(&path).unwrap();
        assert_eq!(
            on_disk,
            "---\ntitle: Keep Me\ncustom: [1, 2]\n---\n\n# New\n"
        );
        assert_eq!(saved.content_hash, blake3_hex(on_disk.as_bytes()));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(&path).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o640);
        }
        let leftovers: Vec<_> = fs::read_dir(dir.path()).unwrap().flatten().collect();
        assert_eq!(leftovers.len(), 1, "temp file must not be left behind");
    }

    #[test]
    fn save_without_frontmatter_does_not_add_one() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("plain.md");
        fs::write(&path, "hello\n").unwrap();
        let doc = read_external_document(&path).unwrap();
        assert_eq!(doc.title, "plain");
        save_external_document(&path, "changed\n", None).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "changed\n");
    }

    #[test]
    fn completion_lists_dirs_then_markdown_with_prefix() {
        let dir = tempdir().unwrap();
        let root = dir.path();
        fs::create_dir(root.join("Notes")).unwrap();
        fs::create_dir(root.join("notebook")).unwrap();
        fs::create_dir(root.join(".hidden")).unwrap();
        fs::write(root.join("note.md"), "").unwrap();
        fs::write(root.join("Note2.markdown"), "").unwrap();
        fs::write(root.join("note.txt"), "").unwrap();
        fs::write(root.join("other.md"), "").unwrap();

        let res = complete_markdown_path("./no", root, 10);
        let shown: Vec<_> = res.entries.iter().map(|e| e.display.as_str()).collect();
        assert_eq!(
            shown,
            vec!["./notebook/", "./Notes/", "./note.md", "./Note2.markdown"]
        );
        assert!(!res.is_markdown_file);
        assert_eq!(
            res.entries[2].path,
            root.join("./note.md").to_string_lossy()
        );

        let exact = complete_markdown_path("note.md", root, 10);
        assert!(exact.is_markdown_file);

        let capped = complete_markdown_path("./", root, 2);
        assert_eq!(capped.entries.len(), 2);
        assert!(capped
            .entries
            .iter()
            .all(|e| !e.display.contains(".hidden")));

        let hidden = complete_markdown_path("./.h", root, 10);
        assert_eq!(hidden.entries[0].display, "./.hidden/");
    }

    #[test]
    fn workspace_files_resolve_to_records_and_others_are_external() {
        let dir = tempdir().unwrap();
        let ws = Workspace::open(dir.path().join("ws")).unwrap();
        let page = ws.create_page("Hello", None).unwrap();
        let page_abs = ws.root().join(&page.rel_path);

        match ws.resolve_open_target(&page_abs).unwrap() {
            OpenTarget::Workspace { record, .. } => assert_eq!(record.id, page.id),
            other => panic!("expected workspace target, got {other:?}"),
        }

        // Created behind the index's back: indexed on demand.
        fs::write(ws.root().join("pages/Fresh.md"), "# Fresh\n").unwrap();
        assert!(matches!(
            ws.resolve_open_target(&ws.root().join("pages/Fresh.md"))
                .unwrap(),
            OpenTarget::Workspace { .. }
        ));

        // Inside the workspace root but not a stream/page document.
        fs::write(ws.root().join("README.md"), "x").unwrap();
        assert!(matches!(
            ws.resolve_open_target(&ws.root().join("README.md"))
                .unwrap(),
            OpenTarget::External { .. }
        ));

        let outside = dir.path().join("outside.md");
        fs::write(&outside, "x").unwrap();
        assert!(matches!(
            ws.resolve_open_target(&outside).unwrap(),
            OpenTarget::External { .. }
        ));
    }

    #[test]
    fn watcher_reports_external_edits_but_not_own_writes() {
        let dir = tempdir().unwrap();
        let path = canonicalize_clean(dir.path()).unwrap().join("w.md");
        fs::write(&path, "one\n").unwrap();
        let initial = read_external_document(&path).unwrap().content_hash;

        let (tx, rx) = channel();
        let watcher = ExternalFileWatcher::start(path.clone(), initial, move |p| {
            let _ = tx.send(p.to_path_buf());
        })
        .unwrap();
        // Give FSEvents a moment to arm.
        thread::sleep(Duration::from_millis(300));

        save_external_document(&path, "mine\n", Some(&watcher)).unwrap();
        assert!(rx.recv_timeout(Duration::from_millis(600)).is_err());

        fs::write(&path, "theirs\n").unwrap();
        let got = rx.recv_timeout(Duration::from_secs(5)).unwrap();
        assert_eq!(got, path);
    }
}
