//! C-ABI static library bridging `quiet-core` to the native SwiftUI iOS client.
//!
//! All structured calls use a single JSON RPC envelope (`quiet_workspace_call`),
//! while binary asset uploads pass raw byte slices directly (`quiet_workspace_save_asset`)
//! to uphold the zero-base64 binary pipeline (`DESIGN.md` §8.1).

use std::ffi::{CStr, CString};
use std::os::raw::c_char;
use std::slice;
use std::sync::Arc;
use std::time::Instant;

use chrono::Utc;
use quiet_core::account::{resolve_app_account_dir, QuietAccountService};
use quiet_core::sync::{generate_encryption_key, MediaSyncPolicy, S3SyncConfig, SyncOptions};
use quiet_core::{
    ActivityScope, AddStreamOptions, CreatePageOptions, RecordRecentViewInput, ReviewMode,
    StreamListOptions, UpdateDocumentOptions, ViewQuerySpec, Workspace,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

mod sample_seed;

/// Opaque FFI handle owning a thread-safe `Arc<Workspace>` and `Arc<QuietAccountService>`.
pub struct QuietWorkspaceHandle {
    workspace: Arc<Workspace>,
    account: Arc<QuietAccountService>,
}

#[derive(Serialize)]
struct OkEnvelope<T: Serialize> {
    ok: bool,
    data: T,
}

#[derive(Serialize)]
struct ErrEnvelope {
    ok: bool,
    error: String,
}

fn into_c_string(s: String) -> *mut c_char {
    match CString::new(s) {
        Ok(cs) => cs.into_raw(),
        Err(_) => CString::new("{\"ok\":false,\"error\":\"string contained interior NUL\"}")
            .expect("static fallback has no NUL")
            .into_raw(),
    }
}

fn ok_json<T: Serialize>(data: T) -> *mut c_char {
    let encoded = serde_json::to_string(&OkEnvelope { ok: true, data })
        .unwrap_or_else(|e| format!("{{\"ok\":false,\"error\":{:?}}}", e.to_string()));
    into_c_string(encoded)
}

fn err_json(msg: impl Into<String>) -> *mut c_char {
    let encoded = serde_json::to_string(&ErrEnvelope {
        ok: false,
        error: msg.into(),
    })
    .unwrap_or_else(|_| "{\"ok\":false,\"error\":\"serialization failure\"}".to_string());
    into_c_string(encoded)
}

unsafe fn read_c_str<'a>(ptr: *const c_char) -> Result<&'a str, String> {
    if ptr.is_null() {
        return Err("null pointer passed to FFI".to_string());
    }
    CStr::from_ptr(ptr)
        .to_str()
        .map_err(|e| format!("invalid UTF-8 string: {e}"))
}

/// Opens or initializes a Quiet workspace at `path`.
///
/// # Safety
/// `path` must be a valid NUL-terminated UTF-8 C string. If `out_err` is non-null,
/// it must point to writable memory; any returned error string must be freed with
/// `quiet_string_free`.
#[no_mangle]
pub unsafe extern "C" fn quiet_workspace_open(
    path: *const c_char,
    out_err: *mut *mut c_char,
) -> *mut QuietWorkspaceHandle {
    let path_str = match read_c_str(path) {
        Ok(s) => s,
        Err(err) => {
            if !out_err.is_null() {
                *out_err = into_c_string(err);
            }
            return std::ptr::null_mut();
        }
    };

    match Workspace::open(path_str) {
        Ok(ws) => {
            if ws.index_is_empty().unwrap_or(false) {
                let _ = ws.reindex_all();
            }
            let account_dir = resolve_app_account_dir(Some(ws.root()));
            let state_dir = ws.state_dir().to_path_buf();
            match QuietAccountService::new(account_dir, state_dir) {
                Ok(account) => Box::into_raw(Box::new(QuietWorkspaceHandle {
                    workspace: Arc::new(ws),
                    account,
                })),
                Err(err) => {
                    if !out_err.is_null() {
                        *out_err = into_c_string(err.to_string());
                    }
                    std::ptr::null_mut()
                }
            }
        }
        Err(err) => {
            if !out_err.is_null() {
                *out_err = into_c_string(err.to_string());
            }
            std::ptr::null_mut()
        }
    }
}

/// Closes and frees a handle previously returned by `quiet_workspace_open`.
///
/// # Safety
/// `handle` must be null or a valid pointer returned by `quiet_workspace_open`
/// that has not yet been closed, with no concurrent callers still using it.
#[no_mangle]
pub unsafe extern "C" fn quiet_workspace_close(handle: *mut QuietWorkspaceHandle) {
    if !handle.is_null() {
        drop(Box::from_raw(handle));
    }
}

/// Frees a C string previously allocated by `quiet_ffi_ios`.
///
/// # Safety
/// `ptr` must be null or a pointer returned by a `quiet_*` FFI function that has
/// not yet been freed.
#[no_mangle]
pub unsafe extern "C" fn quiet_string_free(ptr: *mut c_char) {
    if !ptr.is_null() {
        drop(CString::from_raw(ptr));
    }
}

/// Saves raw binary bytes into content-addressed `assets/<shard>/<hash>.<ext>`.
///
/// # Safety
/// `handle` must be a live pointer from `quiet_workspace_open`, `bytes` must be
/// valid for reads of `len` bytes, and `ext` must be a valid NUL-terminated UTF-8 string.
#[no_mangle]
pub unsafe extern "C" fn quiet_workspace_save_asset(
    handle: *const QuietWorkspaceHandle,
    bytes: *const u8,
    len: usize,
    ext: *const c_char,
) -> *mut c_char {
    if handle.is_null() {
        return err_json("workspace handle is null");
    }
    if bytes.is_null() || len == 0 {
        return err_json("asset payload cannot be empty");
    }
    let ext_str = match read_c_str(ext) {
        Ok(s) => s,
        Err(e) => return err_json(e),
    };
    let ws = &(*handle).workspace;
    let data = slice::from_raw_parts(bytes, len);
    match ws.save_binary_asset(data, ext_str) {
        Ok(result) => ok_json(result),
        Err(e) => err_json(e.to_string()),
    }
}

/// Dispatches a JSON RPC operation against the workspace.
///
/// # Safety
/// `handle` must be a live pointer from `quiet_workspace_open`, `op` must be a
/// valid NUL-terminated UTF-8 string, and `payload_json` must be null or a valid
/// NUL-terminated UTF-8 string.
#[no_mangle]
pub unsafe extern "C" fn quiet_workspace_call(
    handle: *const QuietWorkspaceHandle,
    op: *const c_char,
    payload_json: *const c_char,
) -> *mut c_char {
    if handle.is_null() {
        return err_json("workspace handle is null");
    }
    let op_str = match read_c_str(op) {
        Ok(s) => s,
        Err(e) => return err_json(e),
    };
    let payload_str = if payload_json.is_null() {
        "{}"
    } else {
        match read_c_str(payload_json) {
            Ok(s) if !s.trim().is_empty() => s,
            Ok(_) => "{}",
            Err(e) => return err_json(e),
        }
    };

    match dispatch(&*handle, op_str, payload_str) {
        Ok(val) => ok_json(val),
        Err(err) => err_json(err),
    }
}

#[derive(Deserialize)]
struct StreamReviewReq {
    mode: ReviewMode,
    #[serde(default = "default_review_limit")]
    limit: usize,
}

fn default_review_limit() -> usize {
    12
}

#[derive(Deserialize)]
struct AddStreamReq {
    content: String,
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    tags: Vec<String>,
    #[serde(default)]
    created_ms: Option<i64>,
}

#[derive(Deserialize)]
struct IdOrPathReq {
    id_or_path: String,
}

#[derive(Deserialize)]
struct SaveDocumentBodyReq {
    id_or_path: String,
    body_markdown: String,
    #[serde(default)]
    new_title: Option<String>,
}

#[derive(Deserialize)]
struct UpdateDocumentReq {
    id_or_path: String,
    #[serde(default)]
    body: Option<String>,
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    tags: Option<Vec<String>>,
    #[serde(default)]
    extra: serde_json::Map<String, Value>,
}

#[derive(Deserialize)]
struct CreatePageReq {
    title: String,
    #[serde(default)]
    parent_id: Option<String>,
    #[serde(default)]
    body: Option<String>,
    #[serde(default)]
    tags: Vec<String>,
}

#[derive(Deserialize)]
struct MovePageReq {
    page_id: String,
    #[serde(default)]
    new_parent_id: Option<String>,
    #[serde(default)]
    new_index: usize,
}

#[derive(Deserialize)]
struct PromoteReq {
    stream_id: String,
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    parent_id: Option<String>,
}

#[derive(Deserialize)]
struct SearchReq {
    query: String,
    #[serde(default = "default_search_limit")]
    limit: usize,
}

fn default_search_limit() -> usize {
    40
}

#[derive(Deserialize)]
struct HeatmapReq {
    scope: ActivityScope,
    #[serde(default)]
    tz_offset_minutes: i32,
    #[serde(default = "default_heatmap_days")]
    days: u32,
}

fn default_heatmap_days() -> u32 {
    quiet_core::activity::DEFAULT_HEATMAP_DAYS
}

#[derive(Deserialize)]
struct AssetRelReq {
    asset_rel: String,
}

#[derive(Deserialize)]
struct ImportSyncPairingReq {
    uri: String,
    #[serde(default)]
    device_name: Option<String>,
    #[serde(default = "default_ios_media_policy")]
    media_policy: MediaSyncPolicy,
}

fn default_ios_media_policy() -> MediaSyncPolicy {
    MediaSyncPolicy::OnDemand
}

fn parse_req<T: for<'de> Deserialize<'de>>(raw: &str) -> Result<T, String> {
    serde_json::from_str(raw).map_err(|e| format!("invalid request payload: {e}"))
}

fn to_val<T: Serialize>(value: T) -> Result<Value, String> {
    serde_json::to_value(value).map_err(|e| e.to_string())
}

#[derive(Deserialize)]
struct ServerUrlReq {
    server_url: String,
}

#[derive(Deserialize)]
struct DeepLinkReq {
    url: String,
}

#[derive(Deserialize)]
struct PrepareOAuthReq {
    redirect_uri: String,
}

#[derive(Deserialize)]
struct CompleteOAuthReq {
    callback_url: String,
}

#[derive(Deserialize)]
struct RecoveryLoginReq {
    handle: String,
    recovery_key: String,
}

#[derive(Deserialize)]
struct RecoveryUnlockReq {
    recovery_key: String,
}

#[derive(Deserialize)]
struct RevokeSessionReq {
    session_id: String,
}

#[derive(Deserialize)]
struct PauseSyncReq {
    paused: bool,
}

#[derive(Deserialize)]
struct IncludeSecretsReq {
    include: bool,
}

#[derive(Deserialize)]
struct SavePrefsReq {
    patch: Map<String, Value>,
}

fn dispatch(handle: &QuietWorkspaceHandle, op: &str, payload: &str) -> Result<Value, String> {
    let ws = &handle.workspace;
    let account = &handle.account;
    match op {
        "stats" => to_val(ws.stats().map_err(|e| e.to_string())?),
        "reindex_all" => {
            let count = ws.reindex_all().map_err(|e| e.to_string())?;
            Ok(json!({ "indexed_count": count }))
        }
        "sync_index" => {
            let (updated, removed) = ws.sync_index_with_disk().map_err(|e| e.to_string())?;
            Ok(json!({ "updated": updated, "removed": removed }))
        }
        "list_stream" => {
            let opts: StreamListOptions = parse_req(payload)?;
            to_val(ws.list_stream(&opts).map_err(|e| e.to_string())?)
        }
        "stream_month_buckets" => to_val(ws.stream_month_buckets().map_err(|e| e.to_string())?),
        "stream_review" => {
            let req: StreamReviewReq = parse_req(payload)?;
            to_val(
                ws.stream_review(req.mode, req.limit)
                    .map_err(|e| e.to_string())?,
            )
        }
        "add_stream_entry" => {
            let req: AddStreamReq = parse_req(payload)?;
            let opts = AddStreamOptions {
                title: req.title,
                tags: req.tags,
                created_ms: req.created_ms,
                ..Default::default()
            };
            to_val(
                ws.add_stream_entry_with_options(&req.content, &opts)
                    .map_err(|e| e.to_string())?,
            )
        }
        "page_tree" => to_val(ws.page_tree().map_err(|e| e.to_string())?),
        "read_document" => {
            let req: IdOrPathReq = parse_req(payload)?;
            to_val(
                ws.read_document(&req.id_or_path)
                    .map_err(|e| e.to_string())?,
            )
        }
        "save_document_body" => {
            let req: SaveDocumentBodyReq = parse_req(payload)?;
            to_val(
                ws.save_document_body(
                    &req.id_or_path,
                    &req.body_markdown,
                    req.new_title.as_deref(),
                )
                .map_err(|e| e.to_string())?,
            )
        }
        "update_document" => {
            let req: UpdateDocumentReq = parse_req(payload)?;
            let opts = UpdateDocumentOptions {
                body: req.body,
                title: req.title,
                tags: req.tags,
                extra: req.extra,
                ..Default::default()
            };
            to_val(
                ws.update_document(&req.id_or_path, &opts)
                    .map_err(|e| e.to_string())?,
            )
        }
        "create_page" => {
            let req: CreatePageReq = parse_req(payload)?;
            let opts = CreatePageOptions {
                title: req.title,
                parent: req.parent_id,
                body: req.body,
                tags: req.tags,
                ..Default::default()
            };
            to_val(
                ws.create_page_with_options(&opts)
                    .map_err(|e| e.to_string())?,
            )
        }
        "move_page" => {
            let req: MovePageReq = parse_req(payload)?;
            to_val(
                ws.move_page(&req.page_id, req.new_parent_id.as_deref(), req.new_index)
                    .map_err(|e| e.to_string())?,
            )
        }
        "delete_document" => {
            let req: IdOrPathReq = parse_req(payload)?;
            to_val(
                ws.delete_document(&req.id_or_path)
                    .map_err(|e| e.to_string())?,
            )
        }
        "promote_stream_to_page" => {
            let req: PromoteReq = parse_req(payload)?;
            to_val(
                ws.promote_stream_to_page(
                    &req.stream_id,
                    req.title.as_deref(),
                    req.parent_id.as_deref(),
                )
                .map_err(|e| e.to_string())?,
            )
        }
        "search" => {
            let req: SearchReq = parse_req(payload)?;
            let started = Instant::now();
            let results = ws
                .search(&req.query, req.limit)
                .map_err(|e| e.to_string())?;
            let elapsed_ms = started.elapsed().as_secs_f64() * 1000.0;
            Ok(json!({
                "results": results,
                "elapsed_ms": elapsed_ms,
            }))
        }
        "activity_heatmap" => {
            let req: HeatmapReq = parse_req(payload)?;
            let now_ms = Utc::now().timestamp_millis();
            to_val(
                ws.activity_heatmap(&req.scope, now_ms, req.tz_offset_minutes, req.days)
                    .map_err(|e| e.to_string())?,
            )
        }
        "query_view_rows" => {
            let spec: ViewQuerySpec = parse_req(payload)?;
            to_val(ws.query_view_rows(&spec).map_err(|e| e.to_string())?)
        }
        "resolve_asset_path" => {
            let req: AssetRelReq = parse_req(payload)?;
            let abs = ws
                .resolve_asset_path(&req.asset_rel)
                .map_err(|e| e.to_string())?;
            Ok(json!({ "abs_path": abs.to_string_lossy() }))
        }
        "ensure_asset_available" => {
            let req: AssetRelReq = parse_req(payload)?;
            let abs = ws
                .ensure_asset_available(&req.asset_rel)
                .map_err(|e| e.to_string())?;
            Ok(json!({ "abs_path": abs.to_string_lossy() }))
        }
        "sync_status" => to_val(ws.sync_status().map_err(|e| e.to_string())?),
        "sync_config" => to_val(ws.sync_config().map_err(|e| e.to_string())?),
        "save_sync_config" => {
            let cfg: S3SyncConfig = parse_req(payload)?;
            let status = ws.save_sync_config(&cfg).map_err(|e| e.to_string())?;
            account.notify_sync_config_changed();
            to_val(status)
        }
        "clear_sync_config" => {
            ws.clear_sync_config().map_err(|e| e.to_string())?;
            account.notify_sync_config_changed();
            Ok(json!({ "cleared": true }))
        }
        "test_sync_connection" => {
            let cfg: S3SyncConfig = parse_req(payload)?;
            ws.test_sync_connection(&cfg).map_err(|e| e.to_string())?;
            Ok(json!({ "reachable": true }))
        }
        "generate_sync_encryption_key" => Ok(json!({ "key": generate_encryption_key() })),
        "export_sync_pairing" => to_val(ws.export_sync_pairing().map_err(|e| e.to_string())?),
        "import_sync_pairing" => {
            let req: ImportSyncPairingReq = parse_req(payload)?;
            let status = ws
                .import_sync_pairing(&req.uri, req.device_name.as_deref(), req.media_policy)
                .map_err(|e| e.to_string())?;
            account.notify_sync_config_changed();
            to_val(status)
        }
        "sync_now" => {
            let opts: SyncOptions = parse_req(payload).unwrap_or_default();
            to_val(ws.sync_now(&opts).map_err(|e| e.to_string())?)
        }
        "list_recent_views" => to_val(ws.list_recent_views().map_err(|e| e.to_string())?),
        "record_recent_view" => {
            let input: RecordRecentViewInput = parse_req(payload)?;
            to_val(ws.record_recent_view(input).map_err(|e| e.to_string())?)
        }
        "clear_recent_views" => {
            ws.clear_recent_views().map_err(|e| e.to_string())?;
            Ok(json!({ "cleared": true }))
        }
        "seed_starter_workspace" => to_val(
            ws.seed_starter_workspace_if_needed()
                .map_err(|e| e.to_string())?,
        ),
        "seed_sample_workspace" => {
            let seeded = sample_seed::seed_sample_workspace(ws).map_err(|e| e.to_string())?;
            Ok(json!({
                "stream_count": seeded.0,
                "page_count": seeded.1,
            }))
        }
        "account_status" => to_val(account.status()),
        "account_connect_server" => {
            let req: ServerUrlReq = parse_req(payload)?;
            to_val(
                account
                    .connect_server(&req.server_url)
                    .map_err(|e| e.to_string())?,
            )
        }
        "account_handle_deep_link" => {
            let req: DeepLinkReq = parse_req(payload)?;
            to_val(
                account
                    .handle_deep_link(&req.url)
                    .map_err(|e| e.to_string())?,
            )
        }
        "account_disconnect_server" => {
            to_val(account.disconnect_server().map_err(|e| e.to_string())?)
        }
        "account_sign_out" => to_val(account.sign_out().map_err(|e| e.to_string())?),
        "account_prepare_external_oauth" => {
            let req: PrepareOAuthReq = parse_req(payload)?;
            to_val(
                account
                    .prepare_external_oauth(&req.redirect_uri)
                    .map_err(|e| e.to_string())?,
            )
        }
        "account_complete_external_oauth" => {
            let req: CompleteOAuthReq = parse_req(payload)?;
            to_val(
                account
                    .complete_external_oauth(&req.callback_url)
                    .map_err(|e| e.to_string())?,
            )
        }
        "account_start_device_sign_in" => {
            to_val(account.start_device_sign_in().map_err(|e| e.to_string())?)
        }
        "account_cancel_device_sign_in" => {
            to_val(account.cancel_device_sign_in().map_err(|e| e.to_string())?)
        }
        "account_login_with_recovery_key" => {
            let req: RecoveryLoginReq = parse_req(payload)?;
            to_val(
                account
                    .login_with_recovery_key(&req.handle, &req.recovery_key)
                    .map_err(|e| e.to_string())?,
            )
        }
        "account_unlock_with_recovery_key" => {
            let req: RecoveryUnlockReq = parse_req(payload)?;
            to_val(
                account
                    .unlock_with_recovery_key(&req.recovery_key)
                    .map_err(|e| e.to_string())?,
            )
        }
        "account_revoke_session" => {
            let req: RevokeSessionReq = parse_req(payload)?;
            to_val(
                account
                    .revoke_session(&req.session_id)
                    .map_err(|e| e.to_string())?,
            )
        }
        "account_refresh_status" => to_val(account.refresh_status().map_err(|e| e.to_string())?),
        "account_set_sync_paused" => {
            let req: PauseSyncReq = parse_req(payload)?;
            to_val(
                account
                    .set_sync_paused(req.paused)
                    .map_err(|e| e.to_string())?,
            )
        }
        "account_set_include_secrets" => {
            let req: IncludeSecretsReq = parse_req(payload)?;
            to_val(
                account
                    .set_include_secrets(req.include)
                    .map_err(|e| e.to_string())?,
            )
        }
        "account_sync_now" => to_val(account.sync_now().map_err(|e| e.to_string())?),
        "account_get_synced_prefs" => account.get_synced_prefs().map_err(|e| e.to_string()),
        "account_save_local_prefs" => {
            let req: SavePrefsReq = parse_req(payload)?;
            account
                .save_local_prefs(req.patch)
                .map_err(|e| e.to_string())
        }
        other => Err(format!("unknown FFI operation: {other}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::ffi::CString;
    use tempfile::tempdir;

    unsafe fn call_json(handle: *const QuietWorkspaceHandle, op: &str, payload: &str) -> Value {
        let c_op = CString::new(op).unwrap();
        let c_payload = CString::new(payload).unwrap();
        let raw = quiet_workspace_call(handle, c_op.as_ptr(), c_payload.as_ptr());
        assert!(!raw.is_null());
        let text = CStr::from_ptr(raw).to_str().unwrap().to_string();
        quiet_string_free(raw);
        serde_json::from_str(&text).unwrap()
    }

    #[test]
    fn ffi_round_trip_stream_pages_search_heatmap_and_assets() {
        let dir = tempdir().unwrap();
        let ws_path = CString::new(dir.path().to_str().unwrap()).unwrap();
        let mut err_ptr: *mut c_char = std::ptr::null_mut();

        unsafe {
            let handle = quiet_workspace_open(ws_path.as_ptr(), &mut err_ptr);
            assert!(!handle.is_null());
            assert!(err_ptr.is_null());

            // First-launch starter seed creates 1 welcome thread entry + 1 Markdown guide page
            let starter = call_json(handle, "seed_starter_workspace", "{}");
            assert_eq!(starter["ok"], true);
            assert_eq!(starter["data"]["seeded"], true);
            assert_eq!(starter["data"]["stream_count"], 1);
            assert_eq!(starter["data"]["page_count"], 1);

            // Second starter seed call is a no-op
            let starter_again = call_json(handle, "seed_starter_workspace", "{}");
            assert_eq!(starter_again["ok"], true);
            assert_eq!(starter_again["data"]["seeded"], false);

            // Seed rich screenshot demo sample data separately
            let seeded = call_json(handle, "seed_sample_workspace", "{}");
            assert_eq!(seeded["ok"], true);
            assert!(seeded["data"]["stream_count"].as_u64().unwrap() >= 10);
            assert!(seeded["data"]["page_count"].as_u64().unwrap() >= 4);

            // Add a thread entry
            let added = call_json(
                handle,
                "add_stream_entry",
                r#"{"content":"在手机上随手记下一段关于日食之影的灵感。","tags":["writing","灵感"]}"#,
            );
            assert_eq!(added["ok"], true);
            let entry_id = added["data"]["id"].as_str().unwrap().to_string();

            // Pinyin initials search via FTS5
            let search = call_json(handle, "search", r#"{"query":"rszy","limit":10}"#);
            assert_eq!(search["ok"], true);
            assert!(!search["data"]["results"].as_array().unwrap().is_empty());

            // Activity heatmap
            let heatmap = call_json(
                handle,
                "activity_heatmap",
                r#"{"scope":{"kind":"stream"},"tz_offset_minutes":480,"days":371}"#,
            );
            assert_eq!(heatmap["ok"], true);
            assert!(heatmap["data"]["total_created"].as_u64().unwrap() >= 10);

            // Binary asset upload (zero base64)
            let png_stub = [0x89u8, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];
            let ext = CString::new("png").unwrap();
            let raw_asset =
                quiet_workspace_save_asset(handle, png_stub.as_ptr(), png_stub.len(), ext.as_ptr());
            let asset_val: Value =
                serde_json::from_str(CStr::from_ptr(raw_asset).to_str().unwrap()).unwrap();
            quiet_string_free(raw_asset);
            assert_eq!(asset_val["ok"], true);
            assert!(asset_val["data"]["rel_path"]
                .as_str()
                .unwrap()
                .starts_with("assets/"));

            // Promote thread entry to page
            let promoted = call_json(
                handle,
                "promote_stream_to_page",
                &format!(r#"{{"stream_id":"{entry_id}","title":"日食灵感"}}"#),
            );
            assert_eq!(promoted["ok"], true);
            assert_eq!(promoted["data"]["kind"], "page");

            // Sync config, pairing URI round-trip & status via FFI
            let st0 = call_json(handle, "sync_status", "{}");
            assert_eq!(st0["ok"], true);
            assert_eq!(st0["data"]["configured"], false);

            let key_res = call_json(handle, "generate_sync_encryption_key", "{}");
            let enc_key = key_res["data"]["key"].as_str().unwrap();
            let saved = call_json(
                handle,
                "save_sync_config",
                &format!(
                    r#"{{"provider":"r2","endpoint":"https://acct.r2.cloudflarestorage.com","region":"auto","bucket":"quiet-ios","prefix":"","force_path_style":true,"access_key_id":"AKIA_IOS","secret_access_key":"SECRET_IOS","encryption_key":"{enc_key}","media_policy":"on_demand","media_cache_max_bytes":1073741824,"device_name":"iPhone","device_id":"ios01","enabled":true,"poll_interval_secs":60}}"#
                ),
            );
            assert_eq!(saved["ok"], true);
            let pairing = call_json(handle, "export_sync_pairing", "{}");
            assert_eq!(pairing["ok"], true);
            assert!(pairing["data"]["uri"]
                .as_str()
                .unwrap()
                .starts_with("quiet-sync://v1/"));

            let cleared = call_json(handle, "clear_sync_config", "{}");
            assert_eq!(cleared["ok"], true);

            // Account starts in pure-local mode and saves/reads portable prefs cleanly.
            let acct0 = call_json(handle, "account_status", "{}");
            assert_eq!(acct0["ok"], true);
            assert_eq!(acct0["data"]["configured"], false);
            assert_eq!(acct0["data"]["serverUrl"], "");

            let saved_prefs = call_json(
                handle,
                "account_save_local_prefs",
                r#"{"patch":{"theme":"dark","feedName":"Jottings"}}"#,
            );
            assert_eq!(saved_prefs["ok"], true);
            assert_eq!(saved_prefs["data"]["theme"], "dark");

            let loaded_prefs = call_json(handle, "account_get_synced_prefs", "{}");
            assert_eq!(loaded_prefs["ok"], true);
            assert_eq!(loaded_prefs["data"]["feedName"], "Jottings");

            quiet_workspace_close(handle);
        }
    }
}
