use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, RwLock};
use std::time::Instant;

use quiet_core::{
    resolve_workspace_dir, DocumentDetail, DocumentRecord, MonthBucket, PageTreeNode, ReviewMode,
    SearchResult, StreamListOptions, StreamListResult, Workspace, WorkspaceChangeEvent,
    WorkspaceStats, WorkspaceWatcher,
};
use serde::Serialize;
use tauri::http::{header, Response, StatusCode};
use tauri::{AppHandle, Emitter, Manager, State};

struct AppState {
    workspace: RwLock<Arc<Workspace>>,
    watcher: Mutex<Option<WorkspaceWatcher>>,
    started_at: Instant,
}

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
}

#[derive(Serialize)]
struct SearchResponse {
    results: Vec<SearchResult>,
    elapsed_ms: f64,
}

#[tauri::command]
async fn get_workspace_info(state: State<'_, AppState>) -> Result<WorkspaceInfoResponse, String> {
    let ws = state.current_workspace();
    let started_at = state.started_at;
    let bench_mode = std::env::var_os("QUIET_BENCH_REPORT").is_some();
    tauri::async_runtime::spawn_blocking(move || {
        let stats = ws.stats().map_err(|e| e.to_string())?;
        Ok(WorkspaceInfoResponse {
            stats,
            startup_ms: started_at.elapsed().as_secs_f64() * 1000.0,
            bench_mode,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn report_bench_metrics(app: AppHandle, report: serde_json::Value) -> Result<(), String> {
    if let Some(path) = std::env::var_os("QUIET_BENCH_REPORT") {
        let payload = serde_json::to_string_pretty(&report).map_err(|e| e.to_string())?;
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
) -> Result<DocumentRecord, String> {
    let ws = state.current_workspace();
    let tags = tags.unwrap_or_default();
    tauri::async_runtime::spawn_blocking(move || {
        ws.add_stream_entry(&content, &tags)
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

    spawn_background_reconcile(app, Arc::clone(&new_ws));

    tauri::async_runtime::spawn_blocking(move || new_ws.stats().map_err(|e| e.to_string()))
        .await
        .map_err(|e| e.to_string())?
}

fn expand_tilde(path: &str) -> PathBuf {
    let trimmed = path.trim();
    if let Some(rest) = trimmed.strip_prefix("~/") {
        if let Ok(home) = std::env::var("HOME") {
            return PathBuf::from(home).join(rest);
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
        Some("pdf") => "application/pdf",
        _ => "application/octet-stream",
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let started_at = Instant::now();
    let workspace_dir = resolve_workspace_dir(None);
    let workspace =
        Arc::new(Workspace::open(&workspace_dir).expect("failed to initialize quiet workspace"));

    tauri::Builder::default()
        .manage(AppState {
            workspace: RwLock::new(Arc::clone(&workspace)),
            watcher: Mutex::new(None),
            started_at,
        })
        .register_uri_scheme_protocol("quiet-asset", |ctx, request| {
            let state = ctx.app_handle().state::<AppState>();
            let ws = state.current_workspace();
            let req_path = request.uri().path();
            match ws.resolve_asset_path(req_path).and_then(|abs| {
                let bytes = fs::read(&abs)?;
                Ok((abs, bytes))
            }) {
                Ok((abs, bytes)) => Response::builder()
                    .status(StatusCode::OK)
                    .header(header::CONTENT_TYPE, mime_for_path(&abs))
                    .header(header::CACHE_CONTROL, "public, max-age=31536000, immutable")
                    .body(bytes)
                    .unwrap_or_else(|_| Response::new(Vec::new())),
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

            // Reconcile disk changes off the main thread so cold start stays instant.
            spawn_background_reconcile(handle, ws);

            if std::env::var_os("QUIET_BENCH_REPORT").is_some() {
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.show();
                    let _ = win.set_focus();
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_workspace_info,
            report_bench_metrics,
            list_stream,
            get_stream_months,
            get_stream_review,
            get_page_tree,
            read_document,
            add_stream_entry,
            search_documents,
            reindex_workspace,
            switch_workspace,
        ])
        .run(tauri::generate_context!())
        .expect("error while running quiet desktop");
}
