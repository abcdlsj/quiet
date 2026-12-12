//! Lock-free Log-Structured Delta CAS sync state machine (`DESIGN.md` §4).
//!
//! Guarantees:
//! - Zero `If-Match` conditional writes (works on Cloudflare R2, AWS S3, MinIO, Aliyun OSS, B2).
//! - Immutable append-only `ops/<hlc>.qop` batches with small-text inlining (1 RTT for Thread notes).
//! - Deterministic 3-way merge (`diffy`) for non-overlapping edits, semantic CRDT merge for
//!   `_order.json`, rename tracking by frontmatter `id`, and non-destructive sibling conflict copies.
//! - Local 30-day trash before removing any local file due to a remote delete.
//! - Eager (Desktop/CLI) or On-Demand + LRU cache (iOS) media asset synchronization.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::fs::{self, File, OpenOptions, TryLockError};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::Mutex;
use std::time::{Instant, SystemTime, UNIX_EPOCH};

use chrono::Utc;
use serde::{Deserialize, Serialize};
use ulid::Ulid;
use walkdir::WalkDir;

use crate::error::{QuietError, Result};
use crate::frontmatter::{parse_document, render_document};
use crate::fs_atomic::{atomic_write_bytes, blake3_hex, normalize_rel_path, resolve_safe_path};
use crate::order::merge_order_json_bytes;
use crate::sync::config::{
    MediaSyncPolicy, S3SyncConfig, SyncConflict, SyncOptions, SyncProgress, SyncReport, SyncStatus,
};
use crate::sync::crypto::{decode_encryption_key, decode_frame, encode_frame};
use crate::sync::hlc::HlcClock;
use crate::sync::transport::SyncTransport;
use crate::workspace::{classify_rel_path, is_hidden_or_temp, resolve_doc_id, Workspace};

const INLINE_TEXT_LIMIT: usize = 64 * 1024; // 64 KiB
const SYNC_CONCURRENCY: usize = 6;
/// Assets larger than this threshold (e.g. large photos / screen recordings / short videos)
/// are fetched on-demand even on Desktop/CLI eager sync so multi-device sync stays fast
/// and disk-light while compact compressed images still open instantaneously.
const DESKTOP_EAGER_ASSET_MAX_BYTES: u64 = 2 * 1024 * 1024; // 2 MiB
const COMPACT_OP_THRESHOLD: usize = 150;
const COMPACT_KEEP_RECENT_OPS: usize = 10;
const TRASH_RETENTION_SECS: u64 = 30 * 24 * 3600;
const STATE_REL_PATH: &str = "sync/state.json";
const LOCK_REL_PATH: &str = "sync/sync.lock";
const MAX_STORED_CONFLICTS: usize = 50;

/// Progress callback invoked from sync worker threads.
pub type SyncProgressFn<'a> = dyn Fn(SyncProgress) + Send + Sync + 'a;

/// Wire payload stored inside `ops/<hlc>.qop`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OpBatch {
    pub version: u8,
    pub hlc: String,
    pub device_id: String,
    pub device_name: String,
    pub entries: Vec<SyncOpEntry>,
}

/// Individual file/asset mutation inside an `OpBatch`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum SyncOpEntry {
    UpsertFile {
        rel_path: String,
        doc_id: Option<String>,
        content_hash: String,
        size: u64,
        hlc: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        inline_bytes: Option<Vec<u8>>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        blob_ref: Option<String>,
    },
    DeleteFile {
        rel_path: String,
        doc_id: Option<String>,
        hlc: String,
    },
    UpsertAsset {
        rel_path: String,
        hash: String,
        ext: String,
        size: u64,
        hlc: String,
    },
}

/// Compacted remote workspace snapshot stored at `snapshots/<hlc>.qsnap`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WorkspaceSnapshot {
    pub version: u8,
    pub hlc: String,
    pub device_id: String,
    pub included_ops: BTreeSet<String>,
    pub files: BTreeMap<String, SnapshotFileEntry>,
    pub assets: BTreeMap<String, RemoteAssetMeta>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SnapshotFileEntry {
    pub doc_id: Option<String>,
    pub content_hash: String,
    pub size: u64,
    pub hlc: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub inline_bytes: Option<Vec<u8>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub blob_ref: Option<String>,
}

/// Local tracked baseline for a synced text file (`thread/*.md`, `pages/*.md`, `_order.json`).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct TrackedFile {
    pub doc_id: Option<String>,
    pub content_hash: String,
    pub size: u64,
    pub hlc: String,
}

/// Metadata for a known remote binary asset (`assets/<shard>/<hash>.<ext>`).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct RemoteAssetMeta {
    pub rel_path: String,
    pub hash: String,
    pub ext: String,
    pub size: u64,
    pub hlc: String,
    #[serde(default)]
    pub last_accessed_ms: i64,
}

/// Device-local sync state persisted in `state_dir/sync/state.json`.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct SyncState {
    pub clock: HlcClock,
    pub applied_ops: BTreeSet<String>,
    pub latest_snapshot: Option<String>,
    pub base_files: BTreeMap<String, TrackedFile>,
    pub remote_assets: BTreeMap<String, RemoteAssetMeta>,
    pub last_sync_ms: Option<i64>,
    pub last_error: Option<String>,
    #[serde(default)]
    pub recent_conflicts: Vec<SyncConflict>,
}

struct LocalScannedFile {
    rel_path: String,
    doc_id: Option<String>,
    bytes: Vec<u8>,
    content_hash: String,
    size: u64,
}

struct LocalScannedAsset {
    rel_path: String,
    hash: String,
    ext: String,
    size: u64,
}

#[derive(Clone)]
enum EffectiveRemoteOp {
    Upsert {
        rel_path: String,
        doc_id: Option<String>,
        content_hash: String,
        size: u64,
        hlc: String,
        device_name: String,
        inline_bytes: Option<Vec<u8>>,
        blob_ref: Option<String>,
    },
    Delete {
        rel_path: String,
        doc_id: Option<String>,
        hlc: String,
    },
}

pub fn load_sync_state(state_dir: &Path) -> Result<SyncState> {
    let abs = state_dir.join(STATE_REL_PATH);
    if !abs.is_file() {
        return Ok(SyncState::default());
    }
    let text = fs::read_to_string(abs)?;
    Ok(serde_json::from_str(&text).unwrap_or_default())
}

pub fn save_sync_state(state_dir: &Path, state: &SyncState) -> Result<()> {
    let bytes = serde_json::to_vec_pretty(state)?;
    atomic_write_bytes(state_dir, STATE_REL_PATH, &bytes, None)?;
    Ok(())
}

