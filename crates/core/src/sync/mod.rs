//! Cross-device Log-Structured CAS synchronization (`DESIGN.md` §4).

pub mod config;
pub mod crypto;
pub mod engine;
pub mod hlc;
pub mod transport;

use std::path::PathBuf;

pub use config::{
    default_device_name, delete_sync_config, export_pairing_payload, generate_device_id,
    generate_encryption_key, import_pairing_uri, load_sync_config, render_qr_svg, save_sync_config,
    MediaSyncPolicy, S3SyncConfig, SyncConflict, SyncOptions, SyncPairingPayload, SyncProgress,
    SyncReport, SyncStatus, DEFAULT_MEDIA_CACHE_MAX_BYTES, DEFAULT_POLL_INTERVAL_SECS,
};
pub use engine::SyncProgressFn;
pub use transport::{InMemoryTransport, RemoteObjectInfo, S3Transport, SyncTransport};

use crate::error::{QuietError, Result};
use crate::workspace::Workspace;

impl Workspace {
    /// Reads the saved S3/R2 sync configuration from device-local `state_dir`.
    /// Never blocks behind an active sync cycle (config is written atomically).
    pub fn sync_config(&self) -> Result<Option<S3SyncConfig>> {
        let _guard = self.try_lock_sync().ok();
        load_sync_config(self.state_dir())
    }

    /// Validates and saves the S3/R2 sync configuration into device-local `state_dir` (`0600`).
    pub fn save_sync_config(&self, config: &S3SyncConfig) -> Result<S3SyncConfig> {
        let _guard = self.lock_sync();
        save_sync_config(self.state_dir(), config)
    }

    /// Removes the saved sync configuration from device-local `state_dir`.
    pub fn clear_sync_config(&self) -> Result<()> {
        let _guard = self.lock_sync();
        delete_sync_config(self.state_dir())
    }

    /// Returns a read-only sync status summary (zero network calls).
    /// Never blocks behind an active sync cycle; sets `status.syncing = true`
    /// when another sync operation currently holds the lock.
    pub fn sync_status(&self) -> Result<SyncStatus> {
        let guard = self.try_lock_sync().ok();
        let syncing = guard.is_none();
        let cfg = load_sync_config(self.state_dir())?;
        let mut status = engine::build_sync_status(self, cfg.as_ref())?;
        status.syncing = syncing;
        Ok(status)
    }

    /// Verifies bucket reachability and credentials for the given configuration.
    pub fn test_sync_connection(&self, config: &S3SyncConfig) -> Result<()> {
        let transport = S3Transport::new(config.clone())?;
        transport.test_connection()
    }

    /// Exports a `quiet-sync://v1/...` URI + crisp SVG QR code for pairing another device.
    pub fn export_sync_pairing(&self) -> Result<SyncPairingPayload> {
        let _guard = self.try_lock_sync().ok();
        let cfg = load_sync_config(self.state_dir())?.ok_or_else(|| {
            QuietError::InvalidInput("sync is not configured for this workspace".to_string())
        })?;
        export_pairing_payload(&cfg)
    }

    /// Imports a `quiet-sync://v1/...` pairing URI and saves it with a fresh device identity.
    /// Also removes untouched first-launch starter onboarding docs so pairing with an existing
    /// desktop workspace never pushes starter docs into the shared bucket.
    pub fn import_sync_pairing(
        &self,
        uri: &str,
        device_name: Option<&str>,
        media_policy: MediaSyncPolicy,
    ) -> Result<S3SyncConfig> {
        let _guard = self.lock_sync();
        let cfg = import_pairing_uri(uri, device_name, media_policy)?;
        let saved = save_sync_config(self.state_dir(), &cfg)?;
        let _ = self.prune_untouched_starter_docs();
        Ok(saved)
    }

    /// Runs a full sync cycle using the workspace's saved S3/R2 configuration.
    pub fn sync_now(&self, options: &SyncOptions) -> Result<SyncReport> {
        self.sync_now_with_progress(options, None)
    }

