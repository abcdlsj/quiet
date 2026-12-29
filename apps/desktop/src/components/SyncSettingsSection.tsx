import { useEffect, useRef, useState } from "react";
import { Check, Copy, KeyRound, QrCode, RefreshCw, ShieldCheck, Trash2 } from "@quiet/editor-canvas/icons";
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
import { useT } from "../i18n";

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

export function SyncSettingsSection({
  open,
  refreshNonce = 0,
}: {
  open: boolean;
  refreshNonce?: number;
}) {
  const t = useT();
  const dateFormat = useDateFormat();
  const formatSyncTime = (ms: number | null) => {
    if (!ms) return t.sync.neverSynced;
    return formatTimestamp(ms, dateFormat) || t.sync.recently;
  };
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
  // A second copy inside the window restarts the timer; otherwise the first
  // timer clears the label early and it flicks off mid-way.
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const restartCopiedTimer = (fn: () => void, ms: number) => {
    if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    copiedTimerRef.current = setTimeout(fn, ms);
  };

  const loadSeqRef = useRef(0);
  /**
   * `withConfig` also replaces the form with the saved config. Only the first
   * load on open does that: the 1.5s status poll and the reload after an action
   * must not overwrite a provider pick or text the user is still editing.
   */
  const loadState = async ({ withConfig = false }: { withConfig?: boolean } = {}) => {
    if (typeof api.getSyncStatus !== "function") return;
    const seq = ++loadSeqRef.current;
    try {
      const [st, cfg] = await Promise.all([
        api.getSyncStatus(),
        withConfig && typeof api.getSyncConfig === "function" ? api.getSyncConfig() : Promise.resolve(null),
      ]);
      // An older poll that resolves late must not roll the status back.
      if (seq !== loadSeqRef.current) return;
      setStatus(st);
      setLoadFailed(false);
      if (withConfig) {
        setForm(cfg ?? emptyConfig());
      }
    } catch {
      if (seq === loadSeqRef.current) setLoadFailed(true);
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
    void loadState({ withConfig: true });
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
  }, [open, refreshNonce]);

  // While a background sync cycle holds the sync lock, refresh status periodically
  // so the UI transitions back to idle automatically once sync completes.
  useEffect(() => {
    if (!open || !status?.syncing) return;
    const timer = window.setInterval(() => {
      void loadState();
    }, 1500);
    return () => window.clearInterval(timer);
  }, [open, status?.syncing]);

  // A background sync starting or finishing drops the last "n/m" count, so the
  // next sync does not open with the previous one's progress.
  const prevSyncingRef = useRef<boolean | undefined>(undefined);
  useEffect(() => {
    const syncing = Boolean(status?.syncing);
    if (prevSyncingRef.current !== undefined && prevSyncingRef.current !== syncing && busy !== "sync") {
      setProgress(null);
    }
    prevSyncingRef.current = syncing;
  }, [status?.syncing]);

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
      setNotice(t.sync.noticeGeneratedKey);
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
      setNotice(t.sync.noticeConnectionVerified);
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
      setNotice(t.sync.noticeSaved);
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
        t.sync.partPulled(report.pulled_files),
        t.sync.partPushed(report.pushed_files),
      ];
      if (report.auto_merged > 0) parts.push(t.sync.partMerged(report.auto_merged));
      if (report.pulled_assets + report.pushed_assets > 0) {
        parts.push(t.sync.partAssets(report.pulled_assets, report.pushed_assets));
      }
      if (report.conflicts.length > 0) {
        parts.push(t.sync.partConflicts(report.conflicts.length));
      }
      setNotice(t.sync.noticeSynced(report.elapsed_ms, parts));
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
      restartCopiedTimer(() => setCopiedUri(false), 1800);
    } catch {
      // Fallback for non-Tauri browser tests
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(pairing.uri);
        setCopiedUri(true);
        restartCopiedTimer(() => setCopiedUri(false), 1800);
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
      setNotice(t.sync.noticePaired(saved.bucket, saved.provider.toUpperCase()));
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
      setNotice(t.sync.noticeDisconnected);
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
        {t.sync.sectionTitle}
      </h3>

      <div className="settings-row settings-row--stacked">
        <div className="settings-row-main">
          <div className="settings-row-text">
            <div className="settings-about-title">
              <span className="settings-row-label">
                {loading
                  ? t.sync.readingState
                  : configured
                    ? `${(status?.provider ?? "r2").toUpperCase()} · ${status?.bucket ?? ""}`
                    : t.sync.crossDeviceSync}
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
                ? t.sync.checkingConfig
                : configured
                  ? t.sync.statusSummary(
                      Boolean(status?.syncing),
                      formatSyncTime(status?.last_sync_ms ?? null),
                      status?.tracked_files ?? 0,
                      status?.pending_local_changes ?? 0
                    )
                  : t.sync.unconfiguredHint}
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
                        ? t.sync.syncingProgress(progress.done, progress.total)
                        : t.sync.syncing
                      : t.sync.syncNow}
                  </span>
                </button>
                <button
                  type="button"
                  className="pill-btn"
                  disabled={busy !== null}
                  onClick={() => void handleShowPairing()}
                >
                  <QrCode size={ICON_SM} strokeWidth={ICON_STROKE} />
                  <span>{pairing ? t.sync.hideQr : t.sync.pairIphone}</span>
                </button>
                <button
                  type="button"
                  className="pill-btn"
                  onClick={() => setShowForm((v) => !v)}
                >
                  {showForm ? t.common.close : t.sync.configure}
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
                  {showForm ? t.common.cancel : t.sync.setupR2S3}
                </button>
                <button
                  type="button"
                  className="pill-btn"
                  onClick={() => {
                    setShowImport((v) => !v);
                    setShowForm(false);
                  }}
                >
                  {t.sync.importUri}
                </button>
              </>
            )}
          </div>
        </div>

        {status?.last_error && !error && (
          <div className="settings-default-error" role="alert">
            <p className="settings-default-error-text">{t.sync.lastSyncError(status.last_error)}</p>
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
              aria-label={t.sync.qrAria}
              dangerouslySetInnerHTML={{ __html: pairing.qr_svg }}
            />
            <div className="settings-sync-pairing-meta">
              <span className="settings-row-label">{t.sync.scanOnIos}</span>
              <span className="settings-row-hint">
                {t.sync.scanOnIosHint(pairing.encrypted)}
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
                <span>{copiedUri ? t.sync.copiedUri : t.sync.copyPairingUri}</span>
              </button>
            </div>
          </div>
        )}

        {showImport && (
          <div className="settings-sync-form">
            <label className="settings-sync-field">
              <span className="settings-row-hint">{t.sync.pairingUriLabel}</span>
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
                {busy === "import" ? t.sync.importing : t.sync.importAndEnable}
              </button>
            </div>
          </div>
        )}

        {showForm && (
          <div className="settings-sync-form">
            <div className="segmented" role="radiogroup" aria-label={t.sync.providerAria}>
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
                  {p.id === "custom" ? t.sync.providerCustom : p.label}
                </button>
              ))}
            </div>

            <div className="settings-sync-grid">
              <label className="settings-sync-field settings-sync-field--wide">
                <span className="settings-row-hint">{t.sync.endpointUrl}</span>
                <input
                  type="text"
                  className="settings-text-input"
                  placeholder={activeProviderMeta.endpointPlaceholder}
                  value={form.endpoint}
                  onChange={(e) => setForm((p) => ({ ...p, endpoint: e.target.value }))}
                />
              </label>

              <label className="settings-sync-field">
                <span className="settings-row-hint">{t.sync.bucket}</span>
                <input
                  type="text"
                  className="settings-text-input"
                  placeholder="quiet-vault"
                  value={form.bucket}
                  onChange={(e) => setForm((p) => ({ ...p, bucket: e.target.value }))}
                />
              </label>

              <label className="settings-sync-field">
                <span className="settings-row-hint">{t.sync.region}</span>
                <input
                  type="text"
                  className="settings-text-input"
                  placeholder={activeProviderMeta.defaultRegion}
                  value={form.region}
                  onChange={(e) => setForm((p) => ({ ...p, region: e.target.value }))}
                />
              </label>

              <label className="settings-sync-field">
                <span className="settings-row-hint">{t.sync.accessKeyId}</span>
                <input
                  type="text"
                  className="settings-text-input"
                  value={form.access_key_id}
                  onChange={(e) => setForm((p) => ({ ...p, access_key_id: e.target.value }))}
                />
              </label>

              <label className="settings-sync-field">
                <span className="settings-row-hint">{t.sync.secretAccessKey}</span>
                <input
                  type="password"
                  className="settings-text-input"
                  value={form.secret_access_key}
                  onChange={(e) => setForm((p) => ({ ...p, secret_access_key: e.target.value }))}
                />
              </label>

              <label className="settings-sync-field">
                <span className="settings-row-hint">{t.sync.prefixOptional}</span>
                <input
                  type="text"
                  className="settings-text-input"
                  placeholder="notes/"
                  value={form.prefix}
                  onChange={(e) => setForm((p) => ({ ...p, prefix: e.target.value }))}
                />
              </label>

              <label className="settings-sync-field">
                <span className="settings-row-hint">{t.sync.deviceName}</span>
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
                  {t.sync.e2eeKeyLabel}
                </span>
                <div className="settings-sync-key-row">
                  <input
                    type="password"
                    className="settings-text-input"
                    placeholder={t.sync.e2eeKeyPlaceholder}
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
                    <span>{t.sync.generate}</span>
                  </button>
                </div>
              </div>

              <label className="settings-sync-field">
                <span className="settings-row-hint">{t.sync.mediaPolicyLabel}</span>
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
                  <option value="eager">{t.sync.mediaPolicyEager}</option>
                  <option value="on_demand">{t.sync.mediaPolicyOnDemand}</option>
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
                <span className="settings-row-hint">{t.sync.forcePathStyle}</span>
              </label>
            </div>

            <div className="settings-sync-form-footer">
              <button
                type="button"
                className="pill-btn"
                disabled={busy !== null}
                onClick={() => void handleTestConnection()}
              >
                {busy === "test" ? t.sync.testing : t.sync.testConnection}
              </button>
              <button
                type="button"
                className="btn-primary"
                disabled={busy !== null}
                onClick={() => void handleSave()}
              >
                {busy === "save" ? t.sync.saving : t.common.save}
              </button>
              {configured && (
                <button
                  type="button"
                  className="btn-ghost"
                  disabled={busy !== null}
                  onClick={() => void handleReset()}
                >
                  <Trash2 size={ICON_SM} strokeWidth={ICON_STROKE} />
                  <span>{t.sync.disconnect}</span>
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
