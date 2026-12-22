//! Sync configuration, device identity, pairing URI (`quiet-sync://v1/...`), and QR SVG rendering.

use std::fs;
use std::path::Path;

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use qrcode::QrCode;
use serde::{Deserialize, Serialize};

use crate::error::{QuietError, Result};
use crate::fs_atomic::atomic_write_bytes;

pub const DEFAULT_MEDIA_CACHE_MAX_BYTES: u64 = 1024 * 1024 * 1024; // 1 GiB
pub const DEFAULT_POLL_INTERVAL_SECS: u64 = 60;
const PAIRING_PREFIX: &str = "quiet-sync://v1/";
const CONFIG_REL_PATH: &str = "sync/config.json";

/// Policy controlling how `assets/` binaries are downloaded during sync.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum MediaSyncPolicy {
    /// Download all remote assets in the background (default on macOS Desktop & CLI).
    #[default]
    Eager,
    /// Register asset metadata during sync and download on demand when viewed, with LRU eviction (default on iOS).
    OnDemand,
}

/// S3-compatible sync configuration (Cloudflare R2 first-class, also AWS S3 / MinIO / Aliyun OSS / Tencent COS).
#[derive(Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct S3SyncConfig {
    /// Provider hint: `"r2"`, `"s3"`, `"oss"`, `"minio"`, or `"custom"`.
    #[serde(default = "default_provider")]
    pub provider: String,
    /// Full HTTPS endpoint URL (e.g. `https://<account_id>.r2.cloudflarestorage.com`).
    pub endpoint: String,
    /// Region name (Cloudflare R2 uses `"auto"`).
    #[serde(default = "default_region")]
    pub region: String,
    /// Bucket name.
    pub bucket: String,
    /// Optional key prefix inside the bucket (normalized without leading slash).
    #[serde(default)]
    pub prefix: String,
    /// Use path-style S3 URLs (`https://endpoint/bucket/key`). Recommended for R2 & MinIO.
    #[serde(default = "default_true")]
    pub force_path_style: bool,
    pub access_key_id: String,
    pub secret_access_key: String,
    /// Optional 32-byte base64url master key for client-side XChaCha20-Poly1305 E2EE.
    #[serde(default)]
    pub encryption_key: Option<String>,
    #[serde(default)]
    pub media_policy: MediaSyncPolicy,
    #[serde(default = "default_media_cache_max_bytes")]
    pub media_cache_max_bytes: u64,
    #[serde(default = "default_device_name")]
    pub device_name: String,
    #[serde(default = "generate_device_id")]
    pub device_id: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default = "default_poll_interval_secs")]
    pub poll_interval_secs: u64,
}

// Custom Debug implementation to ensure secrets are never logged or printed in errors/tests.
impl std::fmt::Debug for S3SyncConfig {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("S3SyncConfig")
            .field("provider", &self.provider)
            .field("endpoint", &self.endpoint)
            .field("region", &self.region)
            .field("bucket", &self.bucket)
            .field("prefix", &self.prefix)
            .field("force_path_style", &self.force_path_style)
            .field("access_key_id", &mask_secret(&self.access_key_id))
            .field("secret_access_key", &"[REDACTED]")
            .field(
                "encryption_key",
                &self.encryption_key.as_ref().map(|_| "[REDACTED]"),
            )
            .field("media_policy", &self.media_policy)
            .field("media_cache_max_bytes", &self.media_cache_max_bytes)
            .field("device_name", &self.device_name)
            .field("device_id", &self.device_id)
            .field("enabled", &self.enabled)
            .field("poll_interval_secs", &self.poll_interval_secs)
            .finish()
    }
}

fn mask_secret(s: &str) -> String {
    if s.len() <= 6 {
        "***".to_string()
    } else {
        format!("{}...{}", &s[..3], &s[s.len() - 3..])
    }
}

fn default_provider() -> String {
    "r2".to_string()
}

fn default_region() -> String {
    "auto".to_string()
}

fn default_true() -> bool {
    true
}

fn default_media_cache_max_bytes() -> u64 {
    DEFAULT_MEDIA_CACHE_MAX_BYTES
}

fn default_poll_interval_secs() -> u64 {
    DEFAULT_POLL_INTERVAL_SECS
}