/// Builds a lightweight read-only status snapshot without hitting the network.
pub fn build_sync_status(ws: &Workspace, config: Option<&S3SyncConfig>) -> Result<SyncStatus> {
    let state = load_sync_state(ws.state_dir())?;
    let local_files = scan_syncable_text_files(ws.root())?;
    let local_assets = scan_local_assets(ws.root())?;

    let mut pending = 0usize;
    let mut seen_paths = BTreeSet::new();
    for f in &local_files {
        seen_paths.insert(f.rel_path.as_str());
        let unchanged = state
            .base_files
            .get(&f.rel_path)
            .is_some_and(|b| b.content_hash == f.content_hash);
        if !unchanged {
            pending += 1;
        }
    }
    for base_path in state.base_files.keys() {
        if !seen_paths.contains(base_path.as_str()) {
            pending += 1;
        }
    }
    for asset in &local_assets {
        if !state.remote_assets.contains_key(&asset.rel_path) {
            pending += 1;
        }
    }

    let cached_assets = state
        .remote_assets
        .keys()
        .filter(|rel| ws.root().join(rel).is_file())
        .count();

    Ok(SyncStatus {
        configured: config.is_some(),
        enabled: config.is_some_and(|c| c.enabled),
        syncing: false,
        provider: config.map(|c| c.provider.clone()),
        endpoint: config.map(|c| c.endpoint.clone()),
        bucket: config.map(|c| c.bucket.clone()),
        encrypted: config.is_some_and(|c| c.encryption_key.is_some()),
        media_policy: config.map(|c| c.media_policy).unwrap_or_default(),
        device_name: config.map(|c| c.device_name.clone()),
        device_id: config.map(|c| c.device_id.clone()),
        last_sync_ms: state.last_sync_ms,
        last_error: state.last_error,
        tracked_files: state.base_files.len(),
        remote_assets: state.remote_assets.len(),
        cached_assets,
        applied_ops: state.applied_ops.len(),
        pending_local_changes: pending,
        state_dir: ws.state_dir().to_string_lossy().into_owned(),
        recent_conflicts: state.recent_conflicts,
    })
}

/// Runs a complete pull -> merge -> push -> optional-compact cycle against `transport`.
///
/// Acquires an exclusive cross-process lock (`state_dir/sync/sync.lock`) so CLI and
/// Desktop background auto-sync never duplicate heavy uploads concurrently.
pub fn run_sync(
    ws: &Workspace,
    transport: &dyn SyncTransport,
    config: &S3SyncConfig,
    options: &SyncOptions,
    progress: Option<&SyncProgressFn<'_>>,
) -> Result<SyncReport> {
    let started = Instant::now();
    let cfg = config.normalized_and_validated()?;
    let enc_key = match cfg.encryption_key.as_deref() {
        Some(k) => Some(decode_encryption_key(k)?),
        None => None,
    };

    let _file_lock = acquire_sync_file_lock(ws.state_dir())?;

    let mut state = load_sync_state(ws.state_dir())?;
    let mut report = SyncReport {
        dry_run: options.dry_run,
        ..Default::default()
    };

    let outcome = execute_sync_phases(
        ws,
        transport,
        &cfg,
        enc_key.as_ref(),
        options,
        progress,
        &mut state,
        &mut report,
    );

    report.elapsed_ms = started.elapsed().as_millis() as u64;

    match outcome {
        Ok(()) => {
            if !options.dry_run {
                state.last_sync_ms = Some(Utc::now().timestamp_millis());
                state.last_error = None;
                if !report.conflicts.is_empty() {
                    for c in &report.conflicts {
                        state.recent_conflicts.insert(0, c.clone());
                    }
                    state.recent_conflicts.truncate(MAX_STORED_CONFLICTS);
                }
                save_sync_state(ws.state_dir(), &state)?;
            }
            Ok(report)
        }
        Err(err) => {
            if !options.dry_run {
                state.last_error = Some(err.to_string());
                let _ = save_sync_state(ws.state_dir(), &state);
            }
            Err(err)
        }
    }
}

fn acquire_sync_file_lock(state_dir: &Path) -> Result<File> {
    let lock_path = state_dir.join(LOCK_REL_PATH);
    if let Some(parent) = lock_path.parent() {
        fs::create_dir_all(parent)?;
    }
    let file = OpenOptions::new()
        .create(true)
        .read(true)
        .write(true)
        .truncate(false)
        .open(&lock_path)?;
    match file.try_lock() {
        Ok(()) => Ok(file),
        Err(TryLockError::WouldBlock) => Err(QuietError::Sync(
            "another sync is already running for this workspace".to_string(),
        )),
        Err(TryLockError::Error(err)) => Err(QuietError::Io(err)),
    }
}

fn emit_progress(
    cb: Option<&SyncProgressFn<'_>>,
    phase: &str,
    done: usize,
    total: usize,
    bytes_done: u64,
    bytes_total: u64,
) {
    if let Some(f) = cb {
        f(SyncProgress {
            phase: phase.to_string(),
            done,
            total,
            bytes_done,
            bytes_total,
        });
    }
}

/// Runs `work` over `items` across up to `concurrency` scoped threads, aborting on the first error.
fn run_parallel<T, F>(items: &[T], concurrency: usize, work: F) -> Result<()>
where
    T: Sync,
    F: Fn(&T) -> Result<()> + Sync,
{
    if items.is_empty() {
        return Ok(());
    }
    let workers = concurrency.max(1).min(items.len());
    if workers == 1 {
        for item in items {
            work(item)?;
        }
        return Ok(());
    }

    let next_idx = AtomicUsize::new(0);
    let first_err: Mutex<Option<QuietError>> = Mutex::new(None);

    std::thread::scope(|s| {
        for _ in 0..workers {
            s.spawn(|| loop {
                if first_err
                    .lock()
                    .expect("parallel err mutex poisoned")
                    .is_some()
                {
                    break;
                }
                let idx = next_idx.fetch_add(1, Ordering::Relaxed);
                if idx >= items.len() {
                    break;
                }
                if let Err(err) = work(&items[idx]) {
                    let mut guard = first_err.lock().expect("parallel err mutex poisoned");
                    if guard.is_none() {
                        *guard = Some(err);
                    }
                    break;
                }
            });
        }
    });

    if let Some(err) = first_err.into_inner().expect("parallel err mutex poisoned") {
        return Err(err);
    }
    Ok(())
}

