import { useEffect, useRef, useState } from "react";
import { Clock, FileSymlink, FileText, History } from "@quiet/editor-canvas/icons";
import type { ActiveRoute, RecentViewEntry } from "../types";
import { ICON_SM, ICON_STROKE } from "../ui/icons";
import { formatRelativeTime } from "../utils/format";
import { baseName, splitPathSegments, stripWindowsVerbatimPrefix } from "../utils/pathQuery";
import { usePresence } from "../state/usePresence";
import { useI18n, type Messages } from "../i18n";

/** Must match the popover exit duration in app.css. */
const POPOVER_EXIT_MS = 110;

interface RecentHistoryMenuProps {
  entries: RecentViewEntry[];
  activeRoute: ActiveRoute;
  workspacePath: string;
  onSelectEntry: (entry: RecentViewEntry, openInPeek: boolean) => void;
  onClear: () => void;
}

function shortWorkspaceName(path: string): string {
  const clean = stripWindowsVerbatimPrefix(path);
  return baseName(clean) || clean;
}

function formatEntryPath(entry: RecentViewEntry, t: Messages): string {
  if (entry.kind === "external") {
    const parts = splitPathSegments(entry.path);
    const parent = parts.length >= 2 ? parts[parts.length - 2] : "";
    return parent ? t.recent.temporaryWithParent(parent) : t.recent.temporary;
  }
  return entry.path.replace(/^pages\//, "").replace(/\.md$/, "");
}

function isCurrentEntry(entry: RecentViewEntry, route: ActiveRoute): boolean {
  if (route.view === "external") {
    return entry.kind === "external" && entry.path === route.path;
  }
  if (route.view === "page") {
    return entry.kind !== "external" && (entry.doc_id === route.id || entry.key === route.id);
  }
  return false;
}

/**
 * Compact top-right trigger and popover listing recently viewed pages and
 * external files for the active workspace (persisted in `.internal/recent.json`).
 */
export function RecentHistoryMenu({
  entries,
  activeRoute,
  workspacePath,
  onSelectEntry,
  onClear,
}: RecentHistoryMenuProps) {
  const { t, locale } = useI18n();
  const [open, setOpen] = useState(false);
  const presence = usePresence(open, POPOVER_EXIT_MS);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (evt: PointerEvent) => {
      if (!rootRef.current?.contains(evt.target as Node)) setOpen(false);
    };
    const onKeyDown = (evt: KeyboardEvent) => {
      if (evt.key === "Escape") {
        evt.preventDefault();
        evt.stopPropagation();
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

  const workspaceLabel = shortWorkspaceName(workspacePath);

  return (
    <div className="titlebar-popover-anchor" ref={rootRef}>
      <button
        type="button"
        className={`icon-btn titlebar-subtle-btn ${open ? "icon-btn--active" : ""}`}
        onClick={() => setOpen((prev) => !prev)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={t.recent.ariaLabel}
        title={t.recent.ariaLabel}
      >
        <History size={ICON_SM} strokeWidth={ICON_STROKE} />
      </button>

      {presence !== "unmounted" && (
        <div
          className="recent-popover"
          role="dialog"
          aria-label={t.recent.ariaLabel}
          data-state={presence === "exiting" ? "closing" : "open"}
        >
          <div className="recent-popover-header">
            <div className="recent-popover-title-group">
              <span className="recent-popover-title">{t.recent.title}</span>
              {workspaceLabel && (
                <span
                  className="recent-popover-workspace"
                  title={stripWindowsVerbatimPrefix(workspacePath)}
                >
                  {workspaceLabel}
                </span>
              )}
            </div>
            {entries.length > 0 && (
              <button
                type="button"
                className="recent-popover-clear"
                onClick={() => {
                  onClear();
                }}
              >
                {t.common.clear}
              </button>
            )}
          </div>

          {entries.length === 0 ? (
            <div className="recent-popover-empty">{t.recent.empty}</div>
          ) : (
            <div className="recent-popover-list" role="list">
              {entries.map((entry) => {
                const active = isCurrentEntry(entry, activeRoute);
                const Icon =
                  entry.kind === "external"
                    ? FileSymlink
                    : entry.kind === "stream"
                    ? Clock
                    : FileText;
                return (
                  <button
                    key={entry.key}
                    type="button"
                    role="listitem"
                    className={`recent-row ${active ? "recent-row--active" : ""}`}
                    onClick={(evt) => {
                      onSelectEntry(entry, evt.altKey && entry.kind !== "external");
                      setOpen(false);
                    }}
                    title={stripWindowsVerbatimPrefix(entry.path)}
                  >
                    <Icon size={ICON_SM} strokeWidth={ICON_STROKE} className="recent-row-icon" />
                    <div className="recent-row-body">
                      <span className="recent-row-title">{entry.title || t.common.untitled}</span>
                      <span className="recent-row-meta">{formatEntryPath(entry, t)}</span>
                    </div>
                    <span className="recent-row-time tabular-nums">
                      {formatRelativeTime(entry.viewed_ms, Date.now(), locale)}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