/// Generates a stable 8-character lowercase hex device identifier.
pub fn generate_device_id() -> String {
    let mut bytes = [0u8; 4];
    let _ = getrandom::getrandom(&mut bytes);
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// Generates a cryptographically random 32-byte base64url E2EE master key.
pub fn generate_encryption_key() -> String {
    let mut key = [0u8; 32];
    getrandom::getrandom(&mut key).expect("OS CSPRNG unavailable");
    URL_SAFE_NO_PAD.encode(key)
}

/// Returns a clean human-friendly default device label.
pub fn default_device_name() -> String {
    #[cfg(target_os = "ios")]
    {
        "iPhone".to_string()
    }
    #[cfg(not(target_os = "ios"))]
    {
        std::env::var("HOSTNAME")
            .or_else(|_| std::env::var("COMPUTERNAME"))
            .ok()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| {
                #[cfg(target_os = "macos")]
                {
                    "Mac".to_string()
                }
                #[cfg(not(target_os = "macos"))]
                {
                    "Desktop".to_string()
                }
            })
    }
}

impl S3SyncConfig {
    /// Normalizes fields and validates required connection parameters.
    pub fn normalized_and_validated(&self) -> Result<Self> {
        let mut cfg = self.clone();
        cfg.provider = cfg.provider.trim().to_ascii_lowercase();
        if cfg.provider.is_empty() {
            cfg.provider = "r2".to_string();
        }
        cfg.endpoint = cfg.endpoint.trim().trim_end_matches('/').to_string();
        if cfg.endpoint.is_empty()
            || (!cfg.endpoint.starts_with("https://") && !cfg.endpoint.starts_with("http://"))
        {
            return Err(QuietError::InvalidInput(
                "sync endpoint must start with https:// or http://".to_string(),
            ));
        }
        cfg.region = cfg.region.trim().to_string();
        if cfg.region.is_empty() {
            cfg.region = if cfg.provider == "r2" {
                "auto".to_string()
            } else {
                "us-east-1".to_string()
            };
        }
        cfg.bucket = cfg.bucket.trim().trim_matches('/').to_string();
        if cfg.bucket.is_empty() {
            return Err(QuietError::InvalidInput(
                "sync bucket cannot be empty".to_string(),
            ));
        }
        let clean_prefix = cfg.prefix.trim().trim_matches('/');
        cfg.prefix = if clean_prefix.is_empty() {
            String::new()
        } else {
            format!("{clean_prefix}/")
        };
        cfg.access_key_id = cfg.access_key_id.trim().to_string();
        cfg.secret_access_key = cfg.secret_access_key.trim().to_string();
        if cfg.access_key_id.is_empty() || cfg.secret_access_key.is_empty() {
            return Err(QuietError::InvalidInput(
                "access_key_id and secret_access_key are required".to_string(),
            ));
        }
        if let Some(ref raw_key) = cfg.encryption_key {
            let trimmed = raw_key.trim();
            if trimmed.is_empty() {
                cfg.encryption_key = None;
            } else {
                // Validate key decodes to exactly 32 bytes.
                let _ = crate::sync::crypto::decode_encryption_key(trimmed)?;
                cfg.encryption_key = Some(trimmed.to_string());
            }
        }
        cfg.device_name = cfg.device_name.trim().to_string();
        if cfg.device_name.is_empty() {
            cfg.device_name = default_device_name();
        }
        cfg.device_id = cfg
            .device_id
            .trim()
            .chars()
            .filter(|c| c.is_ascii_alphanumeric())
            .map(|c| c.to_ascii_lowercase())
            .take(12)
            .collect();
        if cfg.device_id.is_empty() {
            cfg.device_id = generate_device_id();
        }
        if cfg.media_cache_max_bytes == 0 {
            cfg.media_cache_max_bytes = DEFAULT_MEDIA_CACHE_MAX_BYTES;
        }
        if cfg.poll_interval_secs < 10 {
            cfg.poll_interval_secs = 10;
        }
        Ok(cfg)
    }

    /// Returns a bucket-relative object key with the configured prefix applied.
    pub fn prefixed_key(&self, rel_key: &str) -> String {
        let trimmed = rel_key.trim_start_matches('/');
        if self.prefix.is_empty() {
            trimmed.to_string()
        } else {
            format!("{}{}", self.prefix, trimmed)
        }
    }

