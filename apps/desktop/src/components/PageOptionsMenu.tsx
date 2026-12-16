import { useEffect, useRef, useState } from "react";
import {
  Download,
  Ellipsis,
  FileText,
  History,
  Printer,
  Trash2,
} from "@quiet/editor-canvas/icons";
import { ICON, ICON_SM, ICON_STROKE } from "../ui/icons";
import { usePresence } from "../state/usePresence";
import { useFocusOnOpen } from "../state/useFocusOnOpen";
import {
  PAGE_FONTS,
  PAGE_WIDTHS,
  pageFontStack,
  type PageDisplay,
} from "../settings/pageDisplay";
import { useT } from "../i18n";

/** Must match the `quiet-page-options-out` animation duration in app.css. */
const PAGE_OPTIONS_EXIT_MS = 110;

interface PageOptionsMenuProps {
  display: PageDisplay;
  onChange: (next: PageDisplay) => void;
  /** Hidden in the side peek, which has a fixed column. */
  showWidth?: boolean;
  /** Show the Subpages visibility toggle (for container pages with child pages). */
  showSubpagesToggle?: boolean;
  /** Show the Linked References visibility toggle (for pages with backlinks). */
  showLinkedReferencesToggle?: boolean;
  /** Show the floating Outline (TOC) toggle (hidden in side peek). */
  showOutlineToggle?: boolean;
  /** Optional version history action for this page/thread. */
  onOpenVersionHistory?: () => void;
  /** Optional export actions (HTML, Print/PDF, Markdown). */
  onExportHtml?: () => void;
  onPrintPdf?: () => void;
  onExportMarkdown?: () => void;
  /** Optional delete action for this page/thread. */
  onDelete?: () => void;
  deleteLabel?: string;
  childCount?: number;
  /** Optional extra class name on the trigger button (e.g. subtle titlebar styling). */
  buttonClassName?: string;
}

/**
 * "⋯" button in the page top bar with per-page display options (font, width,
 * subpages, floating outline) and a guarded delete action.
 */
