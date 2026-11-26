import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { Activity } from "lucide-react";
import { api } from "../api";
import type { ActivityHeatmap as HeatmapData, ActivityScope } from "../types";
import { ICON_SM, ICON_STROKE } from "../ui/icons";
import { formatCount } from "../utils/format";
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
  return (
    <button
      type="button"
      className={`icon-btn heatmap-toggle ${size === "sm" ? "icon-btn--sm" : ""} ${
        open ? "heatmap-toggle--on" : ""
      }`}
      aria-pressed={open}
      aria-label={open ? "Hide activity heatmap" : "Show activity heatmap"}
      title={open ? "Hide activity heatmap" : "Activity heatmap"}
      onClick={onToggle}
    >
      <Activity size={ICON_SM} strokeWidth={ICON_STROKE} />
    </button>
  );
}

const WEEKDAY_LABELS = ["", "Mon", "", "Wed", "", "Fri", ""];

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
  const grid = useMemo(() => (heatmap ? buildHeatmapGrid(heatmap) : null), [heatmap]);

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
    return <div className="heatmap heatmap--empty">Activity is unavailable right now.</div>;
  }
  if (!heatmap || !grid) {
    return <div className="heatmap heatmap--loading" aria-busy="true" />;
  }

  const hovered = hover ? grid.cells[hover.index] : null;
  const tip = hovered ? describeCell(hovered) : null;
  const summary =
    `${formatCount(heatmap.total_created)} created · ${formatCount(heatmap.total_edited)} edited ` +
    `in the last year`;

  return (
    <section className="heatmap" aria-label="Activity">
      <div className="heatmap-body">
        <div className="heatmap-weekdays" aria-hidden="true">
          {WEEKDAY_LABELS.map((label, i) => (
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
            aria-label={`${summary} across ${formatCount(heatmap.document_count)} ${noun}`}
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
          {heatmap.document_count === 0 ? `No ${noun} yet` : summary}
        </span>
        <span className="heatmap-legend" aria-hidden="true">
          <span>Less</span>
          {[0, 1, 2, 3, 4].map((level) => (
            <span key={level} className="heatmap-cell" data-level={level} />
          ))}
          <span>More</span>
        </span>
      </div>
    </section>
  );
}