#[allow(clippy::too_many_arguments)]
fn execute_sync_phases(
    ws: &Workspace,
    transport: &dyn SyncTransport,
    cfg: &S3SyncConfig,
    enc_key: Option<&[u8; 32]>,
    options: &SyncOptions,
    progress: Option<&SyncProgressFn<'_>>,
    state: &mut SyncState,
    report: &mut SyncReport,
) -> Result<()> {
    let mut local_mutated = false;
    let mut order_mutated = false;

    // ------------------------------------------------------------------------
    // Phase A + B: Pull latest snapshot (fresh bootstrap) & unseen ops/*.qop
    // ------------------------------------------------------------------------
    let mut active_remote_ops_count = 0usize;
    if !options.push_only {
        let mut effective_ops: BTreeMap<String, EffectiveRemoteOp> = BTreeMap::new();
        let mut incoming_assets: BTreeMap<String, RemoteAssetMeta> = BTreeMap::new();
        let mut newly_applied_ops: Vec<String> = Vec::new();

        // Fresh-device bootstrap from latest snapshot when local has no applied ops yet.
        let is_fresh_bootstrap = state.applied_ops.is_empty()
            && state.latest_snapshot.is_none()
            && state.base_files.is_empty();
        if state.applied_ops.is_empty() && state.latest_snapshot.is_none() {
            let mut snapshots = transport.list_keys("snapshots/")?;
            snapshots.sort_by(|a, b| a.key.cmp(&b.key));
            if let Some(latest) = snapshots.last() {
                if let Some(raw) = transport.get_object(&latest.key)? {
                    let decoded = decode_frame(&latest.key, &raw, enc_key)?;
                    let snap: WorkspaceSnapshot = serde_json::from_slice(&decoded)?;
                    state.clock.observe(&snap.hlc);
                    for (rel_path, entry) in snap.files {
                        effective_ops.insert(
                            rel_path.clone(),
                            EffectiveRemoteOp::Upsert {
                                rel_path,
                                doc_id: entry.doc_id,
                                content_hash: entry.content_hash,
                                size: entry.size,
                                hlc: entry.hlc,
                                device_name: snap.device_id.clone(),
                                inline_bytes: entry.inline_bytes,
                                blob_ref: entry.blob_ref,
                            },
                        );
                    }
                    for (rel_path, asset) in snap.assets {
                        incoming_assets.insert(rel_path, asset);
                    }
                    if !options.dry_run {
                        for op_key in snap.included_ops {
                            state.applied_ops.insert(op_key);
                        }
                        state.latest_snapshot = Some(latest.key.clone());
                    }
                }
            }
        }

        // List all active ops and filter out already-applied keys (clock-skew safe!).
        emit_progress(progress, "listing", 0, 0, 0, 0);
        let mut remote_ops = transport.list_keys("ops/")?;
        remote_ops.sort_by(|a, b| a.key.cmp(&b.key));
        active_remote_ops_count = remote_ops.len();

        let unseen_op_keys: Vec<String> = remote_ops
            .into_iter()
            .filter(|obj| obj.key.ends_with(".qop") && !state.applied_ops.contains(&obj.key))
            .map(|obj| obj.key)
            .collect();

        // Fetch and decrypt unseen op batches concurrently, then replay in strict HLC order.
        let fetched_batches: Mutex<BTreeMap<String, OpBatch>> = Mutex::new(BTreeMap::new());
        if !unseen_op_keys.is_empty() {
            let total_ops = unseen_op_keys.len();
            let done_ops = AtomicUsize::new(0);
            emit_progress(progress, "pulling_ops", 0, total_ops, 0, 0);
            run_parallel(&unseen_op_keys, SYNC_CONCURRENCY, |op_key| {
                if let Some(raw) = transport.get_object(op_key)? {
                    let decoded = decode_frame(op_key, &raw, enc_key)?;
                    let batch: OpBatch = serde_json::from_slice(&decoded)?;
                    fetched_batches
                        .lock()
                        .expect("fetched batches mutex poisoned")
                        .insert(op_key.clone(), batch);
                }
                let done = done_ops.fetch_add(1, Ordering::Relaxed) + 1;
                emit_progress(progress, "pulling_ops", done, total_ops, 0, 0);
                Ok(())
            })?;
        }

        for (op_key, batch) in fetched_batches
            .into_inner()
            .expect("fetched batches mutex poisoned")
        {
            state.clock.observe(&batch.hlc);
            report.pulled_ops += 1;

            for entry in batch.entries {
                match entry {
                    SyncOpEntry::UpsertFile {
                        rel_path,
                        doc_id,
                        content_hash,
                        size,
                        hlc,
                        inline_bytes,
                        blob_ref,
                    } => {
                        state.clock.observe(&hlc);
                        let should_replace = match effective_ops.get(&rel_path) {
                            Some(EffectiveRemoteOp::Upsert { hlc: prev, .. })
                            | Some(EffectiveRemoteOp::Delete { hlc: prev, .. }) => hlc >= *prev,
                            None => true,
                        };
                        if should_replace {
                            effective_ops.insert(
                                rel_path.clone(),
                                EffectiveRemoteOp::Upsert {
                                    rel_path,
                                    doc_id,
                                    content_hash,
                                    size,
                                    hlc,
                                    device_name: batch.device_name.clone(),
                                    inline_bytes,
                                    blob_ref,
                                },
                            );
                        }
                    }
                    SyncOpEntry::DeleteFile {
                        rel_path,
                        doc_id,
                        hlc,
                    } => {
                        state.clock.observe(&hlc);
                        let should_replace = match effective_ops.get(&rel_path) {
                            Some(EffectiveRemoteOp::Upsert { hlc: prev, .. })
                            | Some(EffectiveRemoteOp::Delete { hlc: prev, .. }) => hlc >= *prev,
                            None => true,
                        };
                        if should_replace {
                            effective_ops.insert(
                                rel_path.clone(),
                                EffectiveRemoteOp::Delete {
                                    rel_path,
                                    doc_id,
                                    hlc,
                                },
                            );
                        }
                    }
                    SyncOpEntry::UpsertAsset {
                        rel_path,
                        hash,
                        ext,
                        size,
                        hlc,
                    } => {
                        state.clock.observe(&hlc);
                        incoming_assets.insert(
                            rel_path.clone(),
                            RemoteAssetMeta {
                                rel_path,
                                hash,
                                ext,
                                size,
                                hlc,
                                last_accessed_ms: Utc::now().timestamp_millis(),
                            },
                        );
                    }
                }
            }

            newly_applied_ops.push(op_key);
        }

        // When joining an existing remote vault for the first time (whether via QR pairing
        // or manual R2/S3 config), prune untouched first-launch starter docs BEFORE applying
        // remote ops so they never conflict with remote pages or pollute other devices.
        if is_fresh_bootstrap
            && !options.dry_run
            && (!effective_ops.is_empty() || !incoming_assets.is_empty())
            && ws.prune_untouched_starter_docs().unwrap_or(0) > 0
        {
            local_mutated = true;
            order_mutated = true;
        }

        // Detect cross-path renames in this remote batch by matching `doc_id` between
        // a DeleteFile and an UpsertFile so local edits on the old path merge onto the new path!
        let mut rename_old_by_doc_id: HashMap<String, String> = HashMap::new();
        for op in effective_ops.values() {
            if let EffectiveRemoteOp::Delete {
                rel_path,
                doc_id: Some(id),
                ..
            } = op
            {
                rename_old_by_doc_id.insert(id.clone(), rel_path.clone());
            }
        }
        let mut consumed_rename_deletes: BTreeSet<String> = BTreeSet::new();

        // Apply remote upserts first (handling renames, 3-way merge, and conflict copies).
        for op in effective_ops.values() {
            let EffectiveRemoteOp::Upsert {
                rel_path,
                doc_id,
                content_hash,
                size,
                hlc,
                device_name,
                inline_bytes,
                blob_ref,
            } = op
            else {
                continue;
            };

            if !is_valid_sync_text_rel_path(rel_path) {
                continue;
            }

            // Check if this upsert is the destination of a remote rename of a locally edited file.
            let renamed_from: Option<String> = doc_id
                .as_ref()
                .and_then(|id| rename_old_by_doc_id.get(id))
                .filter(|old| old.as_str() != rel_path.as_str())
                .cloned();

            let remote_bytes = fetch_file_bytes(
                transport,
                inline_bytes.as_deref(),
                blob_ref.as_deref(),
                enc_key,
            )?;

            // Determine local state (either at `rel_path` or at `renamed_from` if renamed).
            let (local_path_for_merge, base_meta) = if let Some(ref old_rel) = renamed_from {
                consumed_rename_deletes.insert(old_rel.clone());
                (old_rel.as_str(), state.base_files.get(old_rel).cloned())
            } else {
                (rel_path.as_str(), state.base_files.get(rel_path).cloned())
            };

            let local_abs = resolve_safe_path(ws.root(), local_path_for_merge)?;
            let local_bytes = fs::read(&local_abs).ok();
            let local_hash = local_bytes.as_deref().map(blake3_hex);

            let local_changed_since_base = match (&local_hash, &base_meta) {
                (Some(lh), Some(bm)) => lh != &bm.content_hash,
                (Some(_), None) => true,
                (None, _) => false,
            };

            if local_hash.as_deref() == Some(content_hash.as_str()) && renamed_from.is_none() {
                // Already identical on disk; just ensure base tracking is up to date.
                if !options.dry_run {
                    write_base_blob(ws.state_dir(), content_hash, &remote_bytes)?;
                    state.base_files.insert(
                        rel_path.clone(),
                        TrackedFile {
                            doc_id: doc_id.clone(),
                            content_hash: content_hash.clone(),
                            size: *size,
                            hlc: hlc.clone(),
                        },
                    );
                }
                continue;
            }

            if !local_changed_since_base {
                // Fast clean pull: local is untouched since base (or absent).
                report.pulled_files += 1;
                if !options.dry_run {
                    if let Some(ref old_rel) = renamed_from {
                        remove_local_file_to_trash(ws, old_rel)?;
                        state.base_files.remove(old_rel);
                    }
                    atomic_write_bytes(
                        ws.root(),
                        rel_path,
                        &remote_bytes,
                        Some(&ws.self_write_guard()),
                    )?;
                    write_base_blob(ws.state_dir(), content_hash, &remote_bytes)?;
                    state.base_files.insert(
                        rel_path.clone(),
                        TrackedFile {
                            doc_id: doc_id.clone(),
                            content_hash: content_hash.clone(),
                            size: *size,
                            hlc: hlc.clone(),
                        },
                    );
                    local_mutated = true;
                    if is_order_json_path(rel_path) {
                        order_mutated = true;
                    }
                }
            } else if let Some(local_data) = local_bytes {
                // Both local and remote modified concurrently!
                if is_order_json_path(rel_path) {
                    // Semantic fractional-rank CRDT merge for `_order.json` — zero conflicts!
                    let merged = merge_order_json_bytes(&local_data, &remote_bytes);
                    report.auto_merged += 1;
                    if !options.dry_run {
                        atomic_write_bytes(
                            ws.root(),
                            rel_path,
                            &merged,
                            Some(&ws.self_write_guard()),
                        )?;
                        // Store remote as base so push step broadcasts the merged result.
                        write_base_blob(ws.state_dir(), content_hash, &remote_bytes)?;
                        state.base_files.insert(
                            rel_path.clone(),
                            TrackedFile {
                                doc_id: None,
                                content_hash: content_hash.clone(),
                                size: *size,
                                hlc: hlc.clone(),
                            },
                        );
                        local_mutated = true;
                        order_mutated = true;
                    }
                } else {
                    // Semantic YAML frontmatter merge + 3-way Markdown body merge via `diffy`.
                    let base_bytes = base_meta
                        .as_ref()
                        .and_then(|bm| read_base_blob(ws.state_dir(), &bm.content_hash))
                        .unwrap_or_default();

                    match merge_markdown_three_way(&base_bytes, &local_data, &remote_bytes) {
                        Some(merged_bytes) => {
                            report.auto_merged += 1;
                            if !options.dry_run {
                                if let Some(ref old_rel) = renamed_from {
                                    remove_local_file_to_trash(ws, old_rel)?;
                                    state.base_files.remove(old_rel);
                                }
                                atomic_write_bytes(
                                    ws.root(),
                                    rel_path,
                                    &merged_bytes,
                                    Some(&ws.self_write_guard()),
                                )?;
                                // Record remote as base so outgoing push shares merged result.
                                write_base_blob(ws.state_dir(), content_hash, &remote_bytes)?;
                                state.base_files.insert(
                                    rel_path.clone(),
                                    TrackedFile {
                                        doc_id: doc_id.clone(),
                                        content_hash: content_hash.clone(),
                                        size: *size,
                                        hlc: hlc.clone(),
                                    },
                                );
                                local_mutated = true;
                            }
                        }
                        None => {
                            // Overlapping edit on the exact same line: never inject `<<<<<<<`!
                            // Keep HLC-newer version on the main path and save losing version
                            // as a clean sibling conflict copy with a fresh ULID.
                            let local_hlc =
                                base_meta.as_ref().map(|b| b.hlc.as_str()).unwrap_or("");
                            let remote_wins = hlc.as_str() >= local_hlc;
                            let (main_bytes, losing_bytes, losing_device) = if remote_wins {
                                (&remote_bytes, &local_data, cfg.device_name.as_str())
                            } else {
                                (&local_data, &remote_bytes, device_name.as_str())
                            };

                            let conflict_rel =
                                build_conflict_copy_path(ws.root(), rel_path, losing_device);
                            let conflict_bytes = rewrite_conflict_copy_id(losing_bytes);

                            report.conflicts.push(SyncConflict {
                                rel_path: rel_path.clone(),
                                conflict_copy_path: conflict_rel.clone(),
                                remote_device: device_name.clone(),
                                detected_ms: Utc::now().timestamp_millis(),
                            });

                            if !options.dry_run {
                                if let Some(ref old_rel) = renamed_from {
                                    remove_local_file_to_trash(ws, old_rel)?;
                                    state.base_files.remove(old_rel);
                                }
                                atomic_write_bytes(
                                    ws.root(),
                                    rel_path,
                                    main_bytes,
                                    Some(&ws.self_write_guard()),
                                )?;
                                atomic_write_bytes(
                                    ws.root(),
                                    &conflict_rel,
                                    &conflict_bytes,
                                    Some(&ws.self_write_guard()),
                                )?;
                                write_base_blob(ws.state_dir(), content_hash, &remote_bytes)?;
                                state.base_files.insert(
                                    rel_path.clone(),
                                    TrackedFile {
                                        doc_id: doc_id.clone(),
                                        content_hash: content_hash.clone(),
                                        size: *size,
                                        hlc: hlc.clone(),
                                    },
                                );
                                local_mutated = true;
                            }
                        }
                    }
                }
            }
        }

        // Apply remote deletes (skipping old paths already consumed by a rename).
        for op in effective_ops.values() {
            let EffectiveRemoteOp::Delete { rel_path, hlc, .. } = op else {
                continue;
            };
            if consumed_rename_deletes.contains(rel_path) || !is_valid_sync_text_rel_path(rel_path)
            {
                continue;
            }
            let base_meta = state.base_files.get(rel_path).cloned();
            // Skip stale delete if local base already has a newer HLC.
            if let Some(ref bm) = base_meta {
                if bm.hlc > *hlc {
                    continue;
                }
            }
            let local_abs = resolve_safe_path(ws.root(), rel_path)?;
            if local_abs.is_file() {
                let local_bytes = fs::read(&local_abs)?;
                let local_hash = blake3_hex(&local_bytes);
                let local_edited = base_meta
                    .as_ref()
                    .is_some_and(|bm| bm.content_hash != local_hash);

                if local_edited {
                    // Local edited a file that remote deleted: preserve local edit!
                    if !options.dry_run {
                        state.base_files.remove(rel_path);
                    }
                } else {
                    report.pulled_deletes += 1;
                    if !options.dry_run {
                        remove_local_file_to_trash(ws, rel_path)?;
                        state.base_files.remove(rel_path);
                        local_mutated = true;
                    }
                }
            } else if !options.dry_run {
                state.base_files.remove(rel_path);
            }
        }

        // Register remote assets and download eagerly on Desktop/CLI in parallel (lazy on iOS).
        let mut eager_downloads: Vec<(String, RemoteAssetMeta)> = Vec::new();
        for (rel_path, meta) in incoming_assets {
            if !is_valid_asset_rel_path(&rel_path) {
                continue;
            }
            if !options.dry_run {
                state
                    .remote_assets
                    .entry(rel_path.clone())
                    .or_insert_with(|| meta.clone());
            }
            if cfg.media_policy == MediaSyncPolicy::Eager
                && meta.size <= DESKTOP_EAGER_ASSET_MAX_BYTES
            {
                let local_abs = resolve_safe_path(ws.root(), &rel_path)?;
                let already_cached = local_abs.is_file()
                    && fs::read(&local_abs)
                        .ok()
                        .is_some_and(|b| blake3_hex(&b) == meta.hash);
                if !already_cached {
                    report.pulled_assets += 1;
                    if !options.dry_run {
                        eager_downloads.push((rel_path, meta));
                    }
                }
            }
        }
        if !eager_downloads.is_empty() {
            let total = eager_downloads.len();
            let total_bytes: u64 = eager_downloads.iter().map(|(_, m)| m.size).sum();
            let done_count = AtomicUsize::new(0);
            let done_bytes = AtomicU64::new(0);
            emit_progress(progress, "pulling_assets", 0, total, 0, total_bytes);
            run_parallel(&eager_downloads, SYNC_CONCURRENCY, |(rel_path, meta)| {
                let blob_key = media_blob_key(&meta.hash, &meta.ext);
                if let Some(raw) = transport.get_object(&blob_key)? {
                    let bytes = decode_frame(&blob_key, &raw, enc_key)?;
                    if blake3_hex(&bytes) != meta.hash {
                        return Err(QuietError::Sync(format!(
                            "asset BLAKE3 integrity mismatch for `{rel_path}`"
                        )));
                    }
                    atomic_write_bytes(ws.root(), rel_path, &bytes, None)?;
                }
                let done = done_count.fetch_add(1, Ordering::Relaxed) + 1;
                let b_done = done_bytes.fetch_add(meta.size, Ordering::Relaxed) + meta.size;
                emit_progress(progress, "pulling_assets", done, total, b_done, total_bytes);
                Ok(())
            })?;
        }

        if !options.dry_run {
            for op_key in newly_applied_ops {
                state.applied_ops.insert(op_key);
            }
            prune_old_trash(ws.state_dir());
        }
    }

    // ------------------------------------------------------------------------
    // Phase C: Scan local changes & push immutable ops/<hlc>.qop
    // ------------------------------------------------------------------------
    if !options.pull_only {
        let local_files = scan_syncable_text_files(ws.root())?;
        let local_assets = scan_local_assets(ws.root())?;

        let mut outgoing_entries: Vec<SyncOpEntry> = Vec::new();
        let mut seen_paths: BTreeSet<String> = BTreeSet::new();
        let mut new_base_updates: Vec<(String, TrackedFile, Vec<u8>)> = Vec::new();
        let mut deleted_base_paths: Vec<String> = Vec::new();
        let mut uploaded_assets: Vec<RemoteAssetMeta> = Vec::new();

        let mut large_text_uploads: Vec<(String, Vec<u8>)> = Vec::new();
        for f in local_files {
            seen_paths.insert(f.rel_path.clone());
            let unchanged = state
                .base_files
                .get(&f.rel_path)
                .is_some_and(|b| b.content_hash == f.content_hash);
            if unchanged {
                continue;
            }

            report.pushed_files += 1;
            let entry_hlc = state.clock.tick(&cfg.device_id);
            let (inline_bytes, blob_ref) = if f.bytes.len() <= INLINE_TEXT_LIMIT {
                (Some(f.bytes.clone()), None)
            } else {
                let key = text_blob_key(&f.content_hash);
                if !options.dry_run {
                    large_text_uploads.push((key.clone(), f.bytes.clone()));
                }
                (None, Some(key))
            };

            outgoing_entries.push(SyncOpEntry::UpsertFile {
                rel_path: f.rel_path.clone(),
                doc_id: f.doc_id.clone(),
                content_hash: f.content_hash.clone(),
                size: f.size,
                hlc: entry_hlc.clone(),
                inline_bytes,
                blob_ref,
            });
            new_base_updates.push((
                f.rel_path,
                TrackedFile {
                    doc_id: f.doc_id,
                    content_hash: f.content_hash,
                    size: f.size,
                    hlc: entry_hlc,
                },
                f.bytes,
            ));
        }

        if !large_text_uploads.is_empty() {
            let total = large_text_uploads.len();
            let total_bytes: u64 = large_text_uploads.iter().map(|(_, b)| b.len() as u64).sum();
            let done_count = AtomicUsize::new(0);
            let done_bytes = AtomicU64::new(0);
            emit_progress(progress, "pushing_blobs", 0, total, 0, total_bytes);
            run_parallel(&large_text_uploads, SYNC_CONCURRENCY, |(key, bytes)| {
                if !transport.head_object(key)? {
                    let frame = encode_frame(key, bytes, true, enc_key)?;
                    transport.put_object(key, &frame, "application/octet-stream")?;
                }
                let done = done_count.fetch_add(1, Ordering::Relaxed) + 1;
                let b_done = done_bytes.fetch_add(bytes.len() as u64, Ordering::Relaxed)
                    + bytes.len() as u64;
                emit_progress(progress, "pushing_blobs", done, total, b_done, total_bytes);
                Ok(())
            })?;
        }

        for (base_path, base_meta) in &state.base_files {
            if !seen_paths.contains(base_path) {
                report.pushed_deletes += 1;
                let entry_hlc = state.clock.tick(&cfg.device_id);
                outgoing_entries.push(SyncOpEntry::DeleteFile {
                    rel_path: base_path.clone(),
                    doc_id: base_meta.doc_id.clone(),
                    hlc: entry_hlc,
                });
                deleted_base_paths.push(base_path.clone());
            }
        }

        // Upload any new local assets in parallel (BLAKE3 deduplicated via HEAD).
        let pending_assets: Vec<LocalScannedAsset> = local_assets
            .into_iter()
            .filter(|a| !state.remote_assets.contains_key(&a.rel_path))
            .collect();
        report.pushed_assets = pending_assets.len();

        if !pending_assets.is_empty() && !options.dry_run {
            let total = pending_assets.len();
            let total_bytes: u64 = pending_assets.iter().map(|a| a.size).sum();
            let done_count = AtomicUsize::new(0);
            let done_bytes = AtomicU64::new(0);
            emit_progress(progress, "pushing_assets", 0, total, 0, total_bytes);
            run_parallel(&pending_assets, SYNC_CONCURRENCY, |asset| {
                let blob_key = media_blob_key(&asset.hash, &asset.ext);
                if !transport.head_object(&blob_key)? {
                    let abs = resolve_safe_path(ws.root(), &asset.rel_path)?;
                    let raw = fs::read(&abs)?;
                    // Media files (PNG/JPG/WebP/PDF) are already compressed; skip zstd to save CPU.
                    let frame = encode_frame(&blob_key, &raw, false, enc_key)?;
                    transport.put_object(&blob_key, &frame, "application/octet-stream")?;
                }
                let done = done_count.fetch_add(1, Ordering::Relaxed) + 1;
                let b_done = done_bytes.fetch_add(asset.size, Ordering::Relaxed) + asset.size;
                emit_progress(progress, "pushing_assets", done, total, b_done, total_bytes);
                Ok(())
            })?;
        }

        for asset in pending_assets {
            let entry_hlc = state.clock.tick(&cfg.device_id);
            outgoing_entries.push(SyncOpEntry::UpsertAsset {
                rel_path: asset.rel_path.clone(),
                hash: asset.hash.clone(),
                ext: asset.ext.clone(),
                size: asset.size,
                hlc: entry_hlc.clone(),
            });
            uploaded_assets.push(RemoteAssetMeta {
                rel_path: asset.rel_path,
                hash: asset.hash,
                ext: asset.ext,
                size: asset.size,
                hlc: entry_hlc,
                last_accessed_ms: Utc::now().timestamp_millis(),
            });
        }

        if !outgoing_entries.is_empty() && !options.dry_run {
            let entry_count = outgoing_entries.len();
            emit_progress(progress, "committing", 0, entry_count, 0, 0);
            let batch_hlc = state.clock.tick(&cfg.device_id);
            let op_key = format!("ops/{batch_hlc}.qop");
            let batch = OpBatch {
                version: 1,
                hlc: batch_hlc,
                device_id: cfg.device_id.clone(),
                device_name: cfg.device_name.clone(),
                entries: outgoing_entries,
            };
            let json = serde_json::to_vec(&batch)?;
            let frame = encode_frame(&op_key, &json, true, enc_key)?;
            transport.put_object(&op_key, &frame, "application/octet-stream")?;
            emit_progress(
                progress,
                "committing",
                entry_count,
                entry_count,
                frame.len() as u64,
                frame.len() as u64,
            );

            state.applied_ops.insert(op_key);
            active_remote_ops_count += 1;

            for (rel_path, meta, bytes) in new_base_updates {
                write_base_blob(ws.state_dir(), &meta.content_hash, &bytes)?;
                state.base_files.insert(rel_path, meta);
            }
            for del_path in deleted_base_paths {
                state.base_files.remove(&del_path);
            }
            for asset in uploaded_assets {
                state.remote_assets.insert(asset.rel_path.clone(), asset);
            }
        }
    }

    // ------------------------------------------------------------------------
    // Phase D: Reconcile SQLite FTS5 index & optional snapshot compaction
    // ------------------------------------------------------------------------
    if order_mutated && !options.dry_run {
        let _ = ws.reindex_all()?;
    } else if local_mutated && !options.dry_run {
        let _ = ws.sync_index_with_disk()?;
    }

    let should_compact = !options.dry_run
        && !options.push_only
        && (options.compact || active_remote_ops_count >= COMPACT_OP_THRESHOLD);
    if should_compact {
        emit_progress(progress, "compacting", 0, 1, 0, 0);
        compact_remote_ops(ws, transport, cfg, enc_key, state)?;
        emit_progress(progress, "compacting", 1, 1, 0, 0);
        report.compacted = true;
    }

    Ok(())
}

