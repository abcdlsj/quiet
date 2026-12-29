use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::time::Instant;

mod account_commands;
mod default_handler;
#[cfg(target_os = "macos")]
mod macos_window;
mod reminders;
mod updater;

use account_commands::{
    account_cancel_device_sign_in, account_connect_server, account_disconnect_server,
    account_get_synced_prefs, account_login_with_recovery_key, account_refresh_status,
    account_revoke_session, account_save_local_prefs, account_set_include_secrets,
    account_set_sync_paused, account_sign_out, account_start_browser_sign_in,
    account_start_device_sign_in, account_status, account_sync_now,
    account_unlock_with_recovery_key, dispatch_deep_links, extract_deep_link_args,
    subscribe_account_events,
};
use default_handler::DefaultMarkdownStatus;
use quiet_core::account::{resolve_app_account_dir, QuietAccountService};
use updater::{UpdateHandoffPayload, UpdateManager, UpdateStatus};

use quiet_core::external::{
    complete_markdown_path, has_markdown_extension, read_external_document, save_external_document,
    validate_markdown_file,
};
use quiet_core::sync::{
    generate_encryption_key, MediaSyncPolicy, S3SyncConfig, SyncOptions, SyncPairingPayload,
    SyncReport, SyncStatus,
};
use quiet_core::{
    resolve_workspace_dir, ActivityHeatmap, ActivityScope, AddStreamOptions, AssetUploadResult,
    DeleteDocumentResult, DocumentDetail, DocumentRecord, DocumentVersion, DocumentVersionDetail,
    ExternalDocument, ExternalFileWatcher, FollowedExternalFile, MonthBucket, OpenTarget,
    PageTreeNode, PathCompletionResponse, RecentViewEntry, RecordRecentViewInput, ReviewMode,
    SearchResult, StreamListOptions, StreamListResult, UpdateDocumentOptions, ViewQuerySpec,
    Workspace, WorkspaceChangeEvent, WorkspaceStats, WorkspaceWatcher,
};
use serde::Serialize;
use tauri::http::{header, Response, StatusCode};
use tauri::ipc::{InvokeBody, Request};
use tauri::{AppHandle, Emitter, Manager, RunEvent, State, WindowEvent};
use tauri_plugin_clipboard_manager::ClipboardExt;

struct AppState {
    workspace: RwLock<Arc<Workspace>>,
    watcher: Mutex<Option<WorkspaceWatcher>>,
    /// Watches the external (out-of-workspace) file currently shown, if any.
    external_watcher: Mutex<Option<ExternalFileWatcher>>,
    /// Paths handed to the app (argv, macOS "open file" events) that the WebView
    /// has not picked up yet. Drained by `take_pending_open_paths`, so a path is
    /// opened exactly once whether it arrives before or after the UI listens.
    pending_open: Mutex<Vec<String>>,
    account: Arc<QuietAccountService>,
    updater: Arc<UpdateManager>,
    shutdown_flag: Arc<AtomicBool>,
    auto_sync_busy: Arc<Mutex<()>>,
    started_at: Instant,
}

const OPEN_PATHS_PENDING_EVENT: &str = "open-paths-pending";
const EXTERNAL_FILE_CHANGED_EVENT: &str = "external-file-changed";
const DRAG_DROP_HOVER_EVENT: &str = "drag-drop-hover";
const PATH_COMPLETION_LIMIT: usize = 40;

impl AppState {
    fn current_workspace(&self) -> Arc<Workspace> {
        Arc::clone(&self.workspace.read().expect("workspace lock poisoned"))
    }
}

#[derive(Serialize)]
struct WorkspaceInfoResponse {
    stats: WorkspaceStats,
    startup_ms: f64,
    bench_mode: bool,
    verify_mode: bool,
}

#[derive(Serialize)]
struct SearchResponse {
    results: Vec<SearchResult>,
    elapsed_ms: f64,
}

#[derive(Serialize)]
struct ClipboardFileAsset {
    rel_path: String,
    name: String,
    byte_size: u64,
    ext: String,
    is_image: bool,
}

