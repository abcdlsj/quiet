import { useState } from "react";
import { RefreshCw } from "@quiet/editor-canvas/icons";
import { api } from "../api";
import { useT } from "../i18n";
import type { AccountStatus } from "../types";
import { ICON_SM, ICON_STROKE } from "../ui/icons";

interface AccountSettingsSectionProps {
  status: AccountStatus | null;
  connectExpanded: boolean;
  onConnectExpandedChange: (expanded: boolean) => void;
  onStatusChange: (status: AccountStatus) => void;
  onStorageSynced?: () => void;
}

export function AccountSettingsSection({
  status,
  connectExpanded,
  onConnectExpandedChange,
  onStatusChange,
  onStorageSynced,
}: AccountSettingsSectionProps) {
  const t = useT();
  const [serverInput, setServerInput] = useState("");
  const [handleInput, setHandleInput] = useState("");
  const [recoveryKeyInput, setRecoveryKeyInput] = useState("");
  const [unlockKeyInput, setUnlockKeyInput] = useState("");
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const configured = Boolean(status?.configured);

  if (!configured && !connectExpanded) {
    return null;
  }

  const runAction = async (key: string, fn: () => Promise<AccountStatus | void>) => {
    setBusyAction(key);
    setError(null);
    try {
      const next = await fn();
      if (next) {
        onStatusChange(next);
      }
    } catch (err) {
      setError(String(err));
    } finally {
      setBusyAction(null);
    }
  };

  if (!configured || !status) {
    return (
      <section className="settings-section" aria-labelledby="settings-account-connect">
        <h3 id="settings-account-connect" className="settings-section-title">
          {t.account.connectTitle}
        </h3>
        <div className="settings-sync-form">
          <span className="settings-row-hint">{t.account.connectHint}</span>
          <div className="settings-sync-key-row">
            <input
              type="url"
              className="settings-text-input"
              placeholder={t.account.serverPlaceholder}
              value={serverInput}
              onChange={(e) => setServerInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && serverInput.trim() && !busyAction) {
                  e.preventDefault();
                  void runAction("connect", async () => {
                    const next = await api.accountConnectServer(serverInput.trim());
                    onConnectExpandedChange(false);
                    setServerInput("");
                    return next;
                  });
                }
              }}
            />
            <button
              type="button"
              className="pill-btn"
              disabled={!serverInput.trim() || busyAction !== null}
              onClick={() =>
                void runAction("connect", async () => {
                  const next = await api.accountConnectServer(serverInput.trim());
                  onConnectExpandedChange(false);
                  setServerInput("");
                  return next;
                })
              }
            >
              {busyAction === "connect" ? t.account.connecting : t.account.connectButton}
            </button>
            <button
              type="button"
              className="btn-ghost"
              disabled={busyAction !== null}
              onClick={() => {
                setError(null);
                onConnectExpandedChange(false);
              }}
            >
              {t.common.cancel}
            </button>
          </div>
          {error && (
            <div className="settings-default-error" role="alert">
              <p className="settings-default-error-text">{error}</p>
            </div>
          )}
        </div>
      </section>
    );
  }

  const storageRevision = status.secondaryRevisions?.["storage/default"] ?? 0;
  const statusLabel = !status.signedIn
    ? t.account.statusDisconnected
    : status.syncPaused
      ? t.account.statusSyncPaused
      : !status.vaultUnlocked
        ? t.account.statusVaultLocked
        : t.account.statusSignedIn;

  return (
    <section className="settings-section" aria-labelledby="settings-account">
      <h3 id="settings-account" className="settings-section-title">
        {t.account.sectionTitle}
      </h3>

      <div className="settings-row">
        <div className="settings-row-text">
          <div className="settings-about-title">
            <span className="settings-row-label">{status.serverUrl}</span>
            <span className="quiet-badge">{statusLabel}</span>
          </div>
          {status.signedIn && status.user ? (
            <span className="settings-row-hint">
              {[
                status.user.displayName || status.user.handle,
                status.user.handle ? `@${status.user.handle}` : "",
                status.user.email,
                status.user.plan,
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          ) : (
            <span className="settings-row-hint">{status.deviceName || status.deviceId}</span>
          )}
        </div>
        <div className="settings-sync-actions">
          {status.signedIn ? (
            <button
              type="button"
              className="btn-ghost"
              disabled={busyAction !== null}
              onClick={() => void runAction("signout", () => api.accountSignOut())}
            >
              {t.account.signOut}
            </button>
          ) : null}
          <button
            type="button"
            className="btn-ghost"
            disabled={busyAction !== null}
            onClick={() =>
              void runAction("disconnect", async () => {
                onConnectExpandedChange(false);
                return api.accountDisconnectServer();
              })
            }
          >
            {t.account.disconnectButton}
          </button>
        </div>
      </div>

      {!status.signedIn && (
        <div className="settings-row settings-row--stacked">
          <div className="settings-sync-actions">
            <button
              type="button"
              className="pill-btn"
              disabled={busyAction !== null}
              onClick={() =>
                void runAction("browser", async () => {
                  await api.accountStartBrowserSignIn();
                })
              }
            >
              {t.account.signInBrowser}
            </button>
            {!status.pendingDevice ? (
              <button
                type="button"
                className="pill-btn"
                disabled={busyAction !== null}
                onClick={() =>
                  void runAction("device", async () => {
                    await api.accountStartDeviceSignIn();
                    return api.accountStatus();
                  })
                }
              >
                {t.account.signInDevice}
              </button>
            ) : (
              <button
                type="button"
                className="btn-ghost"
                disabled={busyAction !== null}
                onClick={() =>
                  void runAction("cancelDevice", async () => {
                    await api.accountCancelDeviceSignIn();
                    return api.accountStatus();
                  })
                }
              >
                {t.account.cancelDevice}
              </button>
            )}
          </div>

          {status.pendingDevice && (
            <div className="settings-sync-pairing">
              {status.pendingDevice.qrSvg ? (
                <div className="settings-sync-qr">
                  <img
                    alt={status.pendingDevice.userCode}
                    src={`data:image/svg+xml;utf8,${encodeURIComponent(status.pendingDevice.qrSvg)}`}
                  />
                </div>
              ) : null}
              <div className="settings-sync-pairing-meta">
                <span className="settings-row-hint">{t.account.deviceCodePrompt}</span>
                <code className="settings-account-code">{status.pendingDevice.userCode}</code>
                <span className="settings-row-hint">{status.pendingDevice.verificationUri}</span>
              </div>
            </div>
          )}

          <div className="settings-sync-key-row">
            <input
              type="text"
              className="settings-text-input"
              placeholder={t.account.recoveryHandlePlaceholder}
              value={handleInput}
              onChange={(e) => setHandleInput(e.target.value)}
            />
            <input
              type="password"
              className="settings-text-input"
              placeholder={t.account.recoveryKeyPlaceholder}
              value={recoveryKeyInput}
              onChange={(e) => setRecoveryKeyInput(e.target.value)}
            />
            <button
              type="button"
              className="pill-btn"
              disabled={!handleInput.trim() || !recoveryKeyInput.trim() || busyAction !== null}
              onClick={() =>
                void runAction("recoveryLogin", async () => {
                  const next = await api.accountLoginWithRecoveryKey(
                    handleInput.trim(),
                    recoveryKeyInput.trim()
                  );
                  setRecoveryKeyInput("");
                  return next;
                })
              }
            >
              {t.account.signInWithRecoveryKey}
            </button>
          </div>
        </div>
      )}

      {status.signedIn && !status.vaultUnlocked && (
        <div className="settings-row settings-row--stacked">
          <span className="settings-row-hint">{t.account.unlockVaultPrompt}</span>
          <div className="settings-sync-key-row">
            <input
              type="password"
              className="settings-text-input"
              placeholder={t.account.recoveryKeyPlaceholder}
              value={unlockKeyInput}
              onChange={(e) => setUnlockKeyInput(e.target.value)}
            />
            <button
              type="button"
              className="pill-btn"
              disabled={!unlockKeyInput.trim() || busyAction !== null}
              onClick={() =>
                void runAction("unlock", async () => {
                  const next = await api.accountUnlockWithRecoveryKey(unlockKeyInput.trim());
                  setUnlockKeyInput("");
                  onStorageSynced?.();
                  return next;
                })
              }
            >
              {t.account.unlockVault}
            </button>
          </div>
        </div>
      )}

      {status.signedIn && (
        <>
          <div className="settings-row">
            <div className="settings-row-text">
              <span className="settings-row-label" id="settings-account-pause-label">
                {t.account.pauseSync}
              </span>
              <span className="settings-row-hint">{t.account.pauseSyncHint}</span>
            </div>
            <button
              type="button"
              role="switch"
              aria-labelledby="settings-account-pause-label"
              aria-checked={status.syncPaused}
              disabled={busyAction !== null}
              className={`quiet-switch ${status.syncPaused ? "quiet-switch--on" : ""}`}
              onClick={() =>
                void runAction("pause", () => api.accountSetSyncPaused(!status.syncPaused))
              }
            >
              <span className="quiet-switch-thumb" />
            </button>
          </div>

          <div className="settings-row">
            <div className="settings-row-text">
              <span className="settings-row-label" id="settings-account-secrets-label">
                {t.account.includeSecrets}
              </span>
              <span className="settings-row-hint">{t.account.includeSecretsHint}</span>
            </div>
            <button
              type="button"
              role="switch"
              aria-labelledby="settings-account-secrets-label"
              aria-checked={status.includeSecrets}
              disabled={busyAction !== null}
              className={`quiet-switch ${status.includeSecrets ? "quiet-switch--on" : ""}`}
              onClick={() =>
                void runAction("secrets", () => api.accountSetIncludeSecrets(!status.includeSecrets))
              }
            >
              <span className="quiet-switch-thumb" />
            </button>
          </div>

          <div className={`settings-row ${status.sessions.length === 0 ? "settings-row--last" : ""}`}>
            <div className="settings-row-text">
              <span className="settings-row-label tabular-nums">
                {t.account.prefsRevision(status.revision)} · {t.account.storageRevision(storageRevision)}
              </span>
              <span className="settings-row-hint">{t.account.lastSync(status.lastSyncAt)}</span>
            </div>
            <div className="settings-sync-actions">
              <button
                type="button"
                className="pill-btn"
                disabled={busyAction !== null || status.syncing || status.syncPaused}
                onClick={() =>
                  void runAction("sync", async () => {
                    const next = await api.accountSyncNow();
                    onStorageSynced?.();
                    return next;
                  })
                }
              >
                {status.syncing || busyAction === "sync" ? t.account.syncing : t.account.syncNow}
              </button>
              <button
                type="button"
                className="btn-ghost"
                disabled={busyAction !== null}
                onClick={() => void runAction("refresh", () => api.accountRefreshStatus())}
                title={t.account.refresh}
              >
                <RefreshCw size={ICON_SM} strokeWidth={ICON_STROKE} />
                <span>{t.account.refresh}</span>
              </button>
            </div>
          </div>

          {status.sessions.length > 0 && (
            <div className="settings-row settings-row--stacked settings-row--last">
              <div className="settings-row-main">
                <span className="settings-row-label">{t.account.sessionsTitle}</span>
                <span className="settings-row-hint tabular-nums">
                  {t.account.sessionsCount(status.sessions.length)}
                </span>
              </div>
              <div className="settings-account-sessions">
                {status.sessions.map((s) => (
                  <div key={s.id} className="settings-account-session-row">
                    <span className="settings-row-hint">
                      {[s.deviceName || s.platform || s.id.slice(0, 8), s.lastSeenAt]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                    {s.current ? (
                      <span className="quiet-badge">{t.account.currentSession}</span>
                    ) : (
                      <button
                        type="button"
                        className="btn-ghost"
                        disabled={busyAction !== null}
                        onClick={() =>
                          void runAction(`revoke:${s.id}`, () => api.accountRevokeSession(s.id))
                        }
                      >
                        {t.account.revokeSession}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      {(error || status.lastError) && (
        <div className="settings-default-error" role="alert">
          <p className="settings-default-error-text">{error ?? status.lastError}</p>
        </div>
      )}
    </section>
  );
}