/// Ensures an asset (`assets/<shard>/<hash>.<ext>`) is locally cached on disk,
/// fetching on demand from remote storage if needed and enforcing LRU cache limits.
pub fn ensure_asset_available_with_transport(
    ws: &Workspace,
    asset_rel: &str,
    transport: Option<&dyn SyncTransport>,
    config: Option<&S3SyncConfig>,
) -> Result<PathBuf> {
    let normalized = normalize_asset_rel_input(asset_rel);
    let abs = resolve_safe_path(ws.root(), &normalized)?;

    if abs.is_file() {
        if ws.try_lock_sync().is_ok() {
            touch_asset_lru(ws.state_dir(), &normalized);
        }
        return Ok(abs);
    }

    let (Some(transport), Some(cfg)) = (transport, config) else {
        return Err(QuietError::NotFound(normalized));
    };

    let state_snapshot = load_sync_state(ws.state_dir())?;
    let (hash, ext) = if let Some(meta) = state_snapshot.remote_assets.get(&normalized) {
        (meta.hash.clone(), meta.ext.clone())
    } else if let Some((derived_hash, derived_ext)) = parse_canonical_asset_rel(&normalized) {
        // Fallback for content-addressed `assets/<shard>/<hash>.<ext>` before `state.json`
        // finishes indexing all remote asset records.
        (derived_hash, derived_ext)
    } else {
        return Err(QuietError::NotFound(normalized));
    };

    let enc_key = match cfg.encryption_key.as_deref() {
        Some(k) => Some(decode_encryption_key(k)?),
        None => None,
    };

    // Network download + BLAKE3 verification + atomic write happen outside `sync_lock`
    // so multiple thumbnails download in parallel and never stall sync cycles.
    let blob_key = media_blob_key(&hash, &ext);
    let raw = transport
        .get_object(&blob_key)?
        .ok_or_else(|| QuietError::NotFound(normalized.clone()))?;
    let bytes = decode_frame(&blob_key, &raw, enc_key.as_ref())?;
    if blake3_hex(&bytes) != hash {
        return Err(QuietError::Sync(format!(
            "asset BLAKE3 integrity mismatch for `{normalized}`"
        )));
    }

    atomic_write_bytes(ws.root(), &normalized, &bytes, None)?;

    // Only mutate `state.json` when no sync cycle owns `sync_lock` so we never clobber
    // an in-progress sync state update.
    if let Ok(_sync_guard) = ws.try_lock_sync() {
        if let Ok(mut state) = load_sync_state(ws.state_dir()) {
            let now_ms = Utc::now().timestamp_millis();
            state
                .remote_assets
                .entry(normalized.clone())
                .and_modify(|entry| entry.last_accessed_ms = now_ms)
                .or_insert_with(|| RemoteAssetMeta {
                    rel_path: normalized.clone(),
                    hash: hash.clone(),
                    ext: ext.clone(),
                    size: bytes.len() as u64,
                    hlc: String::new(),
                    last_accessed_ms: now_ms,
                });
            if cfg.media_policy == MediaSyncPolicy::OnDemand {
                evict_lru_cached_assets(
                    ws.root(),
                    &mut state,
                    cfg.media_cache_max_bytes,
                    &normalized,
                );
            }
            let _ = save_sync_state(ws.state_dir(), &state);
        }
    }

    Ok(abs)
}

