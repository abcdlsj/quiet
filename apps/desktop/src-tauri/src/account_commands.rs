use std::ffi::OsStr;
use std::sync::Arc;

use quiet_core::account::{
    AccountStatus, PendingDeviceFlow, QuietAccountService,
};
use serde_json::{Map, Value};
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_opener::OpenerExt;

use crate::AppState;

pub const ACCOUNT_STATUS_CHANGED_EVENT: &str = "account-status-changed";
pub const ACCOUNT_PREFS_UPDATED_EVENT: &str = "account-prefs-updated";

/// Extracts `quiet://` deep links from CLI / single-instance argument vectors.
pub fn extract_deep_link_args<I, S>(args: I) -> Vec<String>
where
    I: IntoIterator<Item = S>,
    S: AsRef<OsStr>,
{
    args.into_iter()
        .filter_map(|arg| {
            let s = arg.as_ref().to_string_lossy();
            if s.starts_with("quiet://") {
                Some(s.into_owned())
            } else {
                None
            }
        })
        .collect()
}

pub fn dispatch_deep_links(account: Arc<QuietAccountService>, urls: Vec<String>) {
    if urls.is_empty() {
        return;
    }
    std::thread::Builder::new()
        .name("quiet-account-deeplink".to_string())
        .spawn(move || {
            for url in urls {
                if let Err(err) = account.handle_deep_link(&url) {
                    eprintln!("[quiet] ignored account deep link {url}: {err}");
                }
            }
        })
        .ok();
}

pub fn subscribe_account_events(app: &AppHandle, account: &QuietAccountService) {
    let status_app = app.clone();
    account.subscribe_status(Arc::new(move |status| {
        let _ = status_app.emit(ACCOUNT_STATUS_CHANGED_EVENT, status);
    }));

    let prefs_app = app.clone();
    account.subscribe_prefs(Arc::new(move |prefs| {
        let _ = prefs_app.emit(ACCOUNT_PREFS_UPDATED_EVENT, prefs);
    }));
}

#[tauri::command]
pub async fn account_status(state: State<'_, AppState>) -> Result<AccountStatus, String> {
    Ok(state.account.status())
}

#[tauri::command]
pub async fn account_connect_server(
    state: State<'_, AppState>,
    server_url: String,
) -> Result<AccountStatus, String> {
    let account = Arc::clone(&state.account);
    tauri::async_runtime::spawn_blocking(move || {
        account.connect_server(&server_url).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn account_disconnect_server(
    state: State<'_, AppState>,
) -> Result<AccountStatus, String> {
    let account = Arc::clone(&state.account);
    tauri::async_runtime::spawn_blocking(move || {
        account.disconnect_server().map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn account_sign_out(state: State<'_, AppState>) -> Result<AccountStatus, String> {
    let account = Arc::clone(&state.account);
    tauri::async_runtime::spawn_blocking(move || account.sign_out().map_err(|e| e.to_string()))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn account_start_browser_sign_in(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<String, String> {
    let account = Arc::clone(&state.account);
    tauri::async_runtime::spawn_blocking(move || {
        account
            .start_browser_sign_in(move |url| {
                app.opener()
                    .open_url(url, None::<&str>)
                    .map_err(|e| quiet_core::account::IdError::OAuth(e.to_string()))
            })
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn account_start_device_sign_in(
    state: State<'_, AppState>,
) -> Result<PendingDeviceFlow, String> {
    let account = Arc::clone(&state.account);
    tauri::async_runtime::spawn_blocking(move || {
        account.start_device_sign_in().map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn account_cancel_device_sign_in(state: State<'_, AppState>) -> Result<(), String> {
    let _ = state.account.cancel_device_sign_in();
    Ok(())
}

#[tauri::command]
pub async fn account_login_with_recovery_key(
    state: State<'_, AppState>,
    handle: String,
    recovery_key: String,
) -> Result<AccountStatus, String> {
    let account = Arc::clone(&state.account);
    tauri::async_runtime::spawn_blocking(move || {
        account
            .login_with_recovery_key(&handle, &recovery_key)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn account_unlock_with_recovery_key(
    state: State<'_, AppState>,
    recovery_key: String,
) -> Result<AccountStatus, String> {
    let account = Arc::clone(&state.account);
    tauri::async_runtime::spawn_blocking(move || {
        account
            .unlock_with_recovery_key(&recovery_key)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn account_revoke_session(
    state: State<'_, AppState>,
    session_id: String,
) -> Result<AccountStatus, String> {
    let account = Arc::clone(&state.account);
    tauri::async_runtime::spawn_blocking(move || {
        account.revoke_session(&session_id).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn account_refresh_status(state: State<'_, AppState>) -> Result<AccountStatus, String> {
    let account = Arc::clone(&state.account);
    tauri::async_runtime::spawn_blocking(move || account.refresh_status().map_err(|e| e.to_string()))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn account_set_sync_paused(
    state: State<'_, AppState>,
    paused: bool,
) -> Result<AccountStatus, String> {
    let account = Arc::clone(&state.account);
    tauri::async_runtime::spawn_blocking(move || {
        account.set_sync_paused(paused).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn account_set_include_secrets(
    state: State<'_, AppState>,
    include_secrets: bool,
) -> Result<AccountStatus, String> {
    let account = Arc::clone(&state.account);
    tauri::async_runtime::spawn_blocking(move || {
        account
            .set_include_secrets(include_secrets)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn account_sync_now(state: State<'_, AppState>) -> Result<AccountStatus, String> {
    let account = Arc::clone(&state.account);
    tauri::async_runtime::spawn_blocking(move || account.sync_now().map_err(|e| e.to_string()))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn account_get_synced_prefs(state: State<'_, AppState>) -> Result<Value, String> {
    let account = Arc::clone(&state.account);
    tauri::async_runtime::spawn_blocking(move || {
        account.get_synced_prefs().map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn account_save_local_prefs(
    state: State<'_, AppState>,
    patch: Map<String, Value>,
) -> Result<Value, String> {
    let account = Arc::clone(&state.account);
    tauri::async_runtime::spawn_blocking(move || {
        account.save_local_prefs(patch).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}