    /// Strips the configured prefix from a bucket object key.
    pub fn strip_prefix<'a>(&self, full_key: &'a str) -> Option<&'a str> {
        if self.prefix.is_empty() {
            Some(full_key)
        } else {
            full_key.strip_prefix(&self.prefix)
        }
    }
}

/// Persisted configuration helper (stored in `state_dir/sync/config.json` with 0600 permissions).
pub fn load_sync_config(state_dir: &Path) -> Result<Option<S3SyncConfig>> {
    let abs = state_dir.join(CONFIG_REL_PATH);
    if !abs.is_file() {
        return Ok(None);
    }
    let text = fs::read_to_string(abs)?;
    let cfg: S3SyncConfig = serde_json::from_str(&text)?;
    Ok(Some(cfg))
}

pub fn save_sync_config(state_dir: &Path, config: &S3SyncConfig) -> Result<S3SyncConfig> {
    let validated = config.normalized_and_validated()?;
    let bytes = serde_json::to_vec_pretty(&validated)?;
    atomic_write_bytes(state_dir, CONFIG_REL_PATH, &bytes, None)?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let abs = state_dir.join(CONFIG_REL_PATH);
        let _ = fs::set_permissions(&abs, fs::Permissions::from_mode(0o600));
    }

    Ok(validated)
}

pub fn delete_sync_config(state_dir: &Path) -> Result<()> {
    let abs = state_dir.join(CONFIG_REL_PATH);
    if abs.exists() {
        fs::remove_file(abs)?;
    }
    Ok(())
}

/// Compact payload embedded in `quiet-sync://v1/<base64url>` for one-scan mobile pairing.
#[derive(Serialize, Deserialize)]
struct PairingWirePayload {
    p: String, // provider
    e: String, // endpoint
    r: String, // region
    b: String, // bucket
    #[serde(default, skip_serializing_if = "String::is_empty")]
    x: String, // prefix
    #[serde(default = "default_true")]
    f: bool, // force_path_style
    a: String, // access_key_id
    s: String, // secret_access_key
    #[serde(default, skip_serializing_if = "Option::is_none")]
    k: Option<String>, // encryption_key
}

/// Exported pairing URI + crisp inline SVG QR code for Desktop → iPhone pairing.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SyncPairingPayload {
    pub uri: String,
    pub qr_svg: String,
    pub encrypted: bool,
}

/// Encodes an `S3SyncConfig` into a compact `quiet-sync://v1/...` URI and SVG QR code.
pub fn export_pairing_payload(config: &S3SyncConfig) -> Result<SyncPairingPayload> {
    let valid = config.normalized_and_validated()?;
    let wire = PairingWirePayload {
        p: valid.provider,
        e: valid.endpoint,
        r: valid.region,
        b: valid.bucket,
        x: valid.prefix.trim_end_matches('/').to_string(),
        f: valid.force_path_style,
        a: valid.access_key_id,
        s: valid.secret_access_key,
        k: valid.encryption_key.clone(),
    };
    let json = serde_json::to_vec(&wire)?;
    let uri = format!("{PAIRING_PREFIX}{}", URL_SAFE_NO_PAD.encode(json));
    let qr_svg = render_qr_svg(&uri)?;
    Ok(SyncPairingPayload {
        uri,
        qr_svg,
        encrypted: valid.encryption_key.is_some(),
    })
}