fn parse_canonical_asset_rel(normalized: &str) -> Option<(String, String)> {
    let rest = normalized.strip_prefix("assets/")?;
    let (shard, filename) = rest.split_once('/')?;
    if shard.len() != 2 || !shard.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    let (hash, ext) = filename.rsplit_once('.')?;
    if hash.len() != 64
        || !hash.bytes().all(|b| b.is_ascii_hexdigit())
        || !hash.starts_with(shard)
        || ext.is_empty()
        || !ext.bytes().all(|b| b.is_ascii_alphanumeric())
    {
        return None;
    }
    Some((hash.to_ascii_lowercase(), ext.to_ascii_lowercase()))
}

fn evict_lru_cached_assets(root: &Path, state: &mut SyncState, max_bytes: u64, keep_rel: &str) {
    // Only consider assets known to be safely stored remotely.
    let mut cached: Vec<(String, i64, u64)> = Vec::new();
    let mut total_bytes = 0u64;
    for (rel, meta) in &state.remote_assets {
        let abs = root.join(rel);
        if let Ok(md) = fs::metadata(&abs) {
            if md.is_file() {
                let sz = md.len();
                total_bytes = total_bytes.saturating_add(sz);
                cached.push((rel.clone(), meta.last_accessed_ms, sz));
            }
        }
    }

    if total_bytes <= max_bytes {
        return;
    }

    // Evict oldest-accessed assets first, never evicting the just-requested asset.
    cached.sort_by_key(|(_, accessed, _)| *accessed);
    for (rel, _, sz) in cached {
        if total_bytes <= max_bytes {
            break;
        }
        if rel == keep_rel {
            continue;
        }
        let abs = root.join(&rel);
        if fs::remove_file(&abs).is_ok() {
            total_bytes = total_bytes.saturating_sub(sz);
        }
    }
}

