//! Songjian ID encrypted account sync (`quiet/default` preferences + `storage/default`
//! shared storage credentials) built on top of `id-client`.

use std::collections::BTreeSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

use crate::error::{QuietError, Result};
use crate::fs_atomic::{atomic_write_bytes, blake3_hex, canonicalize_clean, strip_windows_verbatim_prefix};
use crate::sync::{delete_sync_config, load_sync_config, save_sync_config, MediaSyncPolicy, S3SyncConfig};

pub use id_client::{
    register_windows_url_scheme, AccountStatus, IdError, IdHttpClient, IdManager, ManagerConfig,
    PendingDeviceFlow, PendingExternalOAuth, SecretStore, SessionInfo, StatusListener, SyncAdapter,
    UserInfo,
};

const APP_ID_QUIET: &str = "quiet";
const APP_ID_STORAGE: &str = "storage";
const NAMESPACE_DEFAULT: &str = "default";
const PREFS_FILE_NAME: &str = "id-prefs.json";
const STORAGE_SHADOW_FILE_NAME: &str = "id-storage-shadow.json";
const STORAGE_META_FILE_NAME: &str = "id-storage-meta.json";

/// Listener invoked whenever remote account prefs (`quiet/default`) change local preferences.
pub type PrefsListener = Arc<dyn Fn(Value) + Send + Sync>;

/// Resolves the app-level Songjian ID state directory (`id-account.json`, `id-prefs.json`, etc.).
///
/// Temp/test workspaces isolate inside `temp_dir/.quiet-state/` so tests never touch host
/// app-data directories.
pub fn resolve_app_account_dir(workspace_hint: Option<&Path>) -> PathBuf {
    if let Ok(explicit) = std::env::var("QUIET_ACCOUNT_DIR") {
        let trimmed = explicit.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed);
        }
    }
    if let Ok(explicit_state) = std::env::var("QUIET_STATE_DIR") {
        let trimmed = explicit_state.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed).join("account");
        }
    }
    if let Some(ws) = workspace_hint {
        let clean_ws = canonicalize_clean(ws).unwrap_or_else(|_| strip_windows_verbatim_prefix(ws));
        let temp_root = canonicalize_clean(&std::env::temp_dir())
            .unwrap_or_else(|_| strip_windows_verbatim_prefix(&std::env::temp_dir()));
        if clean_ws.starts_with(&temp_root) || clean_ws.starts_with(std::env::temp_dir()) {
            let hash = blake3_hex(clean_ws.to_string_lossy().as_bytes());
            return temp_root.join(".quiet-state").join(format!("account-{}", &hash[..12]));
        }
    }
    if let Some(data_dir) = dirs::data_local_dir() {
        return data_dir.join("app.quiet");
    }
    PathBuf::from(".quiet-account")
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct StoredPrefsDoc {
    prefs: Map<String, Value>,
    field_updated_at: Map<String, Value>,
    updated_at: i64,
}

/// Sync adapter for `quiet/default` (portable UI, theme, editor, typography, and behavior prefs).
pub struct QuietPrefsAdapter {
    account_dir: PathBuf,
    lock: Mutex<()>,
    listeners: Mutex<Vec<PrefsListener>>,
}

impl QuietPrefsAdapter {
    pub fn new(account_dir: PathBuf) -> Self {
        Self {
            account_dir,
            lock: Mutex::new(()),
            listeners: Mutex::new(Vec::new()),
        }
    }

    pub fn subscribe(&self, listener: PrefsListener) {
        self.listeners
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .push(listener);
    }

    /// Returns the flat preference map `{ key: value }`.
    pub fn get_prefs(&self) -> Result<Value> {
        let _guard = self.lock.lock().unwrap_or_else(|e| e.into_inner());
        let doc = self.read_doc_locked()?;
        Ok(Value::Object(doc.prefs))
    }

