use std::collections::BTreeSet;
use std::fs;
use std::path::PathBuf;
use std::sync::mpsc::{self, RecvTimeoutError, Sender};
use std::sync::Arc;
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use notify::{Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};

use crate::error::Result;
use crate::fs_atomic::{blake3_hex, normalize_rel_path};
use crate::model::WorkspaceChangeEvent;
use crate::workspace::{classify_rel_path, Workspace};

const DEBOUNCE_WINDOW: Duration = Duration::from_millis(80);

enum WatcherMsg {
    Paths(Vec<PathBuf>),
    Shutdown,
}

/// Background filesystem watcher with self-write loop suppression (`DESIGN.md` §2.3).
///
/// Runs entirely off the UI thread, debounces bursts from FSEvents, ignores Quiet's
/// own writes via BLAKE3 hash matching against `SelfWriteGuard`, incrementally updates
/// SQLite, and notifies callers with external changes only.
pub struct WorkspaceWatcher {
    _watcher: RecommendedWatcher,
    tx: Sender<WatcherMsg>,
    worker: Option<JoinHandle<()>>,
}

impl WorkspaceWatcher {
    pub fn start<F>(workspace: Arc<Workspace>, on_change: F) -> Result<Self>
    where
        F: Fn(WorkspaceChangeEvent) + Send + 'static,
    {
        let (tx, rx) = mpsc::channel::<WatcherMsg>();
        let event_tx = tx.clone();

        let mut watcher = notify::recommended_watcher(move |res: notify::Result<Event>| {
            let Ok(event) = res else {
                return;
            };
            if matches!(
                event.kind,
                EventKind::Create(_) | EventKind::Modify(_) | EventKind::Remove(_)
            ) && !event.paths.is_empty()
            {
                let _ = event_tx.send(WatcherMsg::Paths(event.paths));
            }
        })?;

        let root = workspace.root().to_path_buf();
        watcher.watch(&root.join("stream"), RecursiveMode::Recursive)?;
        watcher.watch(&root.join("pages"), RecursiveMode::Recursive)?;

        let worker = thread::Builder::new()
            .name("quiet-fs-watcher".to_string())
            .spawn(move || {
                let mut pending: BTreeSet<PathBuf> = BTreeSet::new();
                let mut deadline: Option<Instant> = None;

                loop {
                    let wait = match deadline {
                        Some(dl) => dl.saturating_duration_since(Instant::now()),
                        None => Duration::from_secs(3600),
                    };

                    match rx.recv_timeout(wait) {
                        Ok(WatcherMsg::Paths(paths)) => {
                            for p in paths {
                                pending.insert(p);
                            }
                            if deadline.is_none() {
                                deadline = Some(Instant::now() + DEBOUNCE_WINDOW);
                            }
                        }
                        Ok(WatcherMsg::Shutdown) => break,
                        Err(RecvTimeoutError::Timeout) => {
                            if !pending.is_empty() {
                                if let Some(evt) = process_pending_paths(&workspace, &mut pending) {
                                    on_change(evt);
                                }
                            }
                            deadline = None;
                        }
                        Err(RecvTimeoutError::Disconnected) => break,
                    }
                }
            })?;

        Ok(Self {
            _watcher: watcher,
            tx,
            worker: Some(worker),
        })
    }
}

impl Drop for WorkspaceWatcher {
    fn drop(&mut self) {
        let _ = self.tx.send(WatcherMsg::Shutdown);
        if let Some(handle) = self.worker.take() {
            let _ = handle.join();
        }
    }
}

fn process_pending_paths(
    workspace: &Workspace,
    pending: &mut BTreeSet<PathBuf>,
) -> Option<WorkspaceChangeEvent> {
    let root = workspace.root();
    let guard = workspace.self_write_guard();
    let mut changed_paths = Vec::new();
    let mut removed_paths = Vec::new();
    let mut needs_order_reindex = false;

    for abs_path in std::mem::take(pending) {
        let Ok(rel_path) = normalize_rel_path(root, &abs_path) else {
            continue;
        };

        if rel_path.starts_with(".internal/") {
            continue;
        }
        if abs_path
            .file_name()
            .and_then(|n| n.to_str())
            .is_some_and(|n| n.starts_with(".quiet-") && n.ends_with(".tmp"))
        {
            continue;
        }

        if rel_path.ends_with("/_order.json") || rel_path == "pages/_order.json" {
            if abs_path.is_file() {
                if let Ok(bytes) = fs::read(&abs_path) {
                    let hash = blake3_hex(&bytes);
                    if guard.consume_if_matches(&rel_path, &hash) {
                        continue;
                    }
                }
            }
            needs_order_reindex = true;
            continue;
        }

        if classify_rel_path(&rel_path).is_none() {
            continue;
        }

        if abs_path.is_file() {
            let Ok(bytes) = fs::read(&abs_path) else {
                continue;
            };
            let hash = blake3_hex(&bytes);
            if guard.consume_if_matches(&rel_path, &hash) {
                continue;
            }
            if workspace.index_rel_path(&rel_path).is_ok() {
                changed_paths.push(rel_path);
            }
        } else if !abs_path.exists() && workspace.remove_rel_path(&rel_path).unwrap_or(false) {
            removed_paths.push(rel_path);
        }
    }

    if needs_order_reindex && workspace.reindex_all().is_ok() {
        changed_paths.push("pages/_order.json".to_string());
    }

    if changed_paths.is_empty() && removed_paths.is_empty() {
        None
    } else {
        Some(WorkspaceChangeEvent {
            changed_paths,
            removed_paths,
        })
    }
}