fn touch_asset_lru(state_dir: &Path, rel_path: &str) {
    if let Ok(mut state) = load_sync_state(state_dir) {
        if let Some(entry) = state.remote_assets.get_mut(rel_path) {
            let now = Utc::now().timestamp_millis();
            // Avoid rewriting state.json on rapid repeated hits within 60 seconds.
            if now - entry.last_accessed_ms > 60_000 {
                entry.last_accessed_ms = now;
                let _ = save_sync_state(state_dir, &state);
            }
        }
    }
}

fn compact_remote_ops(
    ws: &Workspace,
    transport: &dyn SyncTransport,
    cfg: &S3SyncConfig,
    enc_key: Option<&[u8; 32]>,
    state: &mut SyncState,
) -> Result<()> {
    let mut files = BTreeMap::new();
    for (rel_path, tracked) in &state.base_files {
        let bytes = read_base_blob(ws.state_dir(), &tracked.content_hash)
            .or_else(|| fs::read(ws.root().join(rel_path)).ok());
        let Some(data) = bytes else {
            continue;
        };
        let (inline_bytes, blob_ref) = if data.len() <= INLINE_TEXT_LIMIT {
            (Some(data), None)
        } else {
            let key = text_blob_key(&tracked.content_hash);
            if !transport.head_object(&key)? {
                let frame = encode_frame(&key, &data, true, enc_key)?;
                transport.put_object(&key, &frame, "application/octet-stream")?;
            }
            (None, Some(key))
        };
        files.insert(
            rel_path.clone(),
            SnapshotFileEntry {
                doc_id: tracked.doc_id.clone(),
                content_hash: tracked.content_hash.clone(),
                size: tracked.size,
                hlc: tracked.hlc.clone(),
                inline_bytes,
                blob_ref,
            },
        );
    }

    let snap_hlc = state.clock.tick(&cfg.device_id);
    let snap_key = format!("snapshots/{snap_hlc}.qsnap");
    let snap = WorkspaceSnapshot {
        version: 1,
        hlc: snap_hlc,
        device_id: cfg.device_id.clone(),
        included_ops: state.applied_ops.clone(),
        files,
        assets: state.remote_assets.clone(),
    };
    let json = serde_json::to_vec(&snap)?;
    let frame = encode_frame(&snap_key, &json, true, enc_key)?;
    transport.put_object(&snap_key, &frame, "application/octet-stream")?;
    state.latest_snapshot = Some(snap_key);

    // Prune older ops that are already covered by this snapshot, keeping the newest tail
    // as a safety buffer for concurrently syncing devices.
    let mut remote_ops = transport.list_keys("ops/")?;
    remote_ops.sort_by(|a, b| a.key.cmp(&b.key));
    if remote_ops.len() > COMPACT_KEEP_RECENT_OPS {
        let prune_until = remote_ops.len() - COMPACT_KEEP_RECENT_OPS;
        for obj in &remote_ops[..prune_until] {
            if state.applied_ops.contains(&obj.key) {
                let _ = transport.delete_object(&obj.key);
            }
        }
    }

    Ok(())
}