/// Parses a `quiet-sync://v1/...` URI into an `S3SyncConfig` with a fresh device identity.
pub fn import_pairing_uri(
    uri: &str,
    device_name: Option<&str>,
    media_policy: MediaSyncPolicy,
) -> Result<S3SyncConfig> {
    // URIs pasted from chat apps or notes often arrive wrapped in Markdown code fences or quotes,
    // with soft-wrap line breaks or `=` padding. Locate the prefix anywhere in the input, then
    // collect base64url characters up to the first character that can't be part of the payload.
    let compact: String = uri.chars().filter(|c| !c.is_whitespace()).collect();
    let start = compact.find(PAIRING_PREFIX).ok_or_else(|| {
        QuietError::InvalidInput("pairing URI must contain quiet-sync://v1/".to_string())
    })?;
    let encoded: String = compact[start + PAIRING_PREFIX.len()..]
        .chars()
        .take_while(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect();
    let json = URL_SAFE_NO_PAD
        .decode(&encoded)
        .map_err(|_| QuietError::InvalidInput("invalid base64url in pairing URI".to_string()))?;
    let wire: PairingWirePayload = serde_json::from_slice(&json)
        .map_err(|_| QuietError::InvalidInput("malformed pairing URI payload".to_string()))?;

    let cfg = S3SyncConfig {
        provider: wire.p,
        endpoint: wire.e,
        region: wire.r,
        bucket: wire.b,
        prefix: wire.x,
        force_path_style: wire.f,
        access_key_id: wire.a,
        secret_access_key: wire.s,
        encryption_key: wire.k,
        media_policy,
        media_cache_max_bytes: DEFAULT_MEDIA_CACHE_MAX_BYTES,
        device_name: device_name
            .map(ToOwned::to_owned)
            .unwrap_or_else(default_device_name),
        device_id: generate_device_id(),
        enabled: true,
        poll_interval_secs: DEFAULT_POLL_INTERVAL_SECS,
    };
    cfg.normalized_and_validated()
}

/// Renders a crisp, minimal standalone SVG QR code with a quiet zone (zero external dependencies).
pub fn render_qr_svg(content: &str) -> Result<String> {
    let code = QrCode::new(content.as_bytes())
        .map_err(|e| QuietError::Sync(format!("failed to generate QR code: {e}")))?;
    let width = code.width();
    let quiet_zone = 4usize;
    let total = width + quiet_zone * 2;

    let mut path = String::with_capacity(width * width * 6);
    for y in 0..width {
        for x in 0..width {
            if code[(x, y)] == qrcode::Color::Dark {
                let px = x + quiet_zone;
                let py = y + quiet_zone;
                path.push_str(&format!("M{px},{py}h1v1h-1z"));
            }
        }
    }

    Ok(format!(
        r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {total} {total}" shape-rendering="crispEdges"><rect width="{total}" height="{total}" fill="#ffffff"/><path d="{path}" fill="#191919"/></svg>"##
    ))
}

/// Runtime options for a single sync invocation.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct SyncOptions {
    #[serde(default)]
    pub dry_run: bool,
    #[serde(default)]
    pub compact: bool,
    #[serde(default)]
    pub pull_only: bool,
    #[serde(default)]
    pub push_only: bool,
}

/// Conflict record surfaced to UI / CLI when the same line was edited concurrently offline.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SyncConflict {
    pub rel_path: String,
    pub conflict_copy_path: String,
    pub remote_device: String,
    pub detected_ms: i64,
}

/// Real-time sync progress update emitted during long transfers (CLI / Desktop / iOS).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SyncProgress {
    /// Phase identifier: `"listing"`, `"pulling_ops"`, `"pulling_assets"`,
    /// `"pushing_blobs"`, `"pushing_assets"`, `"committing"`, `"compacting"`.
    pub phase: String,
    pub done: usize,
    pub total: usize,
    pub bytes_done: u64,
    pub bytes_total: u64,
}

/// Summary report returned after each sync run.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct SyncReport {
    pub pulled_ops: usize,
    pub pulled_files: usize,
    pub pulled_deletes: usize,
    pub pulled_assets: usize,
    pub auto_merged: usize,
    pub conflicts: Vec<SyncConflict>,
    pub pushed_files: usize,
    pub pushed_deletes: usize,
    pub pushed_assets: usize,
    pub compacted: bool,
    pub dry_run: bool,
    pub elapsed_ms: u64,
}