export function PageOptionsMenu({
  display,
  onChange,
  showWidth = true,
  showSubpagesToggle = false,
  showLinkedReferencesToggle = false,
  showOutlineToggle = false,
  onOpenVersionHistory,
  onExportHtml,
  onPrintPdf,
  onExportMarkdown,
  onDelete,
  deleteLabel,
  childCount = 0,
  buttonClassName = "",
}: PageOptionsMenuProps) {
  const t = useT();
  const resolvedDeleteLabel = deleteLabel ?? t.document.deletePage;
  const [open, setOpen] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const presence = usePresence(open, PAGE_OPTIONS_EXIT_MS);
  const rootRef = useRef<HTMLDivElement>(null);
  const firstFocusRef = useRef<HTMLButtonElement>(null);
  // The "Default" tile previews the global content font. The page column
  // overrides `--font-content`, so read the root value when opening.
  const [globalFont, setGlobalFont] = useState("");

  useFocusOnOpen(firstFocusRef, open, presence);

  useEffect(() => {
    if (!open) {
      setConfirmingDelete(false);
      return;
    }
    setGlobalFont(
      getComputedStyle(document.documentElement).getPropertyValue("--font-content").trim()
    );
    const onPointerDown = (evt: PointerEvent) => {
      if (!rootRef.current?.contains(evt.target as Node)) setOpen(false);
    };
    const onKeyDown = (evt: KeyboardEvent) => {
      if (evt.key === "Escape") {
        // Keep the side peek open: Escape closes the innermost layer only.
        evt.preventDefault();
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div className="page-options" ref={rootRef}>
      <button
        type="button"
        className={`icon-btn ${buttonClassName} ${open ? "icon-btn--active" : ""}`.trim()}
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={t.pageOptions.label}
        title={t.pageOptions.label}
      >
        <Ellipsis size={ICON} strokeWidth={ICON_STROKE} />
      </button>

      {presence !== "unmounted" && (
        <div
          className="page-options-popover"
          role="dialog"
          aria-label={t.pageOptions.label}
          data-state={presence === "exiting" ? "closing" : "open"}
        >
          <div className="page-options-label" id="page-options-font">
            {t.pageOptions.font}
          </div>
          <div className="page-font-tiles" role="radiogroup" aria-labelledby="page-options-font">
            {PAGE_FONTS.map((font) => {
              const selected = display.font === font;
              return (
                <button
                  key={font}
                  ref={selected ? firstFocusRef : undefined}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  aria-label={t.fonts.pageLabel[font]}
                  title={t.fonts.pageLabel[font]}
                  className={`page-font-tile ${selected ? "page-font-tile--active" : ""}`}
                  onClick={() => onChange({ ...display, font })}
                >
                  <span
                    className="page-font-sample"
                    style={{ fontFamily: pageFontStack(font) ?? (globalFont || undefined) }}
                    aria-hidden="true"
                  >
                    Ag
                  </span>
                  <span className="page-font-name">{t.fonts.pageShort[font]}</span>
                </button>
              );
            })}
          </div>

          {showWidth && (
            <>
              <div className="page-options-label" id="page-options-width">
                {t.pageOptions.pageWidth}
              </div>
              <div
                className="segmented page-width-segmented"
                role="radiogroup"
                aria-labelledby="page-options-width"
              >
                {PAGE_WIDTHS.map((width) => (
                  <button
                    key={width}
                    type="button"
                    role="radio"
                    aria-checked={display.width === width}
                    className={`segmented-btn ${
                      display.width === width ? "segmented-btn--active" : ""
                    }`}
                    onClick={() => onChange({ ...display, width })}
                  >
                    {t.fonts.pageWidth[width]}
                  </button>
                ))}
              </div>
            </>
          )}
          {showSubpagesToggle && (
            <>
              <div className="page-options-label" id="page-options-subpages">
                {t.pageOptions.subpages}
              </div>
              <div
                className="segmented page-width-segmented"
                role="radiogroup"
                aria-labelledby="page-options-subpages"
              >
                {(
                  [
                    { value: "default" as const, label: t.common.default },
                    { value: true as const, label: t.common.show },
                    { value: false as const, label: t.common.hide },
                  ] as const
                ).map((opt) => (
                  <button
                    key={String(opt.value)}
                    type="button"
                    role="radio"
                    aria-checked={display.showSubpages === opt.value}
                    className={`segmented-btn ${
                      display.showSubpages === opt.value ? "segmented-btn--active" : ""
                    }`}
                    onClick={() => onChange({ ...display, showSubpages: opt.value })}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </>
          )}
          {showLinkedReferencesToggle && (
            <>
              <div className="page-options-label" id="page-options-linked-refs">
                {t.pageOptions.linkedReferences}
              </div>
              <div
                className="segmented page-width-segmented"
                role="radiogroup"
                aria-labelledby="page-options-linked-refs"
              >
                {(
                  [
                    { value: "default" as const, label: t.common.default },
                    { value: true as const, label: t.common.show },
                    { value: false as const, label: t.common.hide },
                  ] as const
                ).map((opt) => (
                  <button
                    key={String(opt.value)}
                    type="button"
                    role="radio"
                    aria-checked={display.showLinkedReferences === opt.value}
                    className={`segmented-btn ${
                      display.showLinkedReferences === opt.value ? "segmented-btn--active" : ""
                    }`}
                    onClick={() => onChange({ ...display, showLinkedReferences: opt.value })}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </>
          )}
          {showOutlineToggle && (
            <div className="page-options-toggles">
              <div className="page-options-toggle-row">
                <span className="page-options-toggle-label">{t.pageOptions.floatingOutline}</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={display.showOutline}
                  aria-label={t.pageOptions.floatingOutline}
                  className={`quiet-switch ${display.showOutline ? "quiet-switch--on" : ""}`}
                  onClick={() => onChange({ ...display, showOutline: !display.showOutline })}
                >
                  <span className="quiet-switch-thumb" />
                </button>
              </div>
            </div>
          )}

          <div className="page-options-hint">
            {t.pageOptions.hint}
          </div>
          {(onExportHtml || onPrintPdf || onExportMarkdown || onOpenVersionHistory) && (
            <div className="page-options-actions">
              {onExportHtml && (
                <button
                  type="button"
                  className="page-options-action-btn"
                  onClick={() => {
                    setOpen(false);
                    onExportHtml();
                  }}
                >
                  <Download size={ICON_SM} strokeWidth={ICON_STROKE} />
                  <span>{t.pageOptions.exportHtml}</span>
                </button>
              )}
              {onPrintPdf && (
                <button
                  type="button"
                  className="page-options-action-btn"
                  onClick={() => {
                    setOpen(false);
                    onPrintPdf();
                  }}
                >
                  <Printer size={ICON_SM} strokeWidth={ICON_STROKE} />
                  <span>{t.pageOptions.exportPdf}</span>
                </button>
              )}
              {onExportMarkdown && (
                <button
                  type="button"
                  className="page-options-action-btn"
                  onClick={() => {
                    setOpen(false);
                    onExportMarkdown();
                  }}
                >
                  <FileText size={ICON_SM} strokeWidth={ICON_STROKE} />
                  <span>{t.pageOptions.exportMarkdown}</span>
                </button>
              )}
              {onOpenVersionHistory && (
                <button
                  type="button"
                  className="page-options-action-btn"
                  onClick={() => {
                    setOpen(false);
                    onOpenVersionHistory();
                  }}
                >
                  <History size={ICON_SM} strokeWidth={ICON_STROKE} />
                  <span>{t.pageOptions.versionHistory}</span>
                </button>
              )}
            </div>
          )}
          {onDelete && (
            <div className="page-options-danger">
              {confirmingDelete ? (
                <div className="page-options-confirm">
                  <span className="page-options-confirm-text">
                    {childCount > 0
                      ? t.pageOptions.deleteWithChildren(childCount)
                      : t.pageOptions.deleteFileConfirm}
                  </span>
                  <div className="page-options-confirm-actions">
                    <button
                      type="button"
                      className="btn-ghost"
                      onClick={() => setConfirmingDelete(false)}
                    >
                      {t.common.cancel}
                    </button>
                    <button
                      type="button"
                      className="btn-danger"
                      onClick={() => {
                        setOpen(false);
                        setConfirmingDelete(false);
                        onDelete();
                      }}
                    >
                      {t.common.delete}
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  className="page-options-delete-btn"
                  onClick={() => setConfirmingDelete(true)}
                >
                  <Trash2 size={ICON_SM} strokeWidth={ICON_STROKE} />
                  <span>{resolvedDeleteLabel}</span>
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
