import { useCallback, useEffect, useState } from "react";
import { EditorCanvas } from "@quiet/editor-canvas";
import { History, RotateCcw, X } from "lucide-react";
import { api } from "../api";
import { MODAL_EXIT_MS } from "../state/motion";
import { usePresence } from "../state/usePresence";
import { useDateFormat } from "../settings/dateFormat";
import type { DocumentDetail, DocumentVersion, DocumentVersionDetail } from "../types";
import { ICON, ICON_SM, ICON_STROKE } from "../ui/icons";
import { formatCount, formatTimestamp } from "../utils/format";
import { resolveDesktopAssetUrl } from "./DocumentView";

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
          onError?.(`Couldn't load version history: ${String(err)}`);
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
          onError?.(`Couldn't read version: ${String(err)}`);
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
      onError?.(`Couldn't restore version: ${String(err)}`);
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
      aria-label={`Version history for ${target.title || "Untitled"}`}
    >
      <div className="version-modal">
        <header className="version-modal-header">
          <div className="version-modal-title-group">
            <History size={ICON} strokeWidth={ICON_STROKE} />
            <h2 className="version-modal-title">Version History</h2>
            <span className="version-modal-doc-name">{target.title || "Untitled"}</span>
            {!listLoading && versions.length > 0 && (
              <span className="version-modal-count tabular-nums">
                {versions.length} {versions.length === 1 ? "snapshot" : "snapshots"}
              </span>
            )}
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Close version history"
            title="Close (Esc)"
          >
            <X size={ICON} strokeWidth={ICON_STROKE} />
          </button>
        </header>

        <div className="version-modal-body">
          {listLoading ? (
            <div className="version-modal-empty">Loading snapshots…</div>
          ) : versions.length === 0 ? (
            <div className="version-modal-empty">
              <p className="version-modal-empty-title">No previous versions yet</p>
              <p className="version-modal-empty-desc">
                Quiet automatically saves low-frequency local snapshots as you edit, and always
                captures a safety copy before large changes.
              </p>
            </div>
          ) : (
            <>
              <aside className="version-list" role="listbox" aria-label="Saved versions">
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
                          {formatCount(v.bodyChars)} chars
                        </span>
                      </div>
                      <div className="version-list-preview">
                        {v.preview || "Empty body"}
                      </div>
                    </button>
                  );
                })}
              </aside>

              <section className="version-preview-pane" aria-label="Version preview">
                <div className="version-preview-bar">
                  <div className="version-preview-meta">
                    {selectedMeta && (
                      <>
                        <span className="tabular-nums">
                          {formatTimestamp(selectedMeta.savedMs, dateFormat)}
                        </span>
                        <span className="version-preview-sep">·</span>
                        <span className="tabular-nums">
                          {formatCount(selectedMeta.bodyChars)} chars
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
                    <span>{restoring ? "Restoring…" : "Restore this version"}</span>
                  </button>
                </div>

                <div className="version-preview-scroll">
                  {previewLoading && !preview ? (
                    <div className="version-modal-empty">Loading preview…</div>
                  ) : preview ? (
                    <EditorCanvas
                      documentId={`version:${preview.docId}:${preview.id}`}
                      markdown={preview.bodyMarkdown}
                      readOnly
                      hideBubbleMenu
                      dateFormat={dateFormat}
                      resolveAssetUrl={resolveDesktopAssetUrl}
                    />
                  ) : (
                    <div className="version-modal-empty">Select a version to preview.</div>
                  )}
                </div>
              </section>
            </>
          )}
        </div>

        <footer className="version-modal-footer">
          Restoring saves the current version first so you can always undo. Snapshots stay local on
          this device.
        </footer>
      </div>
    </div>
  );
}