    /// Applies a partial map `{ key: value }` locally, stamps per-field `updatedAt`, and returns
    /// the resulting flat preference map.
    pub fn save_local_prefs(&self, patch: Map<String, Value>) -> Result<Value> {
        let _guard = self.lock.lock().unwrap_or_else(|e| e.into_inner());
        let mut doc = self.read_doc_locked()?;
        let ts = next_monotonic_ms(doc.updated_at.max(max_field_ts(&doc.field_updated_at)));
        let mut changed = false;
        for (key, value) in patch {
            if value.is_null() {
                if doc.prefs.remove(&key).is_some() {
                    changed = true;
                }
                doc.field_updated_at.insert(key, json!(ts));
                continue;
            }
            if doc.prefs.get(&key) != Some(&value) {
                changed = true;
            }
            doc.prefs.insert(key.clone(), value);
            doc.field_updated_at.insert(key, json!(ts));
        }
        if changed || doc.updated_at == 0 {
            doc.updated_at = ts;
            self.write_doc_locked(&doc)?;
        }
        Ok(Value::Object(doc.prefs))
    }

    fn read_doc_locked(&self) -> Result<StoredPrefsDoc> {
        let path = self.account_dir.join(PREFS_FILE_NAME);
        match fs::read_to_string(&path) {
            Ok(raw) if !raw.trim().is_empty() => Ok(serde_json::from_str(&raw)?),
            Ok(_) => Ok(StoredPrefsDoc::default()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(StoredPrefsDoc::default()),
            Err(e) => Err(QuietError::Io(e)),
        }
    }

    fn write_doc_locked(&self, doc: &StoredPrefsDoc) -> Result<()> {
        fs::create_dir_all(&self.account_dir)?;
        let bytes = serde_json::to_vec_pretty(doc)?;
        atomic_write_bytes(&self.account_dir, PREFS_FILE_NAME, &bytes, None)?;
        Ok(())
    }

    fn emit_prefs(&self, prefs: Value) {
        let listeners = self
            .listeners
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone();
        for listener in listeners {
            listener(prefs.clone());
        }
    }
}

impl SyncAdapter for QuietPrefsAdapter {
    fn export_local(&self, _include_secrets: bool) -> id_client::Result<Value> {
        let _guard = self.lock.lock().unwrap_or_else(|e| e.into_inner());
        let doc = self
            .read_doc_locked()
            .map_err(|e| IdError::Storage(e.to_string()))?;
        serde_json::to_value(&doc).map_err(Into::into)
    }

    fn merge(
        &self,
        local: &Value,
        remote: &Value,
        _include_secrets: bool,
    ) -> id_client::Result<Value> {
        let local_doc: StoredPrefsDoc = serde_json::from_value(local.clone()).unwrap_or_default();
        let remote_doc: StoredPrefsDoc = serde_json::from_value(remote.clone()).unwrap_or_default();

        let mut all_keys = BTreeSet::new();
        all_keys.extend(local_doc.prefs.keys().cloned());
        all_keys.extend(remote_doc.prefs.keys().cloned());
        all_keys.extend(local_doc.field_updated_at.keys().cloned());
        all_keys.extend(remote_doc.field_updated_at.keys().cloned());

        let mut merged = StoredPrefsDoc {
            updated_at: local_doc.updated_at.max(remote_doc.updated_at),
            ..Default::default()
        };

        for key in all_keys {
            let l_ts = local_doc
                .field_updated_at
                .get(&key)
                .and_then(Value::as_i64)
                .unwrap_or_else(|| {
                    if local_doc.prefs.contains_key(&key) {
                        local_doc.updated_at
                    } else {
                        0
                    }
                });
            let r_ts = remote_doc
                .field_updated_at
                .get(&key)
                .and_then(Value::as_i64)
                .unwrap_or_else(|| {
                    if remote_doc.prefs.contains_key(&key) {
                        remote_doc.updated_at
                    } else {
                        0
                    }
                });

            let use_remote = if r_ts != l_ts {
                r_ts > l_ts
            } else {
                // On exact timestamp ties, prefer existing value or remote if local has none.
                !local_doc.prefs.contains_key(&key) && remote_doc.prefs.contains_key(&key)
            };

            let win_ts = l_ts.max(r_ts);
            if win_ts > 0 {
                merged.field_updated_at.insert(key.clone(), json!(win_ts));
            }
            if use_remote {
                if let Some(val) = remote_doc.prefs.get(&key) {
                    merged.prefs.insert(key, val.clone());
                }
            } else if let Some(val) = local_doc.prefs.get(&key) {
                merged.prefs.insert(key, val.clone());
            } else if let Some(val) = remote_doc.prefs.get(&key) {
                merged.prefs.insert(key, val.clone());
            }
        }

        serde_json::to_value(&merged).map_err(Into::into)
    }

