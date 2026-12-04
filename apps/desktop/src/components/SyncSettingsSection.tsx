import { useEffect, useState } from "react";
import { Check, Copy, KeyRound, QrCode, RefreshCw, ShieldCheck, Trash2 } from "lucide-react";
import { api } from "../api";
import type {
  MediaSyncPolicy,
  S3SyncConfig,
  SyncPairingPayload,
  SyncProgress,
  SyncReport,
  SyncStatus,
} from "../types";
import { useDateFormat } from "../settings/dateFormat";
import { formatTimestamp } from "../utils/format";
import { ICON_SM, ICON_STROKE } from "../ui/icons";

const PROVIDERS = [
  {
    id: "r2",
    label: "Cloudflare R2",
    defaultRegion: "auto",
    forcePathStyle: true,
    endpointPlaceholder: "https://<account-id>.r2.cloudflarestorage.com",
  },
  {
    id: "s3",
    label: "AWS S3",
    defaultRegion: "us-east-1",
    forcePathStyle: false,
    endpointPlaceholder: "https://s3.us-east-1.amazonaws.com",
  },
  {
    id: "oss",
    label: "Aliyun OSS",
    defaultRegion: "oss-cn-hangzhou",
    forcePathStyle: false,
    endpointPlaceholder: "https://oss-cn-hangzhou.aliyuncs.com",
  },
  {
    id: "custom",
    label: "MinIO / Custom",
    defaultRegion: "us-east-1",
    forcePathStyle: true,
    endpointPlaceholder: "https://s3.example.com",
  },
] as const;

function emptyConfig(): S3SyncConfig {
  return {
    provider: "r2",
    endpoint: "",
    region: "auto",
    bucket: "",
    prefix: "",
    force_path_style: true,
    access_key_id: "",
    secret_access_key: "",
    encryption_key: null,
    media_policy: "eager",
    media_cache_max_bytes: 1024 * 1024 * 1024,
    device_name: "Mac",
    device_id: "",
    enabled: true,
    poll_interval_secs: 60,
  };
}

function formatSyncTime(ms: number | null, dateFormat: string): string {
  if (!ms) return "Never synced";
  return formatTimestamp(ms, dateFormat) || "Recently";
}

