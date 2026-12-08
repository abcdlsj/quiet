import { useCallback, useEffect, useState } from "react";
import { EditorCanvas } from "@quiet/editor-canvas";
import { History, RotateCcw, X } from "@quiet/editor-canvas/icons";
import { api } from "../api";
import { MODAL_EXIT_MS } from "../state/motion";
import { usePresence } from "../state/usePresence";
import { useDateFormat } from "../settings/dateFormat";
import type { DocumentDetail, DocumentVersion, DocumentVersionDetail } from "../types";
import { ICON, ICON_SM, ICON_STROKE } from "../ui/icons";
import { formatCount, formatTimestamp } from "../utils/format";
import { resolveDesktopAssetUrl } from "./DocumentView";
import { useI18n } from "../i18n";

export interface VersionHistoryTarget {
  id: string;
  title: string;
}

interface VersionHistoryModalProps {
  target: VersionHistoryTarget | null;
  onClose: () => void;
  onRestored: (detail: DocumentDetail) => void;
  onError?: (message: string) => void;
}

/**
 * Low-frequency per-document version history modal:
 * left column lists retained snapshots (newest first); right column shows a
 * read-only rendered preview with one-click reversible restore.
 */
export function VersionHistoryModal({
  target,
  onClose,
  onRestored,
  onError,
}: VersionHistoryModalProps) {
  const open = target !== null;
  const presence = usePresence(open, MODAL_EXIT_MS);
  const dateFormat = useDateFormat();
  const { t, locale } = useI18n();

  const [versions, setVersions] = useState<DocumentVersion[]>([]);
  const [listLoading, setListLoading] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [preview, setPreview] = useState<DocumentVersionDetail | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [restoring, setRestoring] = useState(false);

  const docId = target?.id ?? null;

  // Load version list whenever the modal opens for a document.
  useEffect(() => {
    if (!docId) {
      setVersions([]);
      setSelectedId(null);
      setPreview(null);
      return;
    }
    let cancelled = false;
    setListLoading(true);
    setVersions([]);
    setSelectedId(null);
    setPreview(null);

    api
      .listDocumentVersions(docId)
      .then((list) => {
        if (cancelled) return;
        setVersions(list);
        setSelectedId(list[0]?.id ?? null);
      })
      .catch((err) => {
        if (!cancelled) {
          onError?.(t.versionHistory.errLoad(String(err)));
        }
      })
      .finally(() => {
        if (!cancelled) setListLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [docId, onError]);

  // Load selected snapshot body on demand.
  useEffect(() => {
    if (!docId || !selectedId) {
      setPreview(null);
      return;
    }
    let cancelled = false;
    setPreviewLoading(true);

    api
      .readDocumentVersion(docId, selectedId)
      .then((detail) => {
        if (!cancelled) setPreview(detail);
      })
      .catch((err) => {
        if (!cancelled) {
          setPreview(null);
          onError?.(t.versionHistory.errRead(String(err)));
        }
      })
      .finally(() => {
        if (!cancelled) setPreviewLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [docId, onError, selectedId]);

  // Escape closes the modal; ArrowUp/ArrowDown moves across snapshots.
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (evt: KeyboardEvent) => {
      if (evt.key === "Escape") {
        evt.preventDefault();
        onClose();
        return;
      }
      if ((evt.key === "ArrowDown" || evt.key === "ArrowUp") && versions.length > 0) {
        evt.preventDefault();
        const curIdx = versions.findIndex((v) => v.id === selectedId);
        const delta = evt.key === "ArrowDown" ? 1 : -1;
        const nextIdx =
          curIdx < 0
            ? 0
            : Math.max(0, Math.min(versions.length - 1, curIdx + delta));
        setSelectedId(versions[nextIdx].id);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose, open, selectedId, versions]);

  const handleRestore = useCallback(async () => {
    if (!docId || !selectedId || restoring) return;
    setRestoring(true);
    try {
      const fresh = await api.restoreDocumentVersion(docId, selectedId);
      onRestored(fresh);
      onClose();
    } catch (err) {
      onError?.(t.versionHistory.errRestore(String(err)));
    } finally {
      setRestoring(false);
    }
  }, [docId, onClose, onError, onRestored, restoring, selectedId]);

  if (presence === "unmounted" || !target) return null;

  const selectedMeta = versions.find((v) => v.id === selectedId) ?? null;

  return (
    <div
      className="modal-backdrop"
      data-state={presence === "exiting" ? "closing" : "open"}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label={t.versionHistory.dialogAria(target.title || t.common.untitled)}
    >
      <div className="version-modal">
        <header className="version-modal-header">
          <div className="version-modal-title-group">
            <History size={ICON} strokeWidth={ICON_STROKE} />
            <h2 className="version-modal-title">{t.versionHistory.title}</h2>
            <span className="version-modal-doc-name">{target.title || t.common.untitled}</span>
            {!listLoading && versions.length > 0 && (
              <span className="version-modal-count tabular-nums">
                {t.versionHistory.snapshotsCount(versions.length)}
              </span>
            )}
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label={t.versionHistory.closeAria}
            title={t.common.closeEsc}
          >
            <X size={ICON} strokeWidth={ICON_STROKE} />
          </button>
        </header>

        <div className="version-modal-body">
          {listLoading ? (
            <div className="version-modal-empty">{t.versionHistory.loadingSnapshots}</div>
          ) : versions.length === 0 ? (
            <div className="version-modal-empty">
              <p className="version-modal-empty-title">{t.versionHistory.emptyTitle}</p>
              <p className="version-modal-empty-desc">
                {t.versionHistory.emptyDesc}
              </p>
            </div>
          ) : (
            <>
              <aside
                className="version-list"
                role="listbox"
                aria-label={t.versionHistory.savedVersionsAria}
              >
                {versions.map((v) => {
                  const active = v.id === selectedId;
                  return (
                    <button
                      key={v.id}
                      type="button"
                      role="option"
                      aria-selected={active}
                      className={`version-list-item ${active ? "version-list-item--active" : ""}`}
                      onClick={() => setSelectedId(v.id)}
                    >
                      <div className="version-list-item-top">
                        <span className="version-list-time tabular-nums">
                          {formatTimestamp(v.savedMs, dateFormat)}
                        </span>
                        <span className="version-list-chars tabular-nums">
                          {t.common.chars(formatCount(v.bodyChars))}
                        </span>
                      </div>
                      <div className="version-list-preview">
                        {v.preview || t.versionHistory.emptyBody}
                      </div>
                    </button>
                  );
                })}
              </aside>

              <section className="version-preview-pane" aria-label={t.versionHistory.previewAria}>
                <div className="version-preview-bar">
                  <div className="version-preview-meta">
                    {selectedMeta && (
                      <>
                        <span className="tabular-nums">
                          {formatTimestamp(selectedMeta.savedMs, dateFormat)}
                        </span>
                        <span className="version-preview-sep">·</span>
                        <span className="tabular-nums">
                          {t.common.chars(formatCount(selectedMeta.bodyChars))}
                        </span>
                      </>
                    )}
                  </div>
                  <button
                    type="button"
                    className="btn-primary version-restore-btn"
                    disabled={!preview || restoring}
                    onClick={() => void handleRestore()}
                  >
                    <RotateCcw size={ICON_SM} strokeWidth={ICON_STROKE} />
                    <span>
                      {restoring ? t.versionHistory.restoring : t.versionHistory.restoreThisVersion}
                    </span>
                  </button>
                </div>

                <div className="version-preview-scroll">
                  {previewLoading && !preview ? (
                    <div className="version-modal-empty">{t.versionHistory.loadingPreview}</div>
                  ) : preview ? (
                    <EditorCanvas
                      documentId={`version:${preview.docId}:${preview.id}`}
                      markdown={preview.bodyMarkdown}
                      readOnly
                      hideBubbleMenu
                      dateFormat={dateFormat}
                      locale={locale}
                      resolveAssetUrl={resolveDesktopAssetUrl}
                    />
                  ) : (
                    <div className="version-modal-empty">{t.versionHistory.selectToPreview}</div>
                  )}
                </div>
              </section>
            </>
          )}
        </div>

        <footer className="version-modal-footer">
          {t.versionHistory.footer}
        </footer>
      </div>
    </div>
  );
}
