import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { Activity } from "@quiet/editor-canvas/icons";
import { api } from "../api";
import type { ActivityHeatmap as HeatmapData, ActivityScope } from "../types";
import { ICON_SM, ICON_STROKE } from "../ui/icons";
import { formatCount } from "../utils/format";
import { useI18n, useT } from "../i18n";
import {
  HEATMAP_DAYS,
  buildHeatmapGrid,
  describeCell,
  loadHeatmapOpen,
  saveHeatmapOpen,
} from "../utils/heatmap";

/** Persisted per-collection open state for the heatmap panel. */
export function useHeatmapOpen(scopeKey: string): [boolean, () => void] {
  const [state, setState] = useState(() => ({ scopeKey, open: loadHeatmapOpen(scopeKey) }));
  const open = state.scopeKey === scopeKey ? state.open : loadHeatmapOpen(scopeKey);
  const toggle = () => {
    saveHeatmapOpen(scopeKey, !open);
    setState({ scopeKey, open: !open });
  };
  return [open, toggle];
}

/** Small icon toggle that sits in a collection header next to the layout switch. */
export function HeatmapToggle({
  open,
  onToggle,
  size = "md",
}: {
  open: boolean;
  onToggle: () => void;
  size?: "sm" | "md";
}) {
  const t = useT();
  return (
    <button
      type="button"
      className={`icon-btn heatmap-toggle ${size === "sm" ? "icon-btn--sm" : ""} ${
        open ? "heatmap-toggle--on" : ""
      }`}
      aria-pressed={open}
      aria-label={open ? t.heatmap.hideTitle : t.heatmap.showAria}
      title={open ? t.heatmap.hideTitle : t.heatmap.showTitle}
      onClick={onToggle}
    >
      <Activity size={ICON_SM} strokeWidth={ICON_STROKE} />
    </button>
  );
}

const WEEKDAY_LABELS_EN = ["", "Mon", "", "Wed", "", "Fri", ""];
const WEEKDAY_LABELS_ZH = ["", "一", "", "三", "", "五", ""];

interface Hover {
  index: number;
  left: number;
  top: number;
  /** Which way the tooltip extends so it stays inside the grid near the edges. */
  align: "start" | "center" | "end";
}

/**
 * GitHub-style year grid of per-day created / edited counts. Aggregation runs
 * in the Rust core; this only lays out the sparse response. `refreshKey`
 * re-fetches when the collection changes (new note, page tree reload).
 */
export function ActivityHeatmap({
  scope,
  refreshKey,
  noun = "notes",
}: {
  scope: ActivityScope;
  refreshKey?: unknown;
  /** Plural noun for the summary line ("notes", "pages"). */
  noun?: string;
}) {
  const { t, locale } = useI18n();
  const scopeId = scope.kind === "stream" ? "stream" : scope.root_id;
  const [data, setData] = useState<{ scopeId: string; heatmap: HeatmapData } | null>(null);
  const [error, setError] = useState(false);
  const [hover, setHover] = useState<Hover | null>(null);
  const gridRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let active = true;
    const target: ActivityScope =
      scopeId === "stream" ? { kind: "stream" } : { kind: "page_subtree", root_id: scopeId };
    api
      .getActivityHeatmap(target, HEATMAP_DAYS)
      .then((heatmap) => {
        if (!active) return;
        setData({ scopeId, heatmap });
        setError(false);
      })
      .catch(() => {
        if (active) setError(true);
      });
    return () => {
      active = false;
    };
  }, [scopeId, refreshKey]);

  const heatmap = data?.scopeId === scopeId ? data.heatmap : null;
  const grid = useMemo(() => (heatmap ? buildHeatmapGrid(heatmap, locale) : null), [heatmap, locale]);

  // One delegated handler for all cells; geometry comes from the hovered cell
  // only, so nothing is measured while idle or scrolling.
  const onMove = (e: MouseEvent<HTMLDivElement>) => {
    const cell = (e.target as HTMLElement).closest<HTMLElement>("[data-i]");
    const host = gridRef.current;
    if (!cell || !host) {
      setHover(null);
      return;
    }
    const index = Number(cell.dataset.i);
    if (hover?.index === index) return;
    const c = cell.getBoundingClientRect();
    const h = host.getBoundingClientRect();
    const left = c.left - h.left + c.width / 2;
    const align = left < 90 ? "start" : left > h.width - 90 ? "end" : "center";
    setHover({ index, left, top: c.top - h.top, align });
  };

  if (error) {
    return <div className="heatmap heatmap--empty">{t.heatmap.unavailable}</div>;
  }
  if (!heatmap || !grid) {
    return <div className="heatmap heatmap--loading" aria-busy="true" />;
  }

  const hovered = hover ? grid.cells[hover.index] : null;
  const tip = hovered ? describeCell(hovered, locale) : null;
  const localizedNoun =
    noun === "notes"
      ? t.heatmap.nounNotes
      : noun === "pages"
        ? t.heatmap.nounPages
        : noun;
  const weekdayLabels = locale === "zh" ? WEEKDAY_LABELS_ZH : WEEKDAY_LABELS_EN;
  const summary = t.heatmap.summary(
    formatCount(heatmap.total_created),
    formatCount(heatmap.total_edited)
  );

  return (
    <section className="heatmap" aria-label={t.heatmap.ariaLabel}>
      <div className="heatmap-body">
        <div className="heatmap-weekdays" aria-hidden="true">
          {weekdayLabels.map((label, i) => (
            <span key={i}>{label}</span>
          ))}
        </div>
        <div className="heatmap-main">
          <div className="heatmap-months" aria-hidden="true">
            {grid.months.map((m) => (
              <span key={m.column} style={{ gridColumnStart: m.column + 1 }}>
                {m.label}
              </span>
            ))}
          </div>
          <div
            ref={gridRef}
            className="heatmap-grid"
            role="img"
            aria-label={t.heatmap.gridAria(
              summary,
              formatCount(heatmap.document_count),
              localizedNoun
            )}
            onMouseMove={onMove}
            onMouseLeave={() => setHover(null)}
          >
            {grid.cells.map((cell, i) =>
              cell.future ? (
                <span key={cell.date} className="heatmap-cell heatmap-cell--future" />
              ) : (
                <span
                  key={cell.date}
                  data-i={i}
                  data-level={cell.level}
                  className={`heatmap-cell ${hover?.index === i ? "heatmap-cell--hover" : ""}`}
                />
              )
            )}
            {tip && hover && (
              <div
                className={`heatmap-tooltip heatmap-tooltip--${hover.align}`}
                role="tooltip"
                style={{ transform: `translate3d(${hover.left}px, ${hover.top}px, 0)` }}
              >
                <div className="heatmap-tooltip-box">
                  <strong className="tabular-nums">{tip.counts}</strong>
                  <span>{tip.date}</span>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
      <div className="heatmap-footer">
        <span className="tabular-nums">
          {heatmap.document_count === 0 ? t.heatmap.noItemsYet(localizedNoun) : summary}
        </span>
        <span className="heatmap-legend" aria-hidden="true">
          <span>{t.heatmap.less}</span>
          {[0, 1, 2, 3, 4].map((level) => (
            <span key={level} className="heatmap-cell" data-level={level} />
          ))}
          <span>{t.heatmap.more}</span>
        </span>
      </div>
    </section>
  );
}