export function SyncSettingsSection({ open }: { open: boolean }) {
  const dateFormat = useDateFormat();
  const [status, setStatus] = useState<SyncStatus | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [form, setForm] = useState<S3SyncConfig>(emptyConfig);
  const [showForm, setShowForm] = useState(false);
  const [pairing, setPairing] = useState<SyncPairingPayload | null>(null);
  const [importUri, setImportUri] = useState("");
  const [showImport, setShowImport] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [progress, setProgress] = useState<SyncProgress | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copiedUri, setCopiedUri] = useState(false);

  const loadState = async () => {
    if (typeof api.getSyncStatus !== "function") return;
    try {
      const [st, cfg] = await Promise.all([
        api.getSyncStatus(),
        typeof api.getSyncConfig === "function" ? api.getSyncConfig() : Promise.resolve(null),
      ]);
      setStatus(st);
      setLoadFailed(false);
      if (cfg) {
        setForm(cfg);
      } else {
        setForm(emptyConfig());
      }
    } catch {
      setLoadFailed(true);
    }
  };

  useEffect(() => {
    if (!open) {
      setPairing(null);
      setProgress(null);
      setError(null);
      setNotice(null);
      return;
    }
    void loadState();
    let unlisten: (() => void) | undefined;
    let active = true;
    if (typeof api.onSyncProgress === "function") {
      api
        .onSyncProgress((p) => {
          if (active) setProgress(p);
        })
        .then((fn) => {
          if (active) unlisten = fn;
          else fn();
        })
        .catch(() => {});
    }
    return () => {
      active = false;
      unlisten?.();
    };
  }, [open]);

  // While a background sync cycle holds the sync lock, refresh status periodically
  // so the UI transitions back to idle automatically once sync completes.
  useEffect(() => {
    if (!open || !status?.syncing) return;
    const timer = window.setInterval(() => {
      void loadState();
    }, 1500);
    return () => window.clearInterval(timer);
  }, [open, status?.syncing]);

  const activeProviderMeta =
    PROVIDERS.find((p) => p.id === form.provider) ?? PROVIDERS[0];

  const handleSelectProvider = (providerId: string) => {
    const preset = PROVIDERS.find((p) => p.id === providerId) ?? PROVIDERS[0];
    setForm((prev) => ({
      ...prev,
      provider: preset.id,
      region: preset.defaultRegion,
      force_path_style: preset.forcePathStyle,
    }));
  };

  const handleGenerateKey = async () => {
    setError(null);
    try {
      const key = await api.generateSyncEncryptionKey();
      setForm((prev) => ({ ...prev, encryption_key: key }));
      setNotice("Generated a new 256-bit XChaCha20-Poly1305 encryption key.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleTestConnection = async () => {
    setBusy("test");
    setError(null);
    setNotice(null);
    try {
      await api.testSyncConnection(form);
      setNotice("Connection verified — bucket is reachable.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const handleSave = async () => {
    setBusy("save");
    setError(null);
    setNotice(null);
    try {
      const saved = await api.saveSyncConfig(form);
      setForm(saved);
      setShowForm(false);
      setPairing(null);
      setNotice("Saved sync configuration.");
      await loadState();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const handleSyncNow = async () => {
    setBusy("sync");
    setProgress(null);
    setError(null);
    setNotice(null);
    try {
      const report: SyncReport = await api.runSyncNow();
      const parts = [
        `pulled ${report.pulled_files}`,
        `pushed ${report.pushed_files}`,
      ];
      if (report.auto_merged > 0) parts.push(`merged ${report.auto_merged}`);
      if (report.pulled_assets + report.pushed_assets > 0) {
        parts.push(`assets ${report.pulled_assets}↓/${report.pushed_assets}↑`);
      }
      if (report.conflicts.length > 0) {
        parts.push(`${report.conflicts.length} conflict copy preserved`);
      }
      setNotice(`Synced in ${report.elapsed_ms} ms (${parts.join(" · ")})`);
      await loadState();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
      setProgress(null);
    }
  };

  const handleShowPairing = async () => {
    if (pairing) {
      setPairing(null);
      return;
    }
    setBusy("pair");
    setError(null);
    try {
      const payload = await api.exportSyncPairing();
      setPairing(payload);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const handleCopyPairingUri = async () => {
    if (!pairing) return;
    try {
      await api.writeClipboardText(pairing.uri);
      setCopiedUri(true);
      setTimeout(() => setCopiedUri(false), 1800);
    } catch {
      // Fallback for non-Tauri browser tests
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(pairing.uri);
        setCopiedUri(true);
        setTimeout(() => setCopiedUri(false), 1800);
      }
    }
  };

  const handleImportPairing = async () => {
    if (!importUri.trim()) return;
    setBusy("import");
    setError(null);
    setNotice(null);
    try {
      const saved = await api.importSyncPairing(importUri.trim());
      setForm(saved);
      setImportUri("");
      setShowImport(false);
      setShowForm(false);
      setNotice(`Paired with ${saved.bucket} (${saved.provider.toUpperCase()}).`);
      await loadState();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const handleReset = async () => {
    setBusy("reset");
    setError(null);
    setNotice(null);
    try {
      await api.clearSyncConfig();
      setForm(emptyConfig());
      setPairing(null);
      setShowForm(false);
      setNotice("Disconnected sync. Local notes and remote bucket remain untouched.");
      await loadState();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const loading = status === null && !loadFailed;
  const configured = Boolean(status?.configured);
  const isSyncing = busy === "sync" || Boolean(status?.syncing);

  return (
    <section className="settings-section" aria-labelledby="settings-sync">
      <h3 id="settings-sync" className="settings-section-title">
        Sync · Cloudflare R2 / S3
      </h3>

      <div className="settings-row settings-row--stacked">
        <div className="settings-row-main">
          <div className="settings-row-text">
            <div className="settings-about-title">
              <span className="settings-row-label">
                {loading
                  ? "Reading sync state…"
                  : configured
                    ? `${(status?.provider ?? "r2").toUpperCase()} · ${status?.bucket ?? ""}`
                    : "Cross-device sync"}
              </span>
              {configured && status?.encrypted && (
                <span className="quiet-badge" data-color="green">
                  <ShieldCheck size={ICON_SM} strokeWidth={ICON_STROKE} />
                  <span>E2EE</span>
                </span>
              )}
            </div>
            <span className="settings-row-hint">
              {loading
                ? "Checking local sync configuration and status…"
                : configured
                  ? `${status?.syncing ? "Sync in progress · " : ""}Last synced: ${formatSyncTime(status?.last_sync_ms ?? null, dateFormat)} · ${
                      status?.tracked_files ?? 0
                    } files · ${status?.pending_local_changes ?? 0} pending`
                  : "Serverless Log-Structured CAS sync over Cloudflare R2 ($0 egress) or any S3-compatible bucket. Local index lives outside your vault, so iCloud Drive / Syncthing / Git are also safe."}
            </span>
          </div>

          <div className="settings-sync-actions">
            {loading ? null : configured ? (
              <>
                <button
                  type="button"
                  className="pill-btn"
                  disabled={busy !== null || isSyncing}
                  onClick={() => void handleSyncNow()}
                >
                  <RefreshCw size={ICON_SM} strokeWidth={ICON_STROKE} />
                  <span>
                    {isSyncing
                      ? progress && progress.total > 0
                        ? `Syncing ${progress.done}/${progress.total}…`
                        : "Syncing…"
                      : "Sync now"}
                  </span>
                </button>
                <button
                  type="button"
                  className="pill-btn"
                  disabled={busy !== null}
                  onClick={() => void handleShowPairing()}
                >
                  <QrCode size={ICON_SM} strokeWidth={ICON_STROKE} />
                  <span>{pairing ? "Hide QR" : "Pair iPhone"}</span>
                </button>
                <button
                  type="button"
                  className="pill-btn"
                  onClick={() => setShowForm((v) => !v)}
                >
                  {showForm ? "Close" : "Configure"}
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="pill-btn"
                  onClick={() => {
                    setShowForm((v) => !v);
                    setShowImport(false);
                  }}
                >
                  {showForm ? "Cancel" : "Set up R2 / S3"}
                </button>
                <button
                  type="button"
                  className="pill-btn"
                  onClick={() => {
                    setShowImport((v) => !v);
                    setShowForm(false);
                  }}
                >
                  Import URI
                </button>
              </>
            )}
          </div>
        </div>

        {status?.last_error && !error && (
          <div className="settings-default-error" role="alert">
            <p className="settings-default-error-text">Last sync error: {status.last_error}</p>
          </div>
        )}

        {error && (
          <div className="settings-default-error" role="alert">
            <p className="settings-default-error-text">{error}</p>
          </div>
        )}

        {notice && (
          <div className="settings-sync-notice" role="status">
            <Check size={ICON_SM} strokeWidth={ICON_STROKE} />
            <span>{notice}</span>
          </div>
        )}

        {pairing && (
          <div className="settings-sync-pairing">
            <div
              className="settings-sync-qr"
              aria-label="Sync pairing QR code"
              dangerouslySetInnerHTML={{ __html: pairing.qr_svg }}
            />
            <div className="settings-sync-pairing-meta">
              <span className="settings-row-label">Scan on Quiet iOS</span>
              <span className="settings-row-hint">
                Open Settings → Sync → Scan QR on iPhone to import bucket credentials
                {pairing.encrypted ? " and your E2EE key" : ""} automatically with on-demand
                media caching.
              </span>
              <button
                type="button"
                className="pill-btn"
                onClick={() => void handleCopyPairingUri()}
              >
                {copiedUri ? (
                  <Check size={ICON_SM} strokeWidth={ICON_STROKE} />
                ) : (
                  <Copy size={ICON_SM} strokeWidth={ICON_STROKE} />
                )}
                <span>{copiedUri ? "Copied URI" : "Copy pairing URI"}</span>
              </button>
            </div>
          </div>
        )}

        {showImport && (
          <div className="settings-sync-form">
            <label className="settings-sync-field">
              <span className="settings-row-hint">Pairing URI (`quiet-sync://v1/...`)</span>
              <input
                type="password"
                className="settings-text-input"
                placeholder="quiet-sync://v1/..."
                value={importUri}
                onChange={(e) => setImportUri(e.target.value)}
              />
            </label>
            <div className="settings-sync-form-footer">
              <button
                type="button"
                className="pill-btn"
                disabled={busy !== null || !importUri.trim()}
                onClick={() => void handleImportPairing()}
              >
                {busy === "import" ? "Importing…" : "Import & Enable"}
              </button>
            </div>
          </div>
        )}

        {showForm && (
          <div className="settings-sync-form">
            <div className="segmented" role="radiogroup" aria-label="Sync provider">
              {PROVIDERS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  role="radio"
                  aria-checked={form.provider === p.id}
                  className={`segmented-btn ${
                    form.provider === p.id ? "segmented-btn--active" : ""
                  }`}
                  onClick={() => handleSelectProvider(p.id)}
                >
                  {p.label}
                </button>
              ))}
            </div>

            <div className="settings-sync-grid">
              <label className="settings-sync-field settings-sync-field--wide">
                <span className="settings-row-hint">Endpoint URL</span>
                <input
                  type="text"
                  className="settings-text-input"
                  placeholder={activeProviderMeta.endpointPlaceholder}
                  value={form.endpoint}
                  onChange={(e) => setForm((p) => ({ ...p, endpoint: e.target.value }))}
                />
              </label>

              <label className="settings-sync-field">
                <span className="settings-row-hint">Bucket</span>
                <input
                  type="text"
                  className="settings-text-input"
                  placeholder="quiet-vault"
                  value={form.bucket}
                  onChange={(e) => setForm((p) => ({ ...p, bucket: e.target.value }))}
                />
              </label>

              <label className="settings-sync-field">
                <span className="settings-row-hint">Region</span>
                <input
                  type="text"
                  className="settings-text-input"
                  placeholder={activeProviderMeta.defaultRegion}
                  value={form.region}
                  onChange={(e) => setForm((p) => ({ ...p, region: e.target.value }))}
                />
              </label>

              <label className="settings-sync-field">
                <span className="settings-row-hint">Access Key ID</span>
                <input
                  type="text"
                  className="settings-text-input"
                  value={form.access_key_id}
                  onChange={(e) => setForm((p) => ({ ...p, access_key_id: e.target.value }))}
                />
              </label>

              <label className="settings-sync-field">
                <span className="settings-row-hint">Secret Access Key</span>
                <input
                  type="password"
                  className="settings-text-input"
                  value={form.secret_access_key}
                  onChange={(e) => setForm((p) => ({ ...p, secret_access_key: e.target.value }))}
                />
              </label>

              <label className="settings-sync-field">
                <span className="settings-row-hint">Prefix (optional)</span>
                <input
                  type="text"
                  className="settings-text-input"
                  placeholder="notes/"
                  value={form.prefix}
                  onChange={(e) => setForm((p) => ({ ...p, prefix: e.target.value }))}
                />
              </label>

              <label className="settings-sync-field">
                <span className="settings-row-hint">Device name</span>
                <input
                  type="text"
                  className="settings-text-input"
                  placeholder="MacBook Pro"
                  value={form.device_name}
                  onChange={(e) => setForm((p) => ({ ...p, device_name: e.target.value }))}
                />
              </label>

              <div className="settings-sync-field settings-sync-field--wide">
                <span className="settings-row-hint">
                  End-to-End Encryption Key (optional · XChaCha20-Poly1305)
                </span>
                <div className="settings-sync-key-row">
                  <input
                    type="password"
                    className="settings-text-input"
                    placeholder="Leave empty for plaintext or generate a 256-bit key"
                    value={form.encryption_key ?? ""}
                    onChange={(e) =>
                      setForm((p) => ({
                        ...p,
                        encryption_key: e.target.value.trim() ? e.target.value : null,
                      }))
                    }
                  />
                  <button
                    type="button"
                    className="pill-btn"
                    onClick={() => void handleGenerateKey()}
                  >
                    <KeyRound size={ICON_SM} strokeWidth={ICON_STROKE} />
                    <span>Generate</span>
                  </button>
                </div>
              </div>

              <label className="settings-sync-field">
                <span className="settings-row-hint">Media sync policy</span>
                <select
                  className="settings-text-input"
                  value={form.media_policy}
                  onChange={(e) =>
                    setForm((p) => ({
                      ...p,
                      media_policy: e.target.value as MediaSyncPolicy,
                    }))
                  }
                >
                  <option value="eager">Eager (full offline backup)</option>
                  <option value="on_demand">On-demand (lazy LRU cache)</option>
                </select>
              </label>

              <label className="settings-sync-field settings-sync-checkbox">
                <input
                  type="checkbox"
                  checked={form.force_path_style}
                  onChange={(e) =>
                    setForm((p) => ({ ...p, force_path_style: e.target.checked }))
                  }
                />
                <span className="settings-row-hint">Force path-style URLs (recommended for R2)</span>
              </label>
            </div>

            <div className="settings-sync-form-footer">
              <button
                type="button"
                className="pill-btn"
                disabled={busy !== null}
                onClick={() => void handleTestConnection()}
              >
                {busy === "test" ? "Testing…" : "Test connection"}
              </button>
              <button
                type="button"
                className="pill-btn"
                disabled={busy !== null}
                onClick={() => void handleSave()}
              >
                {busy === "save" ? "Saving…" : "Save"}
              </button>
              {configured && (
                <button
                  type="button"
                  className="btn-ghost"
                  disabled={busy !== null}
                  onClick={() => void handleReset()}
                >
                  <Trash2 size={ICON_SM} strokeWidth={ICON_STROKE} />
                  <span>Disconnect</span>
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