#[tauri::command]
async fn get_workspace_info(state: State<'_, AppState>) -> Result<WorkspaceInfoResponse, String> {
    let ws = state.current_workspace();
    let started_at = state.started_at;
    let bench_mode = std::env::var_os("QUIET_BENCH_REPORT").is_some();
    let verify_mode = std::env::var_os("QUIET_VERIFY_DIR").is_some();
    tauri::async_runtime::spawn_blocking(move || {
        let stats = ws.stats().map_err(|e| e.to_string())?;
        Ok(WorkspaceInfoResponse {
            stats,
            startup_ms: started_at.elapsed().as_secs_f64() * 1000.0,
            bench_mode,
            verify_mode,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Opt-in macOS verification helper (strictly inert unless `QUIET_VERIFY_DIR` is set).
#[tauri::command]
async fn verify_m2_action(
    app: AppHandle,
    state: State<'_, AppState>,
    action: String,
    payload: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let Some(verify_dir) = std::env::var_os("QUIET_VERIFY_DIR") else {
        return Err("QUIET_VERIFY_DIR is not enabled".to_string());
    };
    let verify_dir = PathBuf::from(verify_dir);
    fs::create_dir_all(&verify_dir).map_err(|e| e.to_string())?;

    match action.as_str() {
        "screenshot" => {
            let name = payload["name"].as_str().unwrap_or("capture").to_string();
            let out_path = verify_dir.join(format!("{name}.png"));
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.show();
                let _ = win.set_focus();
            }
            let pid = std::process::id();
            let out_clone = out_path.clone();
            let captured = tauri::async_runtime::spawn_blocking(move || {
                std::thread::sleep(std::time::Duration::from_millis(250));
                capture_macos_window(pid, &out_clone)
            })
            .await
            .map_err(|e| e.to_string())??;
            Ok(serde_json::json!({
                "path": out_path.to_string_lossy(),
                "captured": captured
            }))
        }
        "run_cli_upsert_view" => {
            let cli_bin = std::env::var("QUIET_VERIFY_CLI_BIN")
                .map_err(|_| "QUIET_VERIFY_CLI_BIN not set".to_string())?;
            let ws_root = state.current_workspace().root().to_path_buf();
            let target = payload["target"].as_str().unwrap_or_default().to_string();
            let view_id = payload["view_id"].as_str().unwrap_or_default().to_string();
            let yaml = payload["yaml"].as_str().unwrap_or_default().to_string();

            let stdout = tauri::async_runtime::spawn_blocking(move || {
                use std::io::Write;
                use std::process::{Command, Stdio};
                let mut child = Command::new(&cli_bin)
                    .args([
                        "--workspace",
                        ws_root.to_string_lossy().as_ref(),
                        "upsert-view",
                        &target,
                        "--view-id",
                        &view_id,
                    ])
                    .stdin(Stdio::piped())
                    .stdout(Stdio::piped())
                    .stderr(Stdio::piped())
                    .spawn()
                    .map_err(|e| e.to_string())?;
                if let Some(stdin) = child.stdin.as_mut() {
                    stdin
                        .write_all(yaml.as_bytes())
                        .map_err(|e| e.to_string())?;
                }
                let output = child.wait_with_output().map_err(|e| e.to_string())?;
                if !output.status.success() {
                    return Err(String::from_utf8_lossy(&output.stderr).into_owned());
                }
                Ok::<String, String>(String::from_utf8_lossy(&output.stdout).into_owned())
            })
            .await
            .map_err(|e| e.to_string())??;

            Ok(serde_json::json!({ "stdout": stdout }))
        }
        "finish" => {
            let report_path = verify_dir.join("verify-report.json");
            let text = serde_json::to_string_pretty(&payload).map_err(|e| e.to_string())?;
            fs::write(&report_path, text).map_err(|e| e.to_string())?;
            app.exit(0);
            Ok(serde_json::json!({ "report": report_path.to_string_lossy() }))
        }
        other => Err(format!("unknown verify action: {other}")),
    }
}

#[cfg(target_os = "macos")]
fn capture_macos_window(pid: u32, out_path: &Path) -> Result<bool, String> {
    use std::process::Command;

    let swift_script = format!(
        "import CoreGraphics\n\
         if let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] {{\n\
           for w in list {{\n\
             if let owner = w[kCGWindowOwnerPID as String] as? Int, owner == {pid},\n\
                let layer = w[kCGWindowLayer as String] as? Int, layer == 0,\n\
                let wid = w[kCGWindowNumber as String] as? Int {{\n\
               print(wid)\n\
               break\n\
             }}\n\
           }}\n\
         }}"
    );

    let wid_out = Command::new("swift")
        .args(["-e", &swift_script])
        .output()
        .map_err(|e| e.to_string())?;
    let wid = String::from_utf8_lossy(&wid_out.stdout).trim().to_string();
    if wid.is_empty() {
        return Ok(false);
    }

    let status = Command::new("screencapture")
        .args(["-x", "-o", "-l", &wid, out_path.to_string_lossy().as_ref()])
        .status()
        .map_err(|e| e.to_string())?;
    Ok(status.success() && out_path.is_file())
}

#[cfg(not(target_os = "macos"))]
fn capture_macos_window(_pid: u32, _out_path: &Path) -> Result<bool, String> {
    Ok(false)
}

#[tauri::command]
fn report_bench_metrics(app: AppHandle, report: serde_json::Value) -> Result<(), String> {
    if let Some(path) = std::env::var_os("QUIET_BENCH_REPORT") {
        let mut final_report = report;
        // Measure real resident-window warm re-show latency on macOS (hide -> show + focus).
        if let Some(win) = app.get_webview_window("main") {
            let mut samples = Vec::with_capacity(5);
            for _ in 0..5 {
                let _ = win.hide();
                std::thread::sleep(std::time::Duration::from_millis(40));
                let t0 = Instant::now();
                let _ = win.show();
                let _ = win.set_focus();
                samples.push(t0.elapsed().as_secs_f64() * 1000.0);
            }
            samples.sort_by(|a, b| a.total_cmp(b));
            let avg = samples.iter().sum::<f64>() / samples.len() as f64;
            if let Some(obj) = final_report.as_object_mut() {
                obj.insert(
                    "warm_reshow_p50_ms".to_string(),
                    serde_json::json!((samples[2] * 1000.0).round() / 1000.0),
                );
                obj.insert(
                    "warm_reshow_avg_ms".to_string(),
                    serde_json::json!((avg * 1000.0).round() / 1000.0),
                );
                obj.insert(
                    "warm_reshow_min_ms".to_string(),
                    serde_json::json!((samples[0] * 1000.0).round() / 1000.0),
                );
                obj.insert(
                    "warm_reshow_max_ms".to_string(),
                    serde_json::json!((samples[4] * 1000.0).round() / 1000.0),
                );
            }
        }
        let payload = serde_json::to_string_pretty(&final_report).map_err(|e| e.to_string())?;
        fs::write(path, payload).map_err(|e| e.to_string())?;
        app.exit(0);
    }
    Ok(())
}

#[tauri::command]
async fn list_stream(
    state: State<'_, AppState>,
    options: Option<StreamListOptions>,
) -> Result<StreamListResult, String> {
    let ws = state.current_workspace();
    let opts = options.unwrap_or_default();
    tauri::async_runtime::spawn_blocking(move || ws.list_stream(&opts).map_err(|e| e.to_string()))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn get_stream_months(state: State<'_, AppState>) -> Result<Vec<MonthBucket>, String> {
    let ws = state.current_workspace();
    tauri::async_runtime::spawn_blocking(move || {
        ws.stream_month_buckets().map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn get_stream_review(
    state: State<'_, AppState>,
    mode: ReviewMode,
    limit: Option<usize>,
) -> Result<Vec<DocumentRecord>, String> {
    let ws = state.current_workspace();
    let lim = limit.unwrap_or(12);
    tauri::async_runtime::spawn_blocking(move || {
        ws.stream_review(mode, lim).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn get_page_tree(state: State<'_, AppState>) -> Result<Vec<PageTreeNode>, String> {
    let ws = state.current_workspace();
    tauri::async_runtime::spawn_blocking(move || ws.page_tree().map_err(|e| e.to_string()))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn read_document(
    state: State<'_, AppState>,
    id_or_path: String,
) -> Result<DocumentDetail, String> {
    let ws = state.current_workspace();
    tauri::async_runtime::spawn_blocking(move || {
        ws.read_document(&id_or_path).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn add_stream_entry(
    state: State<'_, AppState>,
    content: String,
    tags: Option<Vec<String>>,
    title: Option<String>,
) -> Result<DocumentRecord, String> {
    let ws = state.current_workspace();
    let opts = AddStreamOptions {
        tags: tags.unwrap_or_default(),
        title,
        ..Default::default()
    };
    tauri::async_runtime::spawn_blocking(move || {
        ws.add_stream_entry_with_options(&content, &opts)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn search_documents(
    state: State<'_, AppState>,
    query: String,
    limit: Option<usize>,
) -> Result<SearchResponse, String> {
    let ws = state.current_workspace();
    let lim = limit.unwrap_or(30);
    tauri::async_runtime::spawn_blocking(move || {
        let start = Instant::now();
        let results = ws.search(&query, lim).map_err(|e| e.to_string())?;
        let elapsed_ms = start.elapsed().as_secs_f64() * 1000.0;
        Ok(SearchResponse {
            results,
            elapsed_ms,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn save_document(
    state: State<'_, AppState>,
    id_or_path: String,
    body_markdown: String,
    title: Option<String>,
) -> Result<DocumentRecord, String> {
    let ws = state.current_workspace();
    tauri::async_runtime::spawn_blocking(move || {
        ws.save_document_body(&id_or_path, &body_markdown, title.as_deref())
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn list_document_versions(
    state: State<'_, AppState>,
    doc_id: String,
) -> Result<Vec<DocumentVersion>, String> {
    let ws = state.current_workspace();
    tauri::async_runtime::spawn_blocking(move || {
        ws.list_document_versions(&doc_id)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn read_document_version(
    state: State<'_, AppState>,
    doc_id: String,
    version_id: String,
) -> Result<DocumentVersionDetail, String> {
    let ws = state.current_workspace();
    tauri::async_runtime::spawn_blocking(move || {
        ws.read_document_version(&doc_id, &version_id)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn restore_document_version(
    state: State<'_, AppState>,
    doc_id: String,
    version_id: String,
) -> Result<DocumentDetail, String> {
    let ws = state.current_workspace();
    tauri::async_runtime::spawn_blocking(move || {
        let restored = ws
            .restore_document_version(&doc_id, &version_id)
            .map_err(|e| e.to_string())?;
        ws.read_document(&restored.id).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Sets or clears (`null`) extra frontmatter properties, e.g. per-page display
/// settings from the page options menu. The body and `updated_at` are kept.
#[tauri::command]
async fn set_document_properties(
    state: State<'_, AppState>,
    id_or_path: String,
    fields: serde_json::Map<String, serde_json::Value>,
) -> Result<DocumentRecord, String> {
    let ws = state.current_workspace();
    tauri::async_runtime::spawn_blocking(move || {
        ws.set_document_properties(&id_or_path, &fields)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Zero-base64 binary image upload over Tauri v2 raw IPC (`DESIGN.md` §8.1).
/// Computes BLAKE3 and writes to `assets/<shard>/<hash>.<ext>` on a background thread.
#[tauri::command]
async fn upload_image_asset(
    request: Request<'_>,
    state: State<'_, AppState>,
) -> Result<AssetUploadResult, String> {
    let ext = request
        .headers()
        .get("x-quiet-ext")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("png")
        .to_string();

    let preserve_original = request
        .headers()
        .get("x-quiet-original")
        .and_then(|v| v.to_str().ok())
        .map(|v| matches!(v.trim(), "1" | "true" | "TRUE"))
        .unwrap_or(false);

    let bytes = match request.body() {
        InvokeBody::Raw(raw) => raw.clone(),
        InvokeBody::Json(_) => {
            return Err("upload_image_asset expects raw binary IPC body".to_string())
        }
    };

    let ws = state.current_workspace();
    tauri::async_runtime::spawn_blocking(move || {
        let (final_bytes, final_ext) = if preserve_original {
            (bytes, ext)
        } else {
            maybe_compress_image_bytes(&bytes, &ext).unwrap_or((bytes, ext))
        };
        ws.save_binary_asset(&final_bytes, &final_ext)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

fn encode_rgba_to_png(rgba: &[u8], width: u32, height: u32) -> Result<Vec<u8>, String> {
    if width == 0 || height == 0 {
        return Err("clipboard image has zero dimensions".to_string());
    }
    let expected = (width as usize)
        .checked_mul(height as usize)
        .and_then(|n| n.checked_mul(4))
        .ok_or_else(|| "clipboard image dimensions overflow".to_string())?;
    if rgba.len() != expected {
        return Err(format!(
            "clipboard image buffer size mismatch: got {}, expected {}",
            rgba.len(),
            expected
        ));
    }
    let mut out = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut out, width, height);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        let mut writer = encoder
            .write_header()
            .map_err(|e| format!("failed to write png header: {e}"))?;
        writer
            .write_image_data(rgba)
            .map_err(|e| format!("failed to write png data: {e}"))?;
    }
    Ok(out)
}

fn is_image_extension(ext: &str) -> bool {
    matches!(
        ext.to_ascii_lowercase().as_str(),
        "png" | "jpg" | "jpeg" | "webp" | "gif" | "svg" | "avif" | "heic" | "heif" | "bmp" | "tif" | "tiff" | "ico"
    )
}

#[cfg(target_os = "macos")]
fn read_macos_clipboard_file_paths() -> Vec<PathBuf> {
    use std::process::Command;

    // Reads file URLs copied in Finder (supports single or multi-file selection).
    // Returns empty when the clipboard holds plain text, screenshots, etc.
    let swift_script = r#"import AppKit
let pb = NSPasteboard.general
if let urls = pb.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL] {
    for u in urls where u.isFileURL {
        print(u.path)
    }
}"#;
    let Ok(output) = Command::new("swift").args(["-e", swift_script]).output() else {
        return Vec::new();
    };
    if !output.status.success() {
        return Vec::new();
    }
    String::from_utf8_lossy(&output.stdout)
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .map(PathBuf::from)
        .collect()
}

#[cfg(target_os = "windows")]
const WINDOWS_CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[cfg(target_os = "windows")]
fn read_clipboard_file_paths() -> Vec<PathBuf> {
    use std::os::windows::process::CommandExt;
    use std::process::Command;

    let script = r#"[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
if ([System.Windows.Forms.Clipboard]::ContainsFileDropList()) {
    foreach ($f in [System.Windows.Forms.Clipboard]::GetFileDropList()) {
        [Console]::Out.WriteLine($f)
    }
}"#;
    let Ok(output) = Command::new("powershell")
        .args(["-NoProfile", "-NonInteractive", "-STA", "-Command", script])
        .creation_flags(WINDOWS_CREATE_NO_WINDOW)
        .output()
    else {
        return Vec::new();
    };
    if !output.status.success() {
        return Vec::new();
    }
    String::from_utf8_lossy(&output.stdout)
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .map(PathBuf::from)
        .collect()
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn read_clipboard_file_paths() -> Vec<PathBuf> {
    Vec::new()
}

/// Reads file URLs from the native OS clipboard (e.g. Finder Cmd+C / Explorer Ctrl+C on files),
/// persists regular files into `assets/`, and returns metadata for WYSIWYG insertion.
#[tauri::command]
async fn paste_clipboard_files(
    state: State<'_, AppState>,
    preserve_original: Option<bool>,
) -> Result<Vec<ClipboardFileAsset>, String> {
    let ws = state.current_workspace();
    let keep_original = preserve_original.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || {
        #[cfg(target_os = "macos")]
        let paths = read_macos_clipboard_file_paths();
        #[cfg(not(target_os = "macos"))]
        let paths = read_clipboard_file_paths();
        let mut results = Vec::new();
        for path in paths {
            let Ok(meta) = fs::metadata(&path) else {
                continue;
            };
            if !meta.is_file() || meta.len() == 0 {
                continue;
            }
            // Guard against accidentally copying multi-hundred-MB archives into notes.
            if meta.len() > 200 * 1024 * 1024 {
                return Err(format!(
                    "File '{}' exceeds 200 MB attachment limit",
                    path.file_name().and_then(|n| n.to_str()).unwrap_or("file")
                ));
            }
            let name = path
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("attachment")
                .to_string();
            let orig_ext = path
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or("bin")
                .to_ascii_lowercase();
            let (bytes, ext, final_name) =
                maybe_compress_video_file(&path, &orig_ext, &name).unwrap_or_else(|| {
                    let raw = fs::read(&path).unwrap_or_default();
                    if !keep_original && is_image_extension(&orig_ext) {
                        if let Some((compressed, new_ext)) =
                            maybe_compress_image_bytes(&raw, &orig_ext)
                        {
                            let stem = Path::new(&name)
                                .file_stem()
                                .and_then(|s| s.to_str())
                                .unwrap_or("image");
                            return (compressed, new_ext.clone(), format!("{stem}.{new_ext}"));
                        }
                    }
                    (raw, orig_ext.clone(), name.clone())
                });
            if bytes.is_empty() {
                continue;
            }
            let uploaded = ws
                .save_binary_asset(&bytes, &ext)
                .map_err(|e| e.to_string())?;
            results.push(ClipboardFileAsset {
                rel_path: uploaded.rel_path,
                name: final_name,
                byte_size: uploaded.byte_size,
                is_image: is_image_extension(&ext),
                ext,
            });
        }
        Ok(results)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Opens a stored workspace asset (`assets/...`) in the OS default app, or
/// reveals it in Finder when `reveal` is true.
#[tauri::command]
async fn open_asset_file(
    state: State<'_, AppState>,
    rel_path: String,
    reveal: Option<bool>,
) -> Result<(), String> {
    let ws = state.current_workspace();
    let should_reveal = reveal.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || {
        let abs = ws
            .resolve_asset_path(&rel_path)
            .map_err(|e| e.to_string())?;
        if !abs.is_file() {
            return Err(format!("Attachment not found: {rel_path}"));
        }
        #[cfg(target_os = "macos")]
        {
            use std::process::Command;
            let mut cmd = Command::new("open");
            if should_reveal {
                cmd.arg("-R");
            }
            let status = cmd.arg(&abs).status().map_err(|e| e.to_string())?;
            if !status.success() {
                return Err(format!("Failed to open attachment: {rel_path}"));
            }
            Ok(())
        }
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            use std::process::Command;
            if should_reveal {
                Command::new("explorer")
                    .arg(format!("/select,{}", abs.display()))
                    .spawn()
                    .map_err(|e| e.to_string())?;
            } else {
                let status = Command::new("cmd")
                    .args(["/C", "start", ""])
                    .arg(&abs)
                    .creation_flags(WINDOWS_CREATE_NO_WINDOW)
                    .status()
                    .map_err(|e| e.to_string())?;
                if !status.success() {
                    return Err(format!("Failed to open attachment: {rel_path}"));
                }
            }
            Ok(())
        }
        #[cfg(not(any(target_os = "macos", target_os = "windows")))]
        {
            let _ = should_reveal;
            Err("Opening local attachments is currently supported on macOS and Windows".to_string())
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Reads an image directly from the native OS clipboard (handling macOS screenshots,
/// TIFF pasteboard items, and images WKWebView omits from DOM `clipboardData`),
/// encodes it to lossless PNG, and writes it to `assets/<shard>/<hash>.png`.
#[tauri::command]
async fn paste_clipboard_image(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Option<AssetUploadResult>, String> {
    let img = match app.clipboard().read_image() {
        Ok(img) => img,
        Err(_) => return Ok(None),
    };
    let width = img.width();
    let height = img.height();
    let rgba = img.rgba().to_vec();
    let ws = state.current_workspace();

    tauri::async_runtime::spawn_blocking(move || {
        let png_bytes = encode_rgba_to_png(&rgba, width, height)?;
        ws.save_binary_asset(&png_bytes, "png")
            .map(Some)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn create_page(
    state: State<'_, AppState>,
    title: String,
    parent_id: Option<String>,
) -> Result<DocumentRecord, String> {
    let ws = state.current_workspace();
    tauri::async_runtime::spawn_blocking(move || {
        ws.create_page(&title, parent_id.as_deref())
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn move_page(
    state: State<'_, AppState>,
    page_id: String,
    new_parent_id: Option<String>,
    new_index: usize,
) -> Result<Vec<PageTreeNode>, String> {
    let ws = state.current_workspace();
    tauri::async_runtime::spawn_blocking(move || {
        ws.move_page(&page_id, new_parent_id.as_deref(), new_index)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn promote_stream_to_page(
    state: State<'_, AppState>,
    stream_id: String,
    title: Option<String>,
    parent_id: Option<String>,
) -> Result<DocumentRecord, String> {
    let ws = state.current_workspace();
    tauri::async_runtime::spawn_blocking(move || {
        ws.promote_stream_to_page(&stream_id, title.as_deref(), parent_id.as_deref())
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn delete_document(
    state: State<'_, AppState>,
    id_or_path: String,
) -> Result<DeleteDocumentResult, String> {
    let ws = state.current_workspace();
    tauri::async_runtime::spawn_blocking(move || {
        ws.delete_document(&id_or_path).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn update_document_timestamps(
    state: State<'_, AppState>,
    id_or_path: String,
    created_ms: Option<i64>,
    updated_ms: Option<i64>,
) -> Result<DocumentRecord, String> {
    let ws = state.current_workspace();
    tauri::async_runtime::spawn_blocking(move || {
        ws.update_document(
            &id_or_path,
            &UpdateDocumentOptions {
                created_ms,
                updated_ms,
                ..Default::default()
            },
        )
        .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn set_page_favorite(
    state: State<'_, AppState>,
    id_or_path: String,
    favorite: bool,
    favorite_order: Option<i64>,
) -> Result<DocumentRecord, String> {
    let ws = state.current_workspace();
    tauri::async_runtime::spawn_blocking(move || {
        let mut extra = serde_json::Map::new();
        if favorite {
            extra.insert("favorite".to_string(), serde_json::Value::Bool(true));
            if let Some(order) = favorite_order {
                extra.insert("favorite_order".to_string(), serde_json::Value::from(order));
            }
        } else {
            extra.insert("favorite".to_string(), serde_json::Value::Null);
            extra.insert("favorite_order".to_string(), serde_json::Value::Null);
        }
        ws.update_document(
            &id_or_path,
            &UpdateDocumentOptions {
                extra,
                ..Default::default()
            },
        )
        .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn reorder_favorites(
    state: State<'_, AppState>,
    ordered_ids: Vec<String>,
) -> Result<Vec<PageTreeNode>, String> {
    let ws = state.current_workspace();
    tauri::async_runtime::spawn_blocking(move || {
        ws.reorder_favorites(&ordered_ids)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn list_tags(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    let ws = state.current_workspace();
    tauri::async_runtime::spawn_blocking(move || ws.list_tags().map_err(|e| e.to_string()))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn list_reminders(
    state: State<'_, AppState>,
    include_done: Option<bool>,
    due_only: Option<bool>,
) -> Result<Vec<quiet_core::ReminderItem>, String> {
    let ws = state.current_workspace();
    let include_done = include_done.unwrap_or(false);
    let cutoff = if due_only.unwrap_or(false) {
        Some(
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_millis() as i64)
                .unwrap_or(0),
        )
    } else {
        None
    };
    tauri::async_runtime::spawn_blocking(move || {
        ws.list_reminders(include_done, cutoff)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn query_view(
    state: State<'_, AppState>,
    spec: ViewQuerySpec,
) -> Result<Vec<serde_json::Map<String, serde_json::Value>>, String> {
    let ws = state.current_workspace();
    tauri::async_runtime::spawn_blocking(move || {
        ws.query_view_rows(&spec).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Per-day activity for a collection (the stream, or a container page's
/// subtree). "Today" is taken from the host clock; the WebView only supplies its
/// local UTC offset so day boundaries match the user's calendar.
#[tauri::command]
async fn get_activity_heatmap(
    state: State<'_, AppState>,
    scope: ActivityScope,
    tz_offset_minutes: i32,
    days: Option<u32>,
) -> Result<ActivityHeatmap, String> {
    let ws = state.current_workspace();
    let now_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or_default();
    let days = days.unwrap_or(quiet_core::activity::DEFAULT_HEATMAP_DAYS);
    tauri::async_runtime::spawn_blocking(move || {
        ws.activity_heatmap(&scope, now_ms, tz_offset_minutes, days)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn reindex_workspace(state: State<'_, AppState>) -> Result<usize, String> {
    let ws = state.current_workspace();
    tauri::async_runtime::spawn_blocking(move || ws.reindex_all().map_err(|e| e.to_string()))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn switch_workspace(
    app: AppHandle,
    state: State<'_, AppState>,
    path: String,
) -> Result<WorkspaceStats, String> {
    let expanded = expand_tilde(&path);
    let new_ws = tauri::async_runtime::spawn_blocking(move || {
        let ws = Arc::new(Workspace::open(&expanded).map_err(|e| e.to_string())?);
        if ws.index_is_empty().unwrap_or(false) {
            let _ = ws.reindex_all();
        }
        Ok::<Arc<Workspace>, String>(ws)
    })
    .await
    .map_err(|e| e.to_string())??;

    let new_watcher = start_watcher(app.clone(), Arc::clone(&new_ws)).map_err(|e| e.to_string())?;
    {
        let mut ws_lock = state.workspace.write().expect("workspace lock poisoned");
        *ws_lock = Arc::clone(&new_ws);
    }
    {
        let mut watcher_lock = state.watcher.lock().expect("watcher lock poisoned");
        *watcher_lock = Some(new_watcher);
    }
    state
        .account
        .set_workspace_state_dir(new_ws.state_dir().to_path_buf());

    spawn_background_reconcile(app, Arc::clone(&new_ws));

    tauri::async_runtime::spawn_blocking(move || new_ws.stats().map_err(|e| e.to_string()))
        .await
        .map_err(|e| e.to_string())?
}

/// Validates a user-supplied Markdown path and decides where it opens.
/// Relative paths resolve against the workspace root.
#[tauri::command]
async fn resolve_open_path(state: State<'_, AppState>, path: String) -> Result<OpenTarget, String> {
    let ws = state.current_workspace();
    tauri::async_runtime::spawn_blocking(move || {
        let canonical = validate_markdown_file(&path, ws.root()).map_err(|e| e.to_string())?;
        ws.resolve_open_target(&canonical)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Re-validates an external path at every command: only regular Markdown files
/// outside the workspace's indexed folders are read or written this way.
fn checked_external_path(ws: &Workspace, path: &str) -> Result<PathBuf, String> {
    let canonical = validate_markdown_file(path, ws.root()).map_err(|e| e.to_string())?;
    match ws.resolve_open_target(&canonical) {
        Ok(OpenTarget::External { .. }) => Ok(canonical),
        Ok(OpenTarget::Workspace { .. }) => Err(format!(
            "{} belongs to the workspace; open it as a page",
            canonical.display()
        )),
        Err(e) => Err(e.to_string()),
    }
}

/// Reads an external Markdown file and starts watching it for outside edits.
#[tauri::command]
async fn read_external_file(
    app: AppHandle,
    state: State<'_, AppState>,
    path: String,
) -> Result<ExternalDocument, String> {
    let ws = state.current_workspace();
    let (canonical, doc) = tauri::async_runtime::spawn_blocking(move || {
        let canonical = checked_external_path(&ws, &path)?;
        let doc = read_external_document(&canonical).map_err(|e| e.to_string())?;
        Ok::<_, String>((canonical, doc))
    })
    .await
    .map_err(|e| e.to_string())??;

    let mut guard = state
        .external_watcher
        .lock()
        .expect("external watcher lock poisoned");
    match guard.as_ref() {
        Some(w) if w.path() == canonical => w.note_content_hash(&doc.content_hash),
        _ => {
            let emitter = app.clone();
            // A watcher is a convenience: if it can't start, the file still opens.
            *guard = ExternalFileWatcher::start(canonical, doc.content_hash.clone(), move |p| {
                let _ = emitter.emit(
                    EXTERNAL_FILE_CHANGED_EVENT,
                    serde_json::json!({ "path": p.to_string_lossy() }),
                );
            })
            .ok();
        }
    }
    Ok(doc)
}

/// Writes a new body to an external Markdown file in place (frontmatter kept).
#[tauri::command]
async fn save_external_file(
    state: State<'_, AppState>,
    path: String,
    body_markdown: String,
) -> Result<ExternalDocument, String> {
    let ws = state.current_workspace();
    let canonical = tauri::async_runtime::spawn_blocking(move || checked_external_path(&ws, &path))
        .await
        .map_err(|e| e.to_string())??;
    // Saves are small and serialized with watcher hash bookkeeping under the lock.
    let guard = state
        .external_watcher
        .lock()
        .expect("external watcher lock poisoned");
    save_external_document(&canonical, &body_markdown, guard.as_ref()).map_err(|e| e.to_string())
}

/// Stops watching the external file (the external view was closed).
#[tauri::command]
fn close_external_file(state: State<'_, AppState>) {
    state
        .external_watcher
        .lock()
        .expect("external watcher lock poisoned")
        .take();
}

/// Cmd+K path completion: directories and Markdown files for the typed prefix.
#[tauri::command]
async fn complete_path(
    state: State<'_, AppState>,
    query: String,
    limit: Option<usize>,
) -> Result<PathCompletionResponse, String> {
    let ws = state.current_workspace();
    let limit = limit.unwrap_or(PATH_COMPLETION_LIMIT).min(200);
    tauri::async_runtime::spawn_blocking(move || complete_markdown_path(&query, ws.root(), limit))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn take_pending_open_paths(state: State<'_, AppState>) -> Vec<String> {
    std::mem::take(&mut *state.pending_open.lock().expect("pending lock poisoned"))
}

#[tauri::command]
async fn list_recent_views(state: State<'_, AppState>) -> Result<Vec<RecentViewEntry>, String> {
    let ws = state.current_workspace();
    tauri::async_runtime::spawn_blocking(move || ws.list_recent_views().map_err(|e| e.to_string()))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn record_recent_view(
    state: State<'_, AppState>,
    entry: RecordRecentViewInput,
) -> Result<Vec<RecentViewEntry>, String> {
    let ws = state.current_workspace();
    tauri::async_runtime::spawn_blocking(move || {
        ws.record_recent_view(entry).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn clear_recent_views(state: State<'_, AppState>) -> Result<(), String> {
    let ws = state.current_workspace();
    tauri::async_runtime::spawn_blocking(move || ws.clear_recent_views().map_err(|e| e.to_string()))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn list_followed_files(
    state: State<'_, AppState>,
) -> Result<Vec<FollowedExternalFile>, String> {
    let ws = state.current_workspace();
    tauri::async_runtime::spawn_blocking(move || {
        ws.list_followed_files().map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn follow_external_file(
    state: State<'_, AppState>,
    path: String,
) -> Result<Vec<FollowedExternalFile>, String> {
    let ws = state.current_workspace();
    tauri::async_runtime::spawn_blocking(move || {
        let canonical = checked_external_path(&ws, &path)?;
        ws.follow_external_file(&canonical)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn unfollow_external_file(
    state: State<'_, AppState>,
    path: String,
) -> Result<Vec<FollowedExternalFile>, String> {
    let ws = state.current_workspace();
    tauri::async_runtime::spawn_blocking(move || {
        ws.unfollow_external_file(&path).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Copies an external Markdown file into `pages/Inbox/`, leaving the source untouched.
#[tauri::command]
async fn import_external_to_inbox(
    state: State<'_, AppState>,
    path: String,
) -> Result<DocumentRecord, String> {
    let ws = state.current_workspace();
    tauri::async_runtime::spawn_blocking(move || {
        let canonical = checked_external_path(&ws, &path)?;
        ws.import_external_to_inbox(&canonical)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Opens a native Markdown file picker dialog (macOS). Returns `None` if cancelled.
#[tauri::command]
async fn pick_markdown_file() -> Result<Option<String>, String> {
    #[cfg(target_os = "macos")]
    {
        tauri::async_runtime::spawn_blocking(|| {
            use std::process::Command;
            let script = r#"POSIX path of (choose file of type {"md", "markdown", "net.daringfireball.markdown", "public.markdown"} with prompt "Open Markdown file")"#;
            let output = Command::new("osascript")
                .args(["-e", script])
                .output()
                .map_err(|e| e.to_string())?;
            if output.status.success() {
                let path = String::from_utf8_lossy(&output.stdout).trim().to_string();
                if path.is_empty() {
                    Ok(None)
                } else {
                    Ok(Some(path))
                }
            } else {
                let stderr = String::from_utf8_lossy(&output.stderr);
                if stderr.contains("-128") || stderr.contains("User canceled") {
                    Ok(None)
                } else {
                    Err(stderr.trim().to_string())
                }
            }
        })
        .await
        .map_err(|e| e.to_string())?
    }
    #[cfg(target_os = "windows")]
    {
        tauri::async_runtime::spawn_blocking(|| {
            use std::os::windows::process::CommandExt;
            use std::process::Command;
            let script = r#"[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
$dlg = New-Object System.Windows.Forms.OpenFileDialog
$dlg.Title = 'Open Markdown file'
$dlg.Filter = 'Markdown files (*.md;*.markdown)|*.md;*.markdown|All files (*.*)|*.*'
if ($dlg.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
    [Console]::Out.WriteLine($dlg.FileName)
}"#;
            let output = Command::new("powershell")
                .args(["-NoProfile", "-NonInteractive", "-STA", "-Command", script])
                .creation_flags(WINDOWS_CREATE_NO_WINDOW)
                .output()
                .map_err(|e| e.to_string())?;
            if output.status.success() {
                let path = String::from_utf8_lossy(&output.stdout).trim().to_string();
                if path.is_empty() {
                    Ok(None)
                } else {
                    Ok(Some(path))
                }
            } else {
                let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
                Err(if stderr.is_empty() {
                    "Failed to open Windows file picker".to_string()
                } else {
                    stderr
                })
            }
        })
        .await
        .map_err(|e| e.to_string())?
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        Err(
            "Open file dialog is only supported on macOS and Windows. Use Ctrl+K to open a file by path."
                .to_string(),
        )
    }
}

/// Opens a native save-file dialog and writes UTF-8 export content to the chosen path.
/// Returns `Ok(None)` when the user cancels the dialog.
#[tauri::command]
async fn save_export_file(
    default_name: String,
    extension: String,
    content: String,
) -> Result<Option<String>, String> {
    let clean_ext = extension
        .trim()
        .trim_start_matches('.')
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .collect::<String>();
    let ext = if clean_ext.is_empty() {
        "html".to_string()
    } else {
        clean_ext.to_lowercase()
    };

    let clean_stem = default_name
        .trim()
        .chars()
        .filter(|c| !matches!(c, '/' | '\\' | ':' | '"' | '\'' | '\n' | '\r' | '\0'))
        .collect::<String>();
    let stem = if clean_stem.is_empty() {
        "untitled".to_string()
    } else {
        clean_stem
    };
    let suggested = if stem.to_lowercase().ends_with(&format!(".{ext}")) {
        stem
    } else {
        format!("{stem}.{ext}")
    };

    #[cfg(target_os = "macos")]
    {
        let chosen = tauri::async_runtime::spawn_blocking(move || {
            use std::process::Command;
            let script = format!(
                r#"POSIX path of (choose file name with prompt "Export document" default name "{suggested}")"#
            );
            let output = Command::new("osascript")
                .args(["-e", &script])
                .output()
                .map_err(|e| e.to_string())?;
            if output.status.success() {
                let path = String::from_utf8_lossy(&output.stdout).trim().to_string();
                if path.is_empty() {
                    Ok(None)
                } else {
                    Ok(Some(path))
                }
            } else {
                let stderr = String::from_utf8_lossy(&output.stderr);
                if stderr.contains("-128") || stderr.contains("User canceled") {
                    Ok(None)
                } else {
                    Err(stderr.trim().to_string())
                }
            }
        })
        .await
        .map_err(|e| e.to_string())??;

        let Some(mut path) = chosen else {
            return Ok(None);
        };
        if !path.to_lowercase().ends_with(&format!(".{ext}")) {
            path.push('.');
            path.push_str(&ext);
        }
        std::fs::write(&path, content.as_bytes()).map_err(|e| e.to_string())?;
        Ok(Some(path))
    }
    #[cfg(target_os = "windows")]
    {
        let ext_win = ext.clone();
        let chosen = tauri::async_runtime::spawn_blocking(move || {
            use std::os::windows::process::CommandExt;
            use std::process::Command;
            let script = format!(
                r#"[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
$dlg = New-Object System.Windows.Forms.SaveFileDialog
$dlg.Title = 'Export document'
$dlg.FileName = '{suggested}'
$dlg.DefaultExt = '{ext_win}'
$dlg.Filter = 'Export files (*.{ext_win})|*.{ext_win}|All files (*.*)|*.*'
if ($dlg.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {{
    [Console]::Out.WriteLine($dlg.FileName)
}}"#
            );
            let output = Command::new("powershell")
                .args(["-NoProfile", "-NonInteractive", "-STA", "-Command", &script])
                .creation_flags(WINDOWS_CREATE_NO_WINDOW)
                .output()
                .map_err(|e| e.to_string())?;
            if output.status.success() {
                let path = String::from_utf8_lossy(&output.stdout).trim().to_string();
                if path.is_empty() {
                    Ok(None)
                } else {
                    Ok(Some(path))
                }
            } else {
                let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
                Err(if stderr.is_empty() {
                    "Failed to open Windows save dialog".to_string()
                } else {
                    stderr
                })
            }
        })
        .await
        .map_err(|e| e.to_string())??;

        let Some(path) = chosen else {
            return Ok(None);
        };
        std::fs::write(&path, content.as_bytes()).map_err(|e| e.to_string())?;
        Ok(Some(path))
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = (suggested, content);
        Err("Export save dialog is only supported on macOS and Windows.".to_string())
    }
}

#[tauri::command]
async fn get_default_markdown_status(app: AppHandle) -> Result<DefaultMarkdownStatus, String> {
    let bundle_id = app.config().identifier.clone();
    tauri::async_runtime::spawn_blocking(move || {
        default_handler::get_default_markdown_status(&bundle_id)
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
async fn set_default_markdown_handler(app: AppHandle) -> Result<DefaultMarkdownStatus, String> {
    let bundle_id = app.config().identifier.clone();
    tauri::async_runtime::spawn_blocking(move || {
        default_handler::set_default_markdown_handler(&bundle_id)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn open_default_app_settings() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(default_handler::open_default_app_settings)
        .await
        .map_err(|e| e.to_string())?
}

/// Brings the main window into view and focuses it on the foreground.
fn bring_main_window_to_front(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        #[cfg(target_os = "macos")]
        {
            macos_window::activate_and_focus_window(&win, Some(80));
        }
        #[cfg(not(target_os = "macos"))]
        {
            let _ = win.unminimize();
            let _ = win.show();
            let _ = win.set_focus();
        }
    }
}

/// Called by the frontend once the first themed frame & initial workspace state
/// have painted, eliminating cold-start white flash and focusing the window cleanly.
#[tauri::command]
fn show_main_window(app: AppHandle) {
    bring_main_window_to_front(&app);
}

/// Queues paths for the WebView, notifies it, and brings the window forward.
fn request_open_paths(app: &AppHandle, paths: Vec<String>) {
    if paths.is_empty() {
        return;
    }
    let state = app.state::<AppState>();
    state
        .pending_open
        .lock()
        .expect("pending lock poisoned")
        .extend(paths);
    let _ = app.emit(OPEN_PATHS_PENDING_EVENT, ());
    bring_main_window_to_front(app);
}

/// File paths passed on the command line (`Quiet /path/a.md`), made absolute
/// against the given working directory. Validation happens later in `resolve_open_path`.
fn parse_launch_arg_paths<I, S>(args: I, cwd: &Path) -> Vec<String>
where
    I: IntoIterator<Item = S>,
    S: AsRef<std::ffi::OsStr>,
{
    args.into_iter()
        .skip(1)
        .filter(|a| {
            let s = a.as_ref().to_string_lossy();
            !s.starts_with('-') && !s.starts_with("quiet://")
        })
        .map(|a| cwd.join(a.as_ref()).to_string_lossy().into_owned())
        .collect()
}

fn launch_arg_paths() -> Vec<String> {
    let cwd = std::env::current_dir().unwrap_or_default();
    parse_launch_arg_paths(std::env::args_os(), &cwd)
}

fn expand_tilde(path: &str) -> PathBuf {
    let trimmed = path.trim();
    let home = std::env::var_os("HOME")
        .filter(|h| !h.is_empty())
        .map(PathBuf::from)
        .or_else(dirs::home_dir);
    if trimmed == "~" {
        if let Some(h) = home {
            return h;
        }
    }
    if let Some(rest) = trimmed
        .strip_prefix("~/")
        .or_else(|| trimmed.strip_prefix("~\\"))
    {
        if let Some(h) = home {
            return h.join(rest);
        }
    }
    PathBuf::from(trimmed)
}

fn start_watcher(app: AppHandle, ws: Arc<Workspace>) -> quiet_core::Result<WorkspaceWatcher> {
    WorkspaceWatcher::start(ws, move |evt: WorkspaceChangeEvent| {
        let _ = app.emit("workspace-changed", evt);
    })
}

fn spawn_background_reconcile(app: AppHandle, ws: Arc<Workspace>) {
    std::thread::Builder::new()
        .name("quiet-bg-sync".to_string())
        .spawn(move || {
            if let Ok((updated, removed)) = ws.sync_index_with_disk() {
                if updated > 0 || removed > 0 {
                    let _ = app.emit(
                        "workspace-changed",
                        WorkspaceChangeEvent {
                            changed_paths: Vec::new(),
                            removed_paths: Vec::new(),
                        },
                    );
                }
            }
        })
        .ok();
}

#[tauri::command]
async fn get_sync_status(state: State<'_, AppState>) -> Result<SyncStatus, String> {
    let ws = state.current_workspace();
    tauri::async_runtime::spawn_blocking(move || ws.sync_status().map_err(|e| e.to_string()))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn get_sync_config(state: State<'_, AppState>) -> Result<Option<S3SyncConfig>, String> {
    let ws = state.current_workspace();
    tauri::async_runtime::spawn_blocking(move || ws.sync_config().map_err(|e| e.to_string()))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn save_sync_config(
    state: State<'_, AppState>,
    config: S3SyncConfig,
) -> Result<S3SyncConfig, String> {
    let ws = state.current_workspace();
    let saved = tauri::async_runtime::spawn_blocking(move || {
        ws.save_sync_config(&config).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())??;
    state.account.notify_sync_config_changed();
    Ok(saved)
}

#[tauri::command]
async fn clear_sync_config(state: State<'_, AppState>) -> Result<(), String> {
    let ws = state.current_workspace();
    tauri::async_runtime::spawn_blocking(move || ws.clear_sync_config().map_err(|e| e.to_string()))
        .await
        .map_err(|e| e.to_string())??;
    state.account.notify_sync_config_changed();
    Ok(())
}

#[tauri::command]
async fn test_sync_connection(
    state: State<'_, AppState>,
    config: S3SyncConfig,
) -> Result<(), String> {
    let ws = state.current_workspace();
    tauri::async_runtime::spawn_blocking(move || {
        ws.test_sync_connection(&config).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn generate_sync_encryption_key() -> String {
    generate_encryption_key()
}

#[tauri::command]
async fn export_sync_pairing(state: State<'_, AppState>) -> Result<SyncPairingPayload, String> {
    let ws = state.current_workspace();
    tauri::async_runtime::spawn_blocking(move || {
        ws.export_sync_pairing().map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn import_sync_pairing(
    state: State<'_, AppState>,
    uri: String,
    device_name: Option<String>,
) -> Result<S3SyncConfig, String> {
    let ws = state.current_workspace();
    let saved = tauri::async_runtime::spawn_blocking(move || {
        ws.import_sync_pairing(&uri, device_name.as_deref(), MediaSyncPolicy::Eager)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())??;
    state.account.notify_sync_config_changed();
    Ok(saved)
}

#[tauri::command]
async fn run_sync_now(
    app: AppHandle,
    state: State<'_, AppState>,
    options: Option<SyncOptions>,
) -> Result<SyncReport, String> {
    let ws = state.current_workspace();
    let sync_busy = Arc::clone(&state.auto_sync_busy);
    let opts = options.unwrap_or_default();
    let emit_app = app.clone();
    let report = tauri::async_runtime::spawn_blocking(move || {
        let _busy = sync_busy.lock().ok();
        let on_progress = |p: quiet_core::SyncProgress| {
            let _ = emit_app.emit("sync-progress", p);
        };
        ws.sync_now_with_progress(&opts, Some(&on_progress))
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())??;

    if !report.dry_run
        && (report.pulled_files > 0
            || report.pulled_deletes > 0
            || report.auto_merged > 0
            || !report.conflicts.is_empty())
    {
        let _ = app.emit(
            "workspace-changed",
            WorkspaceChangeEvent {
                changed_paths: Vec::new(),
                removed_paths: Vec::new(),
            },
        );
    }
    Ok(report)
}

fn spawn_background_auto_sync(app: AppHandle) {
    if std::env::var_os("QUIET_BENCH_REPORT").is_some()
        || std::env::var_os("QUIET_VERIFY_DIR").is_some()
    {
        return;
    }
    std::thread::Builder::new()
        .name("quiet-auto-sync".to_string())
        .spawn(move || {
            // Brief grace period after cold launch so first paint stays zero-contention.
            std::thread::sleep(std::time::Duration::from_secs(3));
            loop {
                let state = app.state::<AppState>();
                if state.shutdown_flag.load(Ordering::SeqCst) {
                    return;
                }
                let ws = state.current_workspace();
                let mut sleep_secs = 60u64;

                if let Ok(Some(cfg)) = ws.sync_config() {
                    sleep_secs = cfg.poll_interval_secs.clamp(15, 600);
                    if cfg.enabled && !state.shutdown_flag.load(Ordering::SeqCst) {
                        let _busy = state.auto_sync_busy.lock().ok();
                        if state.shutdown_flag.load(Ordering::SeqCst) {
                            return;
                        }
                        if let Ok(report) = ws.sync_now(&SyncOptions::default()) {
                            if report.pulled_files > 0
                                || report.pulled_deletes > 0
                                || report.auto_merged > 0
                                || !report.conflicts.is_empty()
                            {
                                let _ = app.emit(
                                    "workspace-changed",
                                    WorkspaceChangeEvent {
                                        changed_paths: Vec::new(),
                                        removed_paths: Vec::new(),
                                    },
                                );
                            }
                        }
                    }
                }
                for _ in 0..sleep_secs {
                    if state.shutdown_flag.load(Ordering::SeqCst) {
                        return;
                    }
                    std::thread::sleep(std::time::Duration::from_secs(1));
                }
            }
        })
        .ok();
}

#[tauri::command]
fn updater_get_status(state: State<'_, AppState>) -> UpdateStatus {
    state.updater.status()
}

#[tauri::command]
async fn updater_check_now(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<UpdateStatus, String> {
    let mgr = Arc::clone(&state.updater);
    tauri::async_runtime::spawn_blocking(move || mgr.check_manual(&app))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn updater_download_update(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<UpdateStatus, String> {
    state.updater.start_download(app)
}

#[tauri::command]
fn updater_take_handoff(state: State<'_, AppState>) -> Option<UpdateHandoffPayload> {
    state.updater.take_startup_handoff()
}

#[tauri::command]
async fn updater_commit_restart(
    app: AppHandle,
    state: State<'_, AppState>,
    app_state: serde_json::Value,
) -> Result<(), String> {
    // 1. Signal background sync to stop and drop filesystem watchers.
    state.shutdown_flag.store(true, Ordering::SeqCst);
    {
        if let Ok(mut w) = state.watcher.lock() {
            w.take();
        }
        if let Ok(mut ew) = state.external_watcher.lock() {
            ew.take();
        }
    }

    // 2. Capture native window geometry before shutdown.
    let window_geom = updater::capture_window_geometry(&app);

    // 3. Wait briefly for any in-flight auto-sync cycle and checkpoint SQLite WAL.
    let ws = state.current_workspace();
    let sync_busy = Arc::clone(&state.auto_sync_busy);
    let mgr = Arc::clone(&state.updater);
    let app_for_commit = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let deadline = Instant::now() + std::time::Duration::from_secs(3);
        loop {
            if sync_busy.try_lock().is_ok() || Instant::now() >= deadline {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
        let _ = ws.checkpoint_index();
        mgr.commit_restart(&app_for_commit, app_state, window_geom)
    })
    .await
    .map_err(|e| e.to_string())??;

    // 4. Exit cleanly so the detached helper atomically swaps Quiet.app and relaunches.
    app.exit(0);
    Ok(())
}

fn mime_for_path(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .as_deref()
    {
        Some("png") => "image/png",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("webp") => "image/webp",
        Some("gif") => "image/gif",
        Some("svg") => "image/svg+xml",
        Some("avif") => "image/avif",
        Some("heic") => "image/heic",
        Some("heif") => "image/heif",
        Some("bmp") => "image/bmp",
        Some("ico") => "image/x-icon",
        Some("tiff" | "tif") => "image/tiff",
        Some("pdf") => "application/pdf",
        Some("txt" | "md" | "markdown" | "log") => "text/plain; charset=utf-8",
        Some("json") => "application/json",
        Some("csv") => "text/csv; charset=utf-8",
        Some("zip") => "application/zip",
        Some("mp3") => "audio/mpeg",
        Some("wav") => "audio/wav",
        Some("mp4") => "video/mp4",
        Some("mov") => "video/quicktime",
        Some("m4v") => "video/x-m4v",
        Some("webm") => "video/webm",
        Some("mkv") => "video/x-matroska",
        _ => "application/octet-stream",
    }
}

/// Parses a single HTTP `Range: bytes=start-end` header against `total_len`.
/// Returns `Some((start, end_inclusive))` when valid, or `None` if malformed / unsatisfiable.
fn parse_single_byte_range(range_header: &str, total_len: u64) -> Option<(u64, u64)> {
    if total_len == 0 {
        return None;
    }
    let spec = range_header.trim().strip_prefix("bytes=")?;
    // Only single-range requests are needed for HTML5 media streaming.
    let first = spec.split(',').next()?.trim();
    let (start_str, end_str) = first.split_once('-')?;
    if start_str.is_empty() {
        // Suffix range: `bytes=-N`
        let suffix: u64 = end_str.trim().parse().ok()?;
        if suffix == 0 {
            return None;
        }
        let start = total_len.saturating_sub(suffix);
        return Some((start, total_len - 1));
    }
    let start: u64 = start_str.trim().parse().ok()?;
    if start >= total_len {
        return None;
    }
    let end = if end_str.trim().is_empty() {
        total_len - 1
    } else {
        let parsed: u64 = end_str.trim().parse().ok()?;
        parsed.min(total_len - 1)
    };
    if end < start {
        return None;
    }
    Some((start, end))
}

/// Serves a local asset file with HTTP `Range` (`206 Partial Content`) support so
/// `<video>` elements in WKWebView / WebView2 can stream and scrub cleanly.
fn build_asset_response(abs: &Path, range_header: Option<&str>) -> Response<Vec<u8>> {
    use std::io::{Read, Seek, SeekFrom};

    let Ok(meta) = fs::metadata(abs) else {
        return Response::builder()
            .status(StatusCode::NOT_FOUND)
            .body(Vec::new())
            .unwrap_or_else(|_| Response::new(Vec::new()));
    };
    let total_len = meta.len();
    let mime = mime_for_path(abs);

    if let Some(range_str) = range_header {
        let Some((start, end)) = parse_single_byte_range(range_str, total_len) else {
            return Response::builder()
                .status(StatusCode::RANGE_NOT_SATISFIABLE)
                .header(header::CONTENT_RANGE, format!("bytes */{total_len}"))
                .header(header::ACCEPT_RANGES, "bytes")
                .body(Vec::new())
                .unwrap_or_else(|_| Response::new(Vec::new()));
        };
        let chunk_len = (end - start + 1) as usize;
        let mut buf = vec![0u8; chunk_len];
        let read_ok = fs::File::open(abs)
            .and_then(|mut f| {
                f.seek(SeekFrom::Start(start))?;
                f.read_exact(&mut buf)
            })
            .is_ok();
        if !read_ok {
            return Response::builder()
                .status(StatusCode::INTERNAL_SERVER_ERROR)
                .body(Vec::new())
                .unwrap_or_else(|_| Response::new(Vec::new()));
        }
        return Response::builder()
            .status(StatusCode::PARTIAL_CONTENT)
            .header(header::CONTENT_TYPE, mime)
            .header(header::ACCEPT_RANGES, "bytes")
            .header(header::CONTENT_LENGTH, chunk_len.to_string())
            .header(
                header::CONTENT_RANGE,
                format!("bytes {start}-{end}/{total_len}"),
            )
            .header(header::CACHE_CONTROL, "public, max-age=31536000, immutable")
            .body(buf)
            .unwrap_or_else(|_| Response::new(Vec::new()));
    }

    match fs::read(abs) {
        Ok(bytes) => Response::builder()
            .status(StatusCode::OK)
            .header(header::CONTENT_TYPE, mime)
            .header(header::ACCEPT_RANGES, "bytes")
            .header(header::CONTENT_LENGTH, bytes.len().to_string())
            .header(header::CACHE_CONTROL, "public, max-age=31536000, immutable")
            .body(bytes)
            .unwrap_or_else(|_| Response::new(Vec::new())),
        Err(_) => Response::builder()
            .status(StatusCode::NOT_FOUND)
            .body(Vec::new())
            .unwrap_or_else(|_| Response::new(Vec::new())),
    }
}

/// On macOS, transparently compresses large raster images (> 256 KiB, excluding GIF/SVG)
/// to max 1600px JPEG (quality 65) via built-in `sips` so multi-device sync stays lightweight.
#[cfg(target_os = "macos")]
fn maybe_compress_image_bytes(bytes: &[u8], ext: &str) -> Option<(Vec<u8>, String)> {
    const MIN_COMPRESS_BYTES: usize = 256 * 1024;
    let lower = ext.to_ascii_lowercase();
    if bytes.len() < MIN_COMPRESS_BYTES
        || !matches!(lower.as_str(), "png" | "jpg" | "jpeg" | "heic" | "bmp" | "tif" | "tiff" | "webp")
    {
        return None;
    }
    let stamp = format!(
        "{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0)
    );
    let tmp_in = std::env::temp_dir().join(format!("quiet-img-in-{stamp}.{lower}"));
    let tmp_out = std::env::temp_dir().join(format!("quiet-img-out-{stamp}.jpg"));
    fs::write(&tmp_in, bytes).ok()?;
    let status = std::process::Command::new("/usr/bin/sips")
        .args([
            "-Z",
            "1600",
            "-s",
            "format",
            "jpeg",
            "-s",
            "formatOptions",
            "65",
        ])
        .arg(&tmp_in)
        .arg("--out")
        .arg(&tmp_out)
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .ok()?;
    let compressed = if status.success() {
        fs::read(&tmp_out).ok()
    } else {
        None
    };
    let _ = fs::remove_file(&tmp_in);
    let _ = fs::remove_file(&tmp_out);
    let out = compressed?;
    if out.is_empty() || out.len() >= bytes.len() {
        return None;
    }
    Some((out, "jpg".to_string()))
}

#[cfg(not(target_os = "macos"))]
fn maybe_compress_image_bytes(_bytes: &[u8], _ext: &str) -> Option<(Vec<u8>, String)> {
    None
}

/// On macOS, transparently transcodes large pasted videos (e.g. Apple `.mov` screen recordings or
/// `.mp4` > 1.5 MiB) to compact H.264 `.mp4` (540p) via built-in `avconvert` so notes stay
/// lightweight across multi-device sync.
#[cfg(target_os = "macos")]
fn maybe_compress_video_file(path: &Path, ext: &str, orig_name: &str) -> Option<(Vec<u8>, String, String)> {
    const COMPRESS_THRESHOLD: u64 = 1_500_000;
    if !matches!(ext, "mov" | "mp4" | "m4v") {
        return None;
    }
    let orig_len = fs::metadata(path).ok()?.len();
    if orig_len < COMPRESS_THRESHOLD && ext == "mp4" {
        return None;
    }
    let tmp_out = std::env::temp_dir().join(format!(
        "quiet-video-{}-{}.mp4",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0)
    ));
    let status = std::process::Command::new("/usr/bin/avconvert")
        .args(["--preset", "Preset960x540", "--source"])
        .arg(path)
        .arg("--output")
        .arg(&tmp_out)
        .arg("--replace")
        .status()
        .ok()?;
    let compressed = if status.success() {
        fs::read(&tmp_out).ok()
    } else {
        None
    };
    let _ = fs::remove_file(&tmp_out);
    let bytes = compressed?;
    if bytes.is_empty() || (ext == "mp4" && bytes.len() as u64 >= orig_len) {
        return None;
    }
    let stem = Path::new(orig_name)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("video");
    Some((bytes, "mp4".to_string(), format!("{stem}.mp4")))
}

#[cfg(not(target_os = "macos"))]
fn maybe_compress_video_file(_path: &Path, _ext: &str, _orig_name: &str) -> Option<(Vec<u8>, String, String)> {
    None
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let started_at = Instant::now();
    let app_data_dir = dirs::data_local_dir()
        .unwrap_or_else(std::env::temp_dir)
        .join("app.quiet.desktop");
    let app_cache_dir = dirs::cache_dir()
        .unwrap_or_else(std::env::temp_dir)
        .join("app.quiet.desktop");
    let updater = Arc::new(UpdateManager::new(
        env!("CARGO_PKG_VERSION"),
        app_data_dir,
        app_cache_dir,
    ));

    // If relaunched right after an auto-update from a non-default workspace, open it directly.
    let handoff_workspace = updater
        .peek_startup_handoff()
        .and_then(|h| {
            h.app_state
                .get("workspacePath")
                .and_then(|v| v.as_str())
                .map(PathBuf::from)
        })
        .filter(|p| p.is_dir());
    let workspace_dir = handoff_workspace.unwrap_or_else(|| resolve_workspace_dir(None));
    let workspace = match Workspace::open(&workspace_dir) {
        Ok(ws) => Arc::new(ws),
        Err(primary_err) => {
            eprintln!(
                "[quiet] failed to open workspace {}: {primary_err}; falling back to default",
                workspace_dir.display()
            );
            let default_dir = resolve_workspace_dir(None);
            let fallback = if default_dir != workspace_dir {
                Workspace::open(&default_dir)
            } else {
                Err(primary_err)
            };
            match fallback {
                Ok(ws) => Arc::new(ws),
                Err(default_err) => {
                    let recovery_dir = std::env::temp_dir().join("quiet-recovery-workspace");
                    eprintln!(
                        "[quiet] failed to open default workspace: {default_err}; using recovery dir {}",
                        recovery_dir.display()
                    );
                    match Workspace::open(&recovery_dir) {
                        Ok(ws) => Arc::new(ws),
                        Err(recovery_err) => {
                            eprintln!(
                                "[quiet] fatal: unable to open recovery workspace {}: {recovery_err}",
                                recovery_dir.display()
                            );
                            return;
                        }
                    }
                }
            }
        }
    };

    let account_dir = resolve_app_account_dir(Some(workspace.root()));
    let account = match QuietAccountService::new(account_dir, workspace.state_dir().to_path_buf()) {
        Ok(svc) => svc,
        Err(err) => {
            eprintln!("[quiet] fatal: unable to initialize account service: {err}");
            return;
        }
    };
    let launch_deep_links = extract_deep_link_args(std::env::args_os());

    let mut builder = tauri::Builder::default();
    // Enforce single-instance on desktop so launching Quiet or opening a Markdown file
    // from Explorer/CLI focuses the running window and forwards file paths instead of
    // spawning a second process competing on SQLite and watchers. Skip in headless
    // bench/verify runs so automated runs never collide with a user's live session.
    if std::env::var_os("QUIET_BENCH_REPORT").is_none()
        && std::env::var_os("QUIET_VERIFY_DIR").is_none()
    {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            let deep_links = extract_deep_link_args(args.iter());
            let has_deep_links = !deep_links.is_empty();
            if has_deep_links {
                let state = app.state::<AppState>();
                dispatch_deep_links(Arc::clone(&state.account), deep_links);
                bring_main_window_to_front(app);
            }
            let base = PathBuf::from(&cwd);
            let paths = parse_launch_arg_paths(args, &base);
            if !paths.is_empty() {
                request_open_paths(app, paths);
            } else if !has_deep_links {
                bring_main_window_to_front(app);
            }
        }));
    }

    builder
        // Cmd/Ctrl+click on editor links; `capabilities/default.json` limits
        // the scope to http(s) and mailto URLs.
        .plugin(tauri_plugin_opener::init())
        // Paste / Copy Link in the custom context menu (text read/write only).
        .plugin(tauri_plugin_clipboard_manager::init())
        .manage(AppState {
            workspace: RwLock::new(Arc::clone(&workspace)),
            watcher: Mutex::new(None),
            external_watcher: Mutex::new(None),
            pending_open: Mutex::new(launch_arg_paths()),
            account: Arc::clone(&account),
            updater: Arc::clone(&updater),
            shutdown_flag: Arc::new(AtomicBool::new(false)),
            auto_sync_busy: Arc::new(Mutex::new(())),
            started_at,
        })
        .register_uri_scheme_protocol("quiet-asset", |ctx, request| {
            let state = ctx.app_handle().state::<AppState>();
            let ws = state.current_workspace();
            let req_path = request.uri().path();
            let range_header = request
                .headers()
                .get(header::RANGE)
                .and_then(|v| v.to_str().ok());
            match ws.ensure_asset_available(req_path) {
                Ok(abs) => build_asset_response(&abs, range_header),
                Err(_) => Response::builder()
                    .status(StatusCode::NOT_FOUND)
                    .body(Vec::new())
                    .unwrap_or_else(|_| Response::new(Vec::new())),
            }
        })
        .setup(move |app| {
            let handle = app.handle().clone();
            let state = app.state::<AppState>();
            let ws = state.current_workspace();

            if let Ok(watcher) = start_watcher(handle.clone(), Arc::clone(&ws)) {
                let mut guard = state.watcher.lock().expect("watcher lock poisoned");
                *guard = Some(watcher);
            }

            // Restore window geometry before first reveal when relaunched from an update.
            if let Some(geom) = state.updater.peek_startup_handoff().and_then(|h| h.window) {
                updater::apply_window_geometry(&handle, &geom);
            }

            #[cfg(target_os = "macos")]
            if let Some(win) = handle.get_webview_window("main") {
                macos_window::configure_webview_120hz(&win);
            }

            // Reconcile disk changes off the main thread so cold start stays instant.
            subscribe_account_events(&handle, &state.account);
            #[cfg(target_os = "windows")]
            if let Err(err) = quiet_core::account::register_windows_url_scheme("quiet", "Quiet") {
                eprintln!("[quiet] failed to register quiet:// URL scheme: {err}");
            }
            if !launch_deep_links.is_empty() {
                dispatch_deep_links(Arc::clone(&state.account), launch_deep_links.clone());
            }
            spawn_background_reconcile(handle.clone(), ws);
            spawn_background_auto_sync(handle.clone());
            reminders::spawn_reminder_scheduler(handle.clone());
            if std::env::var_os("QUIET_BENCH_REPORT").is_none()
                && std::env::var_os("QUIET_VERIFY_DIR").is_none()
            {
                state.updater.start_background(handle.clone());
            }

            if std::env::var_os("QUIET_BENCH_REPORT").is_some() {
                bring_main_window_to_front(&handle);
            } else {
                // Safety fallback: if the WebView ever stalls before calling `show_main_window`,
                // reveal and focus the window anyway so the app never launches invisibly.
                let fallback_handle = handle.clone();
                std::thread::Builder::new()
                    .name("quiet-show-fallback".to_string())
                    .spawn(move || {
                        std::thread::sleep(std::time::Duration::from_millis(1200));
                        if let Some(win) = fallback_handle.get_webview_window("main") {
                            if !win.is_visible().unwrap_or(true) {
                                bring_main_window_to_front(&fallback_handle);
                            }
                        }
                    })
                    .ok();
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            // Finder drag-and-drop onto the window opens Markdown files in temporary view.
            if let WindowEvent::DragDrop(drop_event) = event {
                match drop_event {
                    tauri::DragDropEvent::Enter { paths, .. } => {
                        let has_md = paths.iter().any(|p| has_markdown_extension(p));
                        if has_md {
                            let _ = window.app_handle().emit(DRAG_DROP_HOVER_EVENT, true);
                        }
                    }
                    tauri::DragDropEvent::Leave => {
                        let _ = window.app_handle().emit(DRAG_DROP_HOVER_EVENT, false);
                    }
                    tauri::DragDropEvent::Drop { paths, .. } => {
                        let _ = window.app_handle().emit(DRAG_DROP_HOVER_EVENT, false);
                        let md_paths: Vec<String> = paths
                            .iter()
                            .filter(|p| has_markdown_extension(p))
                            .map(|p| p.to_string_lossy().into_owned())
                            .collect();
                        request_open_paths(window.app_handle(), md_paths);
                    }
                    _ => {}
                }
                return;
            }
            // Resident-window behavior on macOS (DESIGN.md §1.2): closing the window hides it
            // for instant warm wake; Cmd+Q still quits cleanly via macOS termination.
            #[cfg(target_os = "macos")]
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
            #[cfg(not(target_os = "macos"))]
            let _ = (window, event);
        })
        .invoke_handler(tauri::generate_handler![
            get_workspace_info,
            show_main_window,
            verify_m2_action,
            report_bench_metrics,
            list_stream,
            get_stream_months,
            get_stream_review,
            get_page_tree,
            read_document,
            save_document,
            list_document_versions,
            read_document_version,
            restore_document_version,
            set_document_properties,
            upload_image_asset,
            paste_clipboard_image,
            paste_clipboard_files,
            open_asset_file,
            create_page,
            move_page,
            promote_stream_to_page,
            delete_document,
            update_document_timestamps,
            set_page_favorite,
            reorder_favorites,
            list_tags,
            list_reminders,
            query_view,
            get_activity_heatmap,
            add_stream_entry,
            search_documents,
            reindex_workspace,
            switch_workspace,
            resolve_open_path,
            read_external_file,
            save_external_file,
            close_external_file,
            complete_path,
            take_pending_open_paths,
            list_recent_views,
            record_recent_view,
            clear_recent_views,
            list_followed_files,
            follow_external_file,
            unfollow_external_file,
            import_external_to_inbox,
            pick_markdown_file,
            save_export_file,
            get_default_markdown_status,
            set_default_markdown_handler,
            open_default_app_settings,
            get_sync_status,
            get_sync_config,
            save_sync_config,
            clear_sync_config,
            test_sync_connection,
            generate_sync_encryption_key,
            export_sync_pairing,
            import_sync_pairing,
            run_sync_now,
            updater_get_status,
            updater_check_now,
            updater_download_update,
            updater_commit_restart,
            updater_take_handoff,
            account_status,
            account_connect_server,
            account_disconnect_server,
            account_sign_out,
            account_start_browser_sign_in,
            account_start_device_sign_in,
            account_cancel_device_sign_in,
            account_login_with_recovery_key,
            account_unlock_with_recovery_key,
            account_revoke_session,
            account_refresh_status,
            account_set_sync_paused,
            account_set_include_secrets,
            account_sync_now,
            account_get_synced_prefs,
            account_save_local_prefs,
        ])
        .build(tauri::generate_context!())
        .expect("error while building quiet desktop")
        .run(|app_handle, event| {
            // Finder "Open With", `open -a Quiet file.md`, and drops on the Dock
            // icon arrive as an Apple Event, on cold launch and while running.
            #[cfg(any(target_os = "macos", target_os = "ios"))]
            if let RunEvent::Opened { urls } = &event {
                let deep_links: Vec<String> = urls
                    .iter()
                    .filter(|u| u.scheme() == "quiet")
                    .map(|u| u.to_string())
                    .collect();
                if !deep_links.is_empty() {
                    let state = app_handle.state::<AppState>();
                    dispatch_deep_links(Arc::clone(&state.account), deep_links);
                    bring_main_window_to_front(app_handle);
                }
                let paths: Vec<String> = urls
                    .iter()
                    .filter(|u| u.scheme() != "quiet")
                    .filter_map(|u| u.to_file_path().ok())
                    .map(|p| p.to_string_lossy().into_owned())
                    .collect();
                if !paths.is_empty() {
                    request_open_paths(app_handle, paths);
                }
                return;
            }
            #[cfg(target_os = "macos")]
            if let RunEvent::Reopen { .. } = event {
                // Always surface and focus the window when re-activating from Dock/Spotlight,
                // even if it was already visible behind another application.
                bring_main_window_to_front(app_handle);
            }
            #[cfg(not(target_os = "macos"))]
            let _ = (app_handle, event);
        });
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use super::{encode_rgba_to_png, parse_launch_arg_paths};

    #[test]
    fn encode_rgba_to_png_produces_valid_png_signature_and_rejects_bad_size() {
        let rgba = [255u8, 0, 128, 255, 0, 255, 0, 255];
        let png_bytes = encode_rgba_to_png(&rgba, 2, 1).expect("2x1 rgba encodes");
        assert!(png_bytes.starts_with(b"\x89PNG\r\n\x1a\n"));

        assert!(encode_rgba_to_png(&[], 0, 1).is_err());
        assert!(encode_rgba_to_png(&[0u8; 3], 1, 1).is_err());
    }

    #[test]
    fn parse_launch_arg_paths_skips_binary_and_flags_and_resolves_relative_paths() {
        let args = ["quiet", "--debug", "notes/today.md", "-v", "/abs/doc.md"];
        let cwd = Path::new("/tmp/ws");
        let paths = parse_launch_arg_paths(args, cwd);
        // Compare as PathBufs: joining uses the platform separator, so a Windows
        // run yields "\\tmp\\ws\\notes\\today.md" rather than a POSIX path.
        assert_eq!(
            paths,
            vec![
                cwd.join("notes/today.md").to_string_lossy().into_owned(),
                Path::new("/abs/doc.md").to_string_lossy().into_owned()
            ]
        );
    }
}