/// Read-only status summary for Settings UI & `quiet sync status`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SyncStatus {
    pub configured: bool,
    pub enabled: bool,
    /// `true` when another sync cycle currently holds the workspace sync lock.
    #[serde(default)]
    pub syncing: bool,
    pub provider: Option<String>,
    pub endpoint: Option<String>,
    pub bucket: Option<String>,
    pub encrypted: bool,
    pub media_policy: MediaSyncPolicy,
    pub device_name: Option<String>,
    pub device_id: Option<String>,
    pub last_sync_ms: Option<i64>,
    pub last_error: Option<String>,
    pub tracked_files: usize,
    pub remote_assets: usize,
    pub cached_assets: usize,
    pub applied_ops: usize,
    pub pending_local_changes: usize,
    pub state_dir: String,
    pub recent_conflicts: Vec<SyncConflict>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pairing_uri_and_qr_roundtrip_preserves_config_with_fresh_device_id() {
        let key = generate_encryption_key();
        let cfg = S3SyncConfig {
            provider: "r2".into(),
            endpoint: "https://acct123.r2.cloudflarestorage.com/".into(),
            region: "auto".into(),
            bucket: "quiet-vault".into(),
            prefix: "/notes/".into(),
            force_path_style: true,
            access_key_id: "AKIA_TEST_123456".into(),
            secret_access_key: "SECRET_TEST_XYZ".into(),
            encryption_key: Some(key.clone()),
            media_policy: MediaSyncPolicy::Eager,
            media_cache_max_bytes: DEFAULT_MEDIA_CACHE_MAX_BYTES,
            device_name: "MacBook".into(),
            device_id: "mac00001".into(),
            enabled: true,
            poll_interval_secs: 60,
        };

        let pairing = export_pairing_payload(&cfg).unwrap();
        assert!(pairing.uri.starts_with("quiet-sync://v1/"));
        assert!(pairing.qr_svg.starts_with("<svg "));
        assert!(pairing.encrypted);

        let imported =
            import_pairing_uri(&pairing.uri, Some("iPhone"), MediaSyncPolicy::OnDemand).unwrap();
        assert_eq!(
            imported.endpoint,
            "https://acct123.r2.cloudflarestorage.com"
        );
        assert_eq!(imported.bucket, "quiet-vault");
        assert_eq!(imported.prefix, "notes/");
        assert_eq!(imported.encryption_key.as_deref(), Some(key.as_str()));
        assert_eq!(imported.media_policy, MediaSyncPolicy::OnDemand);
        assert_eq!(imported.device_name, "iPhone");
        assert_ne!(imported.device_id, "mac00001");

        // Debug representation must never leak secret key or encryption key.
        let dbg = format!("{imported:?}");
        assert!(!dbg.contains("SECRET_TEST_XYZ"));
        assert!(!dbg.contains(&key));
    }

    #[test]
    fn pairing_uri_import_tolerates_wrapped_whitespace_and_padding() {
        let cfg = S3SyncConfig {
            provider: "r2".into(),
            endpoint: "https://acct123.r2.cloudflarestorage.com".into(),
            region: "auto".into(),
            bucket: "quiet-vault".into(),
            prefix: String::new(),
            force_path_style: true,
            access_key_id: "AKIA_TEST_123456".into(),
            secret_access_key: "SECRET_TEST_XYZ".into(),
            encryption_key: None,
            media_policy: MediaSyncPolicy::Eager,
            media_cache_max_bytes: DEFAULT_MEDIA_CACHE_MAX_BYTES,
            device_name: "MacBook".into(),
            device_id: "mac00001".into(),
            enabled: true,
            poll_interval_secs: 60,
        };
        let uri = export_pairing_payload(&cfg).unwrap().uri;
        let mid = PAIRING_PREFIX.len() + 10;
        let mangled = format!(
            " {}\n  {}\r\n{}== \n",
            &uri[..12],
            &uri[12..mid],
            &uri[mid..]
        );

        let imported = import_pairing_uri(&mangled, None, MediaSyncPolicy::OnDemand).unwrap();
        assert_eq!(imported.bucket, "quiet-vault");
        assert_eq!(imported.access_key_id, "AKIA_TEST_123456");

        // Whole chat message copied, including a Markdown code fence around the URI.
        let fenced = format!("\u{60}\u{60}\u{60}text\n{uri}\n\u{60}\u{60}\u{60}\n");
        let imported = import_pairing_uri(&fenced, None, MediaSyncPolicy::OnDemand).unwrap();
        assert_eq!(imported.bucket, "quiet-vault");

        assert!(
            import_pairing_uri("https://example.com", None, MediaSyncPolicy::OnDemand).is_err()
        );

        let truncated = &uri[..uri.len() - 6];
        assert!(import_pairing_uri(truncated, None, MediaSyncPolicy::OnDemand).is_err());
    }
}