    fn apply_remote(&self, payload: &Value, _include_secrets: bool) -> id_client::Result<()> {
        let doc: StoredPrefsDoc = serde_json::from_value(payload.clone()).unwrap_or_default();
        let flat = Value::Object(doc.prefs.clone());
        {
            let _guard = self.lock.lock().unwrap_or_else(|e| e.into_inner());
            self.write_doc_locked(&doc)
                .map_err(|e| IdError::Storage(e.to_string()))?;
        }
        self.emit_prefs(flat);
        Ok(())
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct StorageLocalMeta {
    had_quiet_config: bool,
    last_quiet_hash: String,
    quiet_updated_at: i64,
}

/// Sync adapter for shared `storage/default` bridging Quiet's `S3SyncConfig` (`quiet` + `s3`
/// sections) while preserving sibling sections (`moyu`, `webdav`) untouched via `updatedAt` LWW.
pub struct QuietStorageAdapter {
    account_dir: PathBuf,
    state_dir: Mutex<PathBuf>,
    lock: Mutex<()>,
}

impl QuietStorageAdapter {
    pub fn new(account_dir: PathBuf, initial_state_dir: PathBuf) -> Self {
        Self {
            account_dir,
            state_dir: Mutex::new(initial_state_dir),
            lock: Mutex::new(()),
        }
    }

    pub fn set_state_dir(&self, state_dir: PathBuf) {
        *self.state_dir.lock().unwrap_or_else(|e| e.into_inner()) = state_dir;
    }

    fn current_state_dir(&self) -> PathBuf {
        self.state_dir
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    }

    fn read_shadow(&self) -> Map<String, Value> {
        let path = self.account_dir.join(STORAGE_SHADOW_FILE_NAME);
        fs::read_to_string(&path)
            .ok()
            .and_then(|raw| serde_json::from_str::<Value>(&raw).ok())
            .and_then(|v| v.as_object().cloned())
            .unwrap_or_default()
    }

    fn write_shadow(&self, map: &Map<String, Value>) -> Result<()> {
        fs::create_dir_all(&self.account_dir)?;
        let bytes = serde_json::to_vec_pretty(&Value::Object(map.clone()))?;
        atomic_write_bytes(&self.account_dir, STORAGE_SHADOW_FILE_NAME, &bytes, None)?;
        Ok(())
    }

    fn read_meta(&self) -> StorageLocalMeta {
        let path = self.account_dir.join(STORAGE_META_FILE_NAME);
        fs::read_to_string(&path)
            .ok()
            .and_then(|raw| serde_json::from_str::<StorageLocalMeta>(&raw).ok())
            .unwrap_or_default()
    }

    fn write_meta(&self, meta: &StorageLocalMeta) -> Result<()> {
        fs::create_dir_all(&self.account_dir)?;
        let bytes = serde_json::to_vec_pretty(meta)?;
        atomic_write_bytes(&self.account_dir, STORAGE_META_FILE_NAME, &bytes, None)?;
        Ok(())
    }
}

impl SyncAdapter for QuietStorageAdapter {
    fn export_local(&self, include_secrets: bool) -> id_client::Result<Value> {
        let _guard = self.lock.lock().unwrap_or_else(|e| e.into_inner());
        let state_dir = self.current_state_dir();
        let mut root = self.read_shadow();
        let mut meta = self.read_meta();
        let local_cfg =
            load_sync_config(&state_dir).map_err(|e| IdError::Storage(e.to_string()))?;

        match local_cfg {
            Some(cfg) => {
                let hash = quiet_cfg_fingerprint(&cfg);
                let mut local_updated = false;
                if hash != meta.last_quiet_hash || !meta.had_quiet_config {
                    meta.quiet_updated_at = next_monotonic_ms(meta.quiet_updated_at);
                    meta.last_quiet_hash = hash;
                    meta.had_quiet_config = true;
                    local_updated = true;
                    let _ = self.write_meta(&meta);
                }

                let quiet_val = serialize_quiet_section(&cfg, meta.quiet_updated_at, include_secrets);
                root.insert("quiet".to_string(), quiet_val);

                let existing_s3_ts = root
                    .get("s3")
                    .map(section_updated_at)
                    .unwrap_or(0);
                if local_updated || meta.quiet_updated_at > existing_s3_ts || !root.contains_key("s3") {
                    root.insert(
                        "s3".to_string(),
                        serialize_shared_s3_section(&cfg, meta.quiet_updated_at, include_secrets),
                    );
                }
            }
            None => {
                if meta.had_quiet_config {
                    meta.quiet_updated_at = next_monotonic_ms(meta.quiet_updated_at);
                    meta.last_quiet_hash.clear();
                    meta.had_quiet_config = false;
                    let _ = self.write_meta(&meta);
                    root.insert(
                        "quiet".to_string(),
                        json!({
                            "cleared": true,
                            "updatedAt": meta.quiet_updated_at,
                        }),
                    );
                }
            }
        }

        if !include_secrets {
            scrub_quiet_s3_secrets(&mut root);
        }

        let max_ts = max_root_updated_at(&root).max(meta.quiet_updated_at);
        if max_ts > 0 {
            root.insert("updatedAt".to_string(), json!(max_ts));
        }

        Ok(Value::Object(root))
    }

    fn merge(
        &self,
        local: &Value,
        remote: &Value,
        include_secrets: bool,
    ) -> id_client::Result<Value> {
        let local_map = local.as_object().cloned().unwrap_or_default();
        let remote_map = remote.as_object().cloned().unwrap_or_default();
        let mut keys = BTreeSet::new();
        keys.extend(local_map.keys().cloned());
        keys.extend(remote_map.keys().cloned());

        let mut merged = Map::new();
        for key in keys {
            if key == "updatedAt" {
                continue;
            }
            match (local_map.get(&key), remote_map.get(&key)) {
                (Some(l_val), Some(r_val)) => {
                    let l_ts = section_updated_at(l_val);
                    let r_ts = section_updated_at(r_val);
                    if r_ts >= l_ts {
                        merged.insert(key, r_val.clone());
                    } else {
                        merged.insert(key, l_val.clone());
                    }
                }
                (Some(l_val), None) => {
                    merged.insert(key, l_val.clone());
                }
                (None, Some(r_val)) => {
                    merged.insert(key, r_val.clone());
                }
                (None, None) => {}
            }
        }

        if !include_secrets {
            scrub_quiet_s3_secrets(&mut merged);
        }

        let max_ts = max_root_updated_at(&merged);
        if max_ts > 0 {
            merged.insert("updatedAt".to_string(), json!(max_ts));
        }
        Ok(Value::Object(merged))
    }

    fn apply_remote(&self, payload: &Value, _include_secrets: bool) -> id_client::Result<()> {
        let _guard = self.lock.lock().unwrap_or_else(|e| e.into_inner());
        let state_dir = self.current_state_dir();
        let map = payload.as_object().cloned().unwrap_or_default();
        self.write_shadow(&map)
            .map_err(|e| IdError::Storage(e.to_string()))?;

        let Some(quiet_sec) = map.get("quiet") else {
            return Ok(());
        };
        let mut meta = self.read_meta();
        let remote_ts = section_updated_at(quiet_sec);

        if quiet_sec.get("cleared").and_then(Value::as_bool) == Some(true) {
            if load_sync_config(&state_dir)
                .map_err(|e| IdError::Storage(e.to_string()))?
                .is_some()
            {
                delete_sync_config(&state_dir).map_err(|e| IdError::Storage(e.to_string()))?;
            }
            meta.had_quiet_config = false;
            meta.last_quiet_hash.clear();
            meta.quiet_updated_at = meta.quiet_updated_at.max(remote_ts);
            let _ = self.write_meta(&meta);
            return Ok(());
        }

        let existing =
            load_sync_config(&state_dir).map_err(|e| IdError::Storage(e.to_string()))?;
        let Some(remote_cfg) = deserialize_quiet_section(quiet_sec, existing.as_ref()) else {
            return Ok(());
        };

        let remote_hash = quiet_cfg_fingerprint(&remote_cfg);
        if existing.as_ref() != Some(&remote_cfg) {
            save_sync_config(&state_dir, &remote_cfg)
                .map_err(|e| IdError::Storage(e.to_string()))?;
        }
        meta.had_quiet_config = true;
        meta.last_quiet_hash = remote_hash;
        meta.quiet_updated_at = meta.quiet_updated_at.max(remote_ts);
        let _ = self.write_meta(&meta);
        Ok(())
    }
}

/// High-level Songjian ID coordinator used by Quiet Desktop and Quiet iOS FFI.
pub struct QuietAccountService {
    manager: Arc<IdManager>,
    prefs: Arc<QuietPrefsAdapter>,
    storage: Arc<QuietStorageAdapter>,
}

impl QuietAccountService {
    pub fn new(account_dir: PathBuf, initial_state_dir: PathBuf) -> Result<Arc<Self>> {
        let prefs = Arc::new(QuietPrefsAdapter::new(account_dir.clone()));
        let storage = Arc::new(QuietStorageAdapter::new(
            account_dir.clone(),
            initial_state_dir,
        ));
        let cfg = ManagerConfig::new(APP_ID_QUIET, "Quiet", account_dir);
        let manager = IdManager::new(cfg, prefs.clone())
            .map_err(|e| QuietError::InvalidInput(e.to_string()))?;
        manager.register_secondary_adapter(APP_ID_STORAGE, NAMESPACE_DEFAULT, storage.clone());
        Ok(Arc::new(Self {
            manager,
            prefs,
            storage,
        }))
    }

    /// Testable constructor with an injected HTTP client and `SecretStore`.
    pub fn with_dependencies(
        account_dir: PathBuf,
        initial_state_dir: PathBuf,
        client: IdHttpClient,
        secrets: Arc<dyn SecretStore>,
    ) -> Result<Arc<Self>> {
        let prefs = Arc::new(QuietPrefsAdapter::new(account_dir.clone()));
        let storage = Arc::new(QuietStorageAdapter::new(
            account_dir.clone(),
            initial_state_dir,
        ));
        let cfg = ManagerConfig::new(APP_ID_QUIET, "Quiet", account_dir);
        let manager = IdManager::with_dependencies(cfg, client, secrets, prefs.clone())
            .map_err(|e| QuietError::InvalidInput(e.to_string()))?;
        manager.register_secondary_adapter(APP_ID_STORAGE, NAMESPACE_DEFAULT, storage.clone());
        Ok(Arc::new(Self {
            manager,
            prefs,
            storage,
        }))
    }

    pub fn set_workspace_state_dir(&self, state_dir: PathBuf) {
        self.storage.set_state_dir(state_dir);
    }

    pub fn notify_sync_config_changed(&self) {
        self.manager.notify_local_change();
    }

    pub fn status(&self) -> AccountStatus {
        self.manager.status()
    }

    pub fn subscribe_status(&self, listener: id_client::StatusListener) {
        self.manager.add_status_listener(listener);
    }

    pub fn subscribe_prefs(&self, listener: PrefsListener) {
        self.prefs.subscribe(listener);
    }

    pub fn connect_server(&self, server_url: &str) -> std::result::Result<AccountStatus, IdError> {
        self.manager.connect_server(server_url)
    }

    pub fn handle_deep_link(&self, raw_url: &str) -> std::result::Result<AccountStatus, IdError> {
        self.manager.handle_deep_link(raw_url, APP_ID_QUIET)
    }

    pub fn disconnect_server(&self) -> std::result::Result<AccountStatus, IdError> {
        self.manager.disconnect_server()
    }

    pub fn sign_out(&self) -> std::result::Result<AccountStatus, IdError> {
        self.manager.sign_out()
    }

    pub fn start_browser_sign_in<F>(&self, open_url: F) -> std::result::Result<String, IdError>
    where
        F: FnOnce(&str) -> std::result::Result<(), IdError>,
    {
        self.manager.start_browser_sign_in(open_url)
    }

    pub fn prepare_external_oauth(
        &self,
        redirect_uri: &str,
    ) -> std::result::Result<PendingExternalOAuth, IdError> {
        self.manager.prepare_external_oauth_sign_in(redirect_uri)
    }

    pub fn complete_external_oauth(
        &self,
        callback_url: &str,
    ) -> std::result::Result<AccountStatus, IdError> {
        self.manager.complete_external_oauth_sign_in(callback_url)
    }

    pub fn start_device_sign_in(&self) -> std::result::Result<PendingDeviceFlow, IdError> {
        self.manager.start_device_sign_in()
    }

    pub fn cancel_device_sign_in(&self) -> std::result::Result<AccountStatus, IdError> {
        self.manager.cancel_device_sign_in()
    }

    pub fn login_with_recovery_key(
        &self,
        handle: &str,
        recovery_key: &str,
    ) -> std::result::Result<AccountStatus, IdError> {
        self.manager.login_with_recovery_key(handle, recovery_key)
    }

    pub fn unlock_with_recovery_key(
        &self,
        recovery_key: &str,
    ) -> std::result::Result<AccountStatus, IdError> {
        self.manager.unlock_vault_with_recovery_key(recovery_key)
    }

    pub fn refresh_status(&self) -> std::result::Result<AccountStatus, IdError> {
        self.manager.refresh_status()
    }

    pub fn revoke_session(&self, session_id: &str) -> std::result::Result<AccountStatus, IdError> {
        self.manager.revoke_session(session_id)
    }

    pub fn set_sync_paused(&self, paused: bool) -> std::result::Result<AccountStatus, IdError> {
        self.manager.set_sync_paused(paused)
    }

    pub fn set_include_secrets(
        &self,
        include: bool,
    ) -> std::result::Result<AccountStatus, IdError> {
        self.manager.set_include_secrets(include)
    }

    pub fn sync_now(&self) -> std::result::Result<AccountStatus, IdError> {
        self.manager.sync_now()
    }

    pub fn get_synced_prefs(&self) -> Result<Value> {
        self.prefs.get_prefs()
    }

    pub fn save_local_prefs(&self, patch: Map<String, Value>) -> Result<Value> {
        let updated = self.prefs.save_local_prefs(patch)?;
        self.manager.notify_local_change();
        Ok(updated)
    }
}

fn next_monotonic_ms(previous: i64) -> i64 {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| i64::try_from(d.as_millis()).unwrap_or(i64::MAX))
        .unwrap_or(0);
    now.max(previous.saturating_add(1))
}

fn max_field_ts(map: &Map<String, Value>) -> i64 {
    map.values().filter_map(Value::as_i64).max().unwrap_or(0)
}

fn section_updated_at(val: &Value) -> i64 {
    val.get("updatedAt")
        .or_else(|| val.get("updated_at"))
        .and_then(Value::as_i64)
        .unwrap_or(0)
}

fn max_root_updated_at(map: &Map<String, Value>) -> i64 {
    let mut best = map
        .get("updatedAt")
        .and_then(Value::as_i64)
        .unwrap_or(0);
    for (k, v) in map {
        if k == "updatedAt" {
            continue;
        }
        best = best.max(section_updated_at(v));
    }
    best
}

fn quiet_cfg_fingerprint(cfg: &S3SyncConfig) -> String {
    let canonical = json!({
        "provider": cfg.provider,
        "endpoint": cfg.endpoint,
        "region": cfg.region,
        "bucket": cfg.bucket,
        "prefix": cfg.prefix,
        "force_path_style": cfg.force_path_style,
        "access_key_id": cfg.access_key_id,
        "secret_access_key": cfg.secret_access_key,
        "encryption_key": cfg.encryption_key,
        "media_policy": cfg.media_policy,
        "media_cache_max_bytes": cfg.media_cache_max_bytes,
        "enabled": cfg.enabled,
        "poll_interval_secs": cfg.poll_interval_secs,
    });
    blake3_hex(canonical.to_string().as_bytes())
}

fn serialize_quiet_section(cfg: &S3SyncConfig, updated_at: i64, include_secrets: bool) -> Value {
    let mut obj = Map::new();
    obj.insert("provider".into(), json!(cfg.provider));
    obj.insert("endpoint".into(), json!(cfg.endpoint));
    obj.insert("region".into(), json!(cfg.region));
    obj.insert("bucket".into(), json!(cfg.bucket));
    obj.insert("prefix".into(), json!(cfg.prefix));
    obj.insert("force_path_style".into(), json!(cfg.force_path_style));
    obj.insert("media_policy".into(), json!(cfg.media_policy));
    obj.insert(
        "media_cache_max_bytes".into(),
        json!(cfg.media_cache_max_bytes),
    );
    obj.insert("enabled".into(), json!(cfg.enabled));
    obj.insert("poll_interval_secs".into(), json!(cfg.poll_interval_secs));
    obj.insert("updatedAt".into(), json!(updated_at));
    if include_secrets {
        obj.insert("access_key_id".into(), json!(cfg.access_key_id));
        obj.insert("secret_access_key".into(), json!(cfg.secret_access_key));
        if let Some(enc) = &cfg.encryption_key {
            obj.insert("encryption_key".into(), json!(enc));
        }
    }
    Value::Object(obj)
}

fn serialize_shared_s3_section(
    cfg: &S3SyncConfig,
    updated_at: i64,
    include_secrets: bool,
) -> Value {
    let mut obj = Map::new();
    obj.insert("provider".into(), json!(cfg.provider));
    obj.insert("endpoint".into(), json!(cfg.endpoint));
    obj.insert("region".into(), json!(cfg.region));
    obj.insert("bucket".into(), json!(cfg.bucket));
    obj.insert("prefix".into(), json!(cfg.prefix));
    obj.insert("forcePathStyle".into(), json!(cfg.force_path_style));
    obj.insert("updatedAt".into(), json!(updated_at));
    if include_secrets {
        obj.insert("accessKeyId".into(), json!(cfg.access_key_id));
        obj.insert("secretAccessKey".into(), json!(cfg.secret_access_key));
        if let Some(enc) = &cfg.encryption_key {
            obj.insert("encryptionKey".into(), json!(enc));
        }
    }
    Value::Object(obj)
}

fn scrub_quiet_s3_secrets(root: &mut Map<String, Value>) {
    if let Some(Value::Object(q)) = root.get_mut("quiet") {
        q.remove("access_key_id");
        q.remove("secret_access_key");
        q.remove("encryption_key");
    }
    if let Some(Value::Object(s3)) = root.get_mut("s3") {
        s3.remove("accessKeyId");
        s3.remove("secretAccessKey");
        s3.remove("encryptionKey");
    }
}

fn deserialize_quiet_section(sec: &Value, existing: Option<&S3SyncConfig>) -> Option<S3SyncConfig> {
    let obj = sec.as_object()?;
    let endpoint = obj.get("endpoint")?.as_str()?.trim().to_string();
    let bucket = obj.get("bucket")?.as_str()?.trim().to_string();
    if endpoint.is_empty() || bucket.is_empty() {
        return None;
    }

    let defaults = existing.cloned().unwrap_or_else(|| {
        serde_json::from_value(json!({
            "endpoint": endpoint,
            "bucket": bucket,
            "access_key_id": "",
            "secret_access_key": "",
        }))
        .unwrap()
    });

    let same_target = existing.is_some_and(|e| e.endpoint == endpoint && e.bucket == bucket);
    let remote_ak = obj
        .get("access_key_id")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let remote_sk = obj
        .get("secret_access_key")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let access_key_id = if !remote_ak.is_empty() {
        remote_ak
    } else if same_target {
        existing.map(|e| e.access_key_id.clone()).unwrap_or_default()
    } else {
        String::new()
    };
    let secret_access_key = if !remote_sk.is_empty() {
        remote_sk
    } else if same_target {
        existing
            .map(|e| e.secret_access_key.clone())
            .unwrap_or_default()
    } else {
        String::new()
    };
    let encryption_key = match obj.get("encryption_key").and_then(Value::as_str) {
        Some(k) if !k.trim().is_empty() => Some(k.trim().to_string()),
        _ if same_target => existing.and_then(|e| e.encryption_key.clone()),
        _ => None,
    };

    // Preserve device-local media policy on iOS vs Desktop when switching devices.
    let media_policy = if cfg!(target_os = "ios") {
        existing.map(|e| e.media_policy).unwrap_or(MediaSyncPolicy::OnDemand)
    } else {
        obj.get("media_policy")
            .and_then(|v| serde_json::from_value::<MediaSyncPolicy>(v.clone()).ok())
            .unwrap_or(defaults.media_policy)
    };

    Some(S3SyncConfig {
        provider: obj
            .get("provider")
            .and_then(Value::as_str)
            .unwrap_or(&defaults.provider)
            .to_string(),
        endpoint,
        region: obj
            .get("region")
            .and_then(Value::as_str)
            .unwrap_or(&defaults.region)
            .to_string(),
        bucket,
        prefix: obj
            .get("prefix")
            .and_then(Value::as_str)
            .unwrap_or(&defaults.prefix)
            .to_string(),
        force_path_style: obj
            .get("force_path_style")
            .and_then(Value::as_bool)
            .unwrap_or(defaults.force_path_style),
        access_key_id,
        secret_access_key,
        encryption_key,
        media_policy,
        media_cache_max_bytes: obj
            .get("media_cache_max_bytes")
            .and_then(Value::as_u64)
            .unwrap_or(defaults.media_cache_max_bytes),
        device_name: defaults.device_name,
        device_id: defaults.device_id,
        enabled: obj
            .get("enabled")
            .and_then(Value::as_bool)
            .unwrap_or(defaults.enabled),
        poll_interval_secs: obj
            .get("poll_interval_secs")
            .and_then(Value::as_u64)
            .unwrap_or(defaults.poll_interval_secs),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn prefs_adapter_merges_per_field_updated_at() {
        let dir = tempdir().unwrap();
        let adapter = QuietPrefsAdapter::new(dir.path().to_path_buf());
        let mut patch = Map::new();
        patch.insert("theme".into(), json!("ink"));
        patch.insert("feedName".into(), json!("Notes"));
        let saved = adapter.save_local_prefs(patch).unwrap();
        assert_eq!(saved["theme"], "ink");

        let local = adapter.export_local(false).unwrap();
        let remote = json!({
            "prefs": {
                "theme": "paper",
                "language": "zh"
            },
            "fieldUpdatedAt": {
                "theme": 1,
                "language": 9_999_999_999_999i64
            },
            "updatedAt": 9_999_999_999_999i64
        });

        let merged = adapter.merge(&local, &remote, false).unwrap();
        assert_eq!(merged["prefs"]["theme"], "ink");
        assert_eq!(merged["prefs"]["feedName"], "Notes");
        assert_eq!(merged["prefs"]["language"], "zh");
    }

    #[test]
    fn storage_adapter_preserves_moyu_webdav_and_gates_secrets() {
        let account_dir = tempdir().unwrap();
        let state_dir = tempdir().unwrap();
        let adapter = QuietStorageAdapter::new(
            account_dir.path().to_path_buf(),
            state_dir.path().to_path_buf(),
        );

        let enc_key = crate::sync::generate_encryption_key();
        let remote_payload = json!({
            "moyu": {
                "libraryDir": "/Books",
                "updatedAt": 100
            },
            "webdav": {
                "endpoint": "https://dav.example.com",
                "updatedAt": 100
            },
            "quiet": {
                "provider": "r2",
                "endpoint": "https://r2.example.com",
                "region": "auto",
                "bucket": "quiet-vault",
                "prefix": "notes/",
                "force_path_style": true,
                "access_key_id": "AK-REMOTE",
                "secret_access_key": "SK-REMOTE",
                "encryption_key": enc_key,
                "enabled": true,
                "updatedAt": 200
            },
            "updatedAt": 200
        });

        adapter.apply_remote(&remote_payload, true).unwrap();
        let restored = load_sync_config(state_dir.path()).unwrap().unwrap();
        assert_eq!(restored.endpoint, "https://r2.example.com");
        assert_eq!(restored.bucket, "quiet-vault");
        assert_eq!(restored.access_key_id, "AK-REMOTE");
        assert_eq!(restored.secret_access_key, "SK-REMOTE");

        // Export with include_secrets=false keeps sibling moyu/webdav while scrubbing quiet/s3 secrets.
        let exported_no_secrets = adapter.export_local(false).unwrap();
        assert_eq!(exported_no_secrets["moyu"]["libraryDir"], "/Books");
        assert_eq!(
            exported_no_secrets["webdav"]["endpoint"],
            "https://dav.example.com"
        );
        assert!(exported_no_secrets["quiet"].get("access_key_id").is_none());
        assert!(exported_no_secrets["s3"].get("secretAccessKey").is_none());

        // Export with include_secrets=true emits secrets.
        let exported_with_secrets = adapter.export_local(true).unwrap();
        assert_eq!(exported_with_secrets["quiet"]["access_key_id"], "AK-REMOTE");
        assert_eq!(exported_with_secrets["s3"]["secretAccessKey"], "SK-REMOTE");
    }
}