// ============================================================================
// Scanning, Blob Storage, Conflict Copies & Safety Trash Helpers
// ============================================================================

fn scan_syncable_text_files(root: &Path) -> Result<Vec<LocalScannedFile>> {
    let mut out = Vec::new();
    for top in ["thread", "pages"] {
        let dir = root.join(top);
        if !dir.is_dir() {
            continue;
        }
        for entry in WalkDir::new(&dir).into_iter().filter_map(|e| e.ok()) {
            let path = entry.path();
            if !path.is_file() || is_hidden_or_temp(path) {
                continue;
            }
            let Ok(rel_path) = normalize_rel_path(root, path) else {
                continue;
            };
            if !is_valid_sync_text_rel_path(&rel_path) {
                continue;
            }
            let bytes = fs::read(path)?;
            let content_hash = blake3_hex(&bytes);
            let size = bytes.len() as u64;
            let doc_id = classify_rel_path(&rel_path).map(|kind| {
                let raw = String::from_utf8_lossy(&bytes);
                let parsed = parse_document(&raw);
                resolve_doc_id(&parsed.frontmatter, &rel_path, kind)
            });
            out.push(LocalScannedFile {
                rel_path,
                doc_id,
                bytes,
                content_hash,
                size,
            });
        }
    }
    out.sort_by(|a, b| a.rel_path.cmp(&b.rel_path));
    Ok(out)
}

fn scan_local_assets(root: &Path) -> Result<Vec<LocalScannedAsset>> {
    let assets_dir = root.join("assets");
    if !assets_dir.is_dir() {
        return Ok(Vec::new());
    }
    let mut out = Vec::new();
    for entry in WalkDir::new(&assets_dir).into_iter().filter_map(|e| e.ok()) {
        let path = entry.path();
        if !path.is_file() || is_hidden_or_temp(path) {
            continue;
        }
        let Ok(rel_path) = normalize_rel_path(root, path) else {
            continue;
        };
        if !is_valid_asset_rel_path(&rel_path) {
            continue;
        }
        let bytes = fs::read(path)?;
        let hash = blake3_hex(&bytes);
        let ext = path
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("bin")
            .to_ascii_lowercase();
        out.push(LocalScannedAsset {
            rel_path,
            hash,
            ext,
            size: bytes.len() as u64,
        });
    }
    out.sort_by(|a, b| a.rel_path.cmp(&b.rel_path));
    Ok(out)
}

fn is_valid_sync_text_rel_path(rel_path: &str) -> bool {
    if rel_path.contains("..") || rel_path.starts_with('/') {
        return false;
    }
    classify_rel_path(rel_path).is_some() || is_order_json_path(rel_path)
}

fn is_order_json_path(rel_path: &str) -> bool {
    rel_path == "pages/_order.json"
        || (rel_path.starts_with("pages/") && rel_path.ends_with("/_order.json"))
}

fn is_valid_asset_rel_path(rel_path: &str) -> bool {
    rel_path.starts_with("assets/") && !rel_path.contains("..") && !rel_path.ends_with('/')
}

fn normalize_asset_rel_input(raw: &str) -> String {
    let trimmed = raw.trim().trim_start_matches('/');
    if trimmed.starts_with("assets/") {
        trimmed.to_string()
    } else {
        format!("assets/{trimmed}")
    }
}

fn text_blob_key(hash: &str) -> String {
    let shard = &hash[..2.min(hash.len())];
    format!("blobs/text/{shard}/{hash}")
}

fn media_blob_key(hash: &str, ext: &str) -> String {
    let shard = &hash[..2.min(hash.len())];
    format!("blobs/media/{shard}/{hash}.{ext}")
}

fn fetch_file_bytes(
    transport: &dyn SyncTransport,
    inline: Option<&[u8]>,
    blob_ref: Option<&str>,
    enc_key: Option<&[u8; 32]>,
) -> Result<Vec<u8>> {
    if let Some(bytes) = inline {
        return Ok(bytes.to_vec());
    }
    if let Some(key) = blob_ref {
        let raw = transport
            .get_object(key)?
            .ok_or_else(|| QuietError::Sync(format!("missing remote text blob `{key}`")))?;
        return decode_frame(key, &raw, enc_key);
    }
    Err(QuietError::Sync(
        "sync entry missing both inline_bytes and blob_ref".to_string(),
    ))
}

fn write_base_blob(state_dir: &Path, hash: &str, bytes: &[u8]) -> Result<()> {
    let shard = &hash[..2.min(hash.len())];
    let rel = format!("sync/base/{shard}/{hash}");
    let abs = state_dir.join(&rel);
    if abs.is_file() {
        return Ok(());
    }
    atomic_write_bytes(state_dir, &rel, bytes, None)?;
    Ok(())
}

fn read_base_blob(state_dir: &Path, hash: &str) -> Option<Vec<u8>> {
    let shard = &hash[..2.min(hash.len())];
    fs::read(state_dir.join("sync/base").join(shard).join(hash)).ok()
}