    /// Runs a full sync cycle with an optional real-time progress callback.
    pub fn sync_now_with_progress(
        &self,
        options: &SyncOptions,
        progress: Option<&SyncProgressFn<'_>>,
    ) -> Result<SyncReport> {
        let _guard = self.lock_sync();
        let cfg = load_sync_config(self.state_dir())?.ok_or_else(|| {
            QuietError::InvalidInput(
                "sync is not configured; run `quiet sync init` or open Settings -> Sync"
                    .to_string(),
            )
        })?;
        let transport = S3Transport::new(cfg.clone())?;
        engine::run_sync(self, &transport, &cfg, options, progress)
    }

    /// Runs a sync cycle against an injected `SyncTransport` (used by tests & custom backends).
    pub fn sync_with_transport(
        &self,
        transport: &dyn SyncTransport,
        config: &S3SyncConfig,
        options: &SyncOptions,
    ) -> Result<SyncReport> {
        let _guard = self.lock_sync();
        engine::run_sync(self, transport, config, options, None)
    }

    /// Resolves a workspace asset path, downloading it on demand from remote storage if it is
    /// missing locally (e.g. iOS `on_demand` media mode) and enforcing LRU cache limits.
    ///
    /// Downloads run concurrently without holding `sync_lock` so scrolling thumbnails and
    /// background sync cycles never block each other.
    pub fn ensure_asset_available(&self, asset_rel: &str) -> Result<PathBuf> {
        // Fast path: check disk first without touching config or sync state.
        let clean = asset_rel.trim().trim_start_matches('/');
        let rel = if clean.starts_with("assets/") {
            clean.to_string()
        } else {
            format!("assets/{clean}")
        };
        if let Ok(abs) = crate::fs_atomic::resolve_safe_path(self.root(), &rel) {
            if abs.is_file() {
                return Ok(abs);
            }
        }

        let cfg = load_sync_config(self.state_dir())?;
        let transport = match cfg.as_ref() {
            Some(c) => Some(S3Transport::new(c.clone())?),
            None => None,
        };
        let transport_ref: Option<&dyn SyncTransport> =
            transport.as_ref().map(|t| t as &dyn SyncTransport);
        engine::ensure_asset_available_with_transport(self, &rel, transport_ref, cfg.as_ref())
    }

    /// Testable variant of `ensure_asset_available` accepting an injected `SyncTransport`.
    pub fn ensure_asset_available_with_transport(
        &self,
        asset_rel: &str,
        transport: &dyn SyncTransport,
        config: &S3SyncConfig,
    ) -> Result<PathBuf> {
        engine::ensure_asset_available_with_transport(
            self,
            asset_rel,
            Some(transport),
            Some(config),
        )
    }
}

#[cfg(test)]
mod lock_tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn sync_status_and_config_do_not_block_while_sync_lock_is_held() {
        let dir = tempdir().unwrap();
        let ws = Workspace::open(dir.path()).unwrap();

        let cfg = S3SyncConfig {
            provider: "r2".to_string(),
            endpoint: "https://example.r2.cloudflarestorage.com".to_string(),
            region: "auto".to_string(),
            bucket: "quiet-test".to_string(),
            prefix: String::new(),
            force_path_style: true,
            access_key_id: "ak".to_string(),
            secret_access_key: "sk".to_string(),
            encryption_key: None,
            media_policy: MediaSyncPolicy::Eager,
            media_cache_max_bytes: DEFAULT_MEDIA_CACHE_MAX_BYTES,
            device_name: "Mac".to_string(),
            device_id: generate_device_id(),
            enabled: true,
            poll_interval_secs: DEFAULT_POLL_INTERVAL_SECS,
        };
        ws.save_sync_config(&cfg).unwrap();

        let idle = ws.sync_status().unwrap();
        assert!(idle.configured);
        assert!(!idle.syncing);

        // Hold the sync mutex as `sync_now_with_progress` does during an active sync cycle.
        let _active_guard = ws.lock_sync();
        let while_syncing = ws.sync_status().unwrap();
        assert!(while_syncing.configured);
        assert!(while_syncing.syncing);
        assert_eq!(while_syncing.bucket.as_deref(), Some("quiet-test"));

        let read_cfg = ws.sync_config().unwrap();
        assert!(read_cfg.is_some());
    }
}