fn remove_local_file_to_trash(ws: &Workspace, rel_path: &str) -> Result<()> {
    let abs = resolve_safe_path(ws.root(), rel_path)?;
    if !abs.is_file() {
        return Ok(());
    }
    if let Ok(bytes) = fs::read(&abs) {
        let safe_name = rel_path.replace(['/', '\\'], "__");
        let ts = Utc::now().timestamp_millis();
        let trash_rel = format!("sync/trash/{ts}_{safe_name}");
        let _ = atomic_write_bytes(ws.state_dir(), &trash_rel, &bytes, None);
    }
    let _ = fs::remove_file(&abs);
    Ok(())
}

fn prune_old_trash(state_dir: &Path) {
    let trash_dir = state_dir.join("sync/trash");
    let Ok(entries) = fs::read_dir(trash_dir) else {
        return;
    };
    let now = SystemTime::now();
    for entry in entries.flatten() {
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        let Ok(modified) = meta.modified() else {
            continue;
        };
        if now
            .duration_since(modified)
            .map(|d| d.as_secs() > TRASH_RETENTION_SECS)
            .unwrap_or(false)
        {
            let _ = fs::remove_file(entry.path());
        }
    }
}

fn build_conflict_copy_path(root: &Path, rel_path: &str, device_name: &str) -> String {
    let path = Path::new(rel_path);
    let parent = path
        .parent()
        .map(|p| p.to_string_lossy().into_owned())
        .unwrap_or_default();
    let stem = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("document");
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("md");
    let clean_dev: String = device_name
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .take(20)
        .collect();
    let dev_tag = if clean_dev.is_empty() {
        "device"
    } else {
        clean_dev.as_str()
    };
    let stamp = Utc::now().format("%Y%m%d-%H%M%S");
    let base_name = format!("{stem}.conflict-{dev_tag}-{stamp}.{ext}");
    let candidate = if parent.is_empty() {
        base_name
    } else {
        format!("{parent}/{base_name}")
    };
    if !root.join(&candidate).exists() {
        return candidate;
    }
    let suffix = &Ulid::new().to_string()[..6];
    let fallback = format!("{stem}.conflict-{dev_tag}-{stamp}-{suffix}.{ext}");
    if parent.is_empty() {
        fallback
    } else {
        format!("{parent}/{fallback}")
    }
}

/// Performs a semantic 3-way merge of a Markdown document:
/// - Frontmatter is merged field-by-field (`updated_at` takes the newer timestamp,
///   `tags` uses a 3-way set merge, `extra` keys merge per key) so concurrent saves
///   that merely bump `updated_at` never cause false conflicts.
/// - The Markdown body is merged line-by-line via `diffy::merge`.
///
/// Returns `None` when the body (or title) has a genuine overlapping conflict.
fn merge_markdown_three_way(
    base_bytes: &[u8],
    local_bytes: &[u8],
    remote_bytes: &[u8],
) -> Option<Vec<u8>> {
    let base_raw = String::from_utf8_lossy(base_bytes);
    let local_raw = String::from_utf8_lossy(local_bytes);
    let remote_raw = String::from_utf8_lossy(remote_bytes);

    let base_doc = parse_document(&base_raw);
    let local_doc = parse_document(&local_raw);
    let remote_doc = parse_document(&remote_raw);

    let merged_body = diffy::merge(
        &base_doc.body_markdown,
        &local_doc.body_markdown,
        &remote_doc.body_markdown,
    )
    .ok()?;

    let bf = &base_doc.frontmatter;
    let lf = &local_doc.frontmatter;
    let rf = &remote_doc.frontmatter;

    // Title: if both changed from base to different values, treat as a real conflict.
    let title = if lf.title == rf.title {
        lf.title.clone()
    } else if lf.title == bf.title {
        rf.title.clone()
    } else if rf.title == bf.title {
        lf.title.clone()
    } else {
        return None;
    };

    let id = lf
        .id
        .clone()
        .or_else(|| rf.id.clone())
        .or_else(|| bf.id.clone());

    let created_at = match (&lf.created_at, &rf.created_at) {
        (Some(a), Some(b)) => Some(if a <= b { a.clone() } else { b.clone() }),
        (Some(a), None) => Some(a.clone()),
        (None, Some(b)) => Some(b.clone()),
        (None, None) => bf.created_at.clone(),
    };

    let updated_at = match (&lf.updated_at, &rf.updated_at) {
        (Some(a), Some(b)) => Some(if a >= b { a.clone() } else { b.clone() }),
        (Some(a), None) => Some(a.clone()),
        (None, Some(b)) => Some(b.clone()),
        (None, None) => bf.updated_at.clone(),
    };

    // 3-way set merge for tags: keep tags present on either side unless explicitly removed from base.
    let base_tags: BTreeSet<&str> = bf.tags.iter().map(String::as_str).collect();
    let local_tags: BTreeSet<&str> = lf.tags.iter().map(String::as_str).collect();
    let remote_tags: BTreeSet<&str> = rf.tags.iter().map(String::as_str).collect();
    let mut merged_tags = Vec::new();
    let mut seen_tags = BTreeSet::new();
    for tag in lf.tags.iter().chain(rf.tags.iter()) {
        let t = tag.as_str();
        let in_local = local_tags.contains(t);
        let in_remote = remote_tags.contains(t);
        let deleted_on_one_side = base_tags.contains(t) && !(in_local && in_remote);
        if !deleted_on_one_side && seen_tags.insert(t) {
            merged_tags.push(tag.clone());
        }
    }

    let agent_processed = if lf.agent_processed == rf.agent_processed {
        lf.agent_processed
    } else if lf.agent_processed == bf.agent_processed {
        rf.agent_processed
    } else if rf.agent_processed == bf.agent_processed {
        lf.agent_processed
    } else {
        true
    };

    // Per-key 3-way merge for custom extra properties.
    let mut extra = serde_json::Map::new();
    let mut all_keys: BTreeSet<&str> = BTreeSet::new();
    for k in bf
        .extra
        .keys()
        .chain(lf.extra.keys())
        .chain(rf.extra.keys())
    {
        all_keys.insert(k.as_str());
    }
    for k in all_keys {
        let bv = bf.extra.get(k);
        let lv = lf.extra.get(k);
        let rv = rf.extra.get(k);
        let chosen = if lv == rv {
            lv
        } else if lv == bv {
            rv
        } else if rv == bv {
            lv
        } else {
            // Both modified the same custom property; prefer remote (or later writer).
            rv.or(lv)
        };
        if let Some(val) = chosen {
            extra.insert(k.to_string(), val.clone());
        }
    }

    let merged_fm = crate::model::Frontmatter {
        id,
        title,
        created_at,
        updated_at,
        tags: merged_tags,
        agent_processed,
        extra,
    };

    render_document(&merged_fm, &merged_body)
        .ok()
        .map(String::into_bytes)
}

/// Gives a Markdown conflict copy a fresh ULID `id` so SQLite FTS5 indexes both versions
/// without a primary-key collision.
fn rewrite_conflict_copy_id(bytes: &[u8]) -> Vec<u8> {
    let raw = String::from_utf8_lossy(bytes);
    let mut parsed = parse_document(&raw);
    parsed.frontmatter.id = Some(Ulid::new().to_string());
    if let Some(ref title) = parsed.frontmatter.title {
        if !title.contains("(Conflict)") {
            parsed.frontmatter.title = Some(format!("{title} (Conflict)"));
        }
    }
    render_document(&parsed.frontmatter, &parsed.body_markdown)
        .map(|s| s.into_bytes())
        .unwrap_or_else(|_| bytes.to_vec())
}

#[allow(dead_code)]
fn _epoch_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}
