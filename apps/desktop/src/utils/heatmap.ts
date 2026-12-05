import type { ActivityHeatmap } from "../types";
import type { Locale } from "../settings/language";

/** Columns in the GitHub-style grid (one per week, Sunday-first). */
export const HEATMAP_WEEKS = 53;
/** Days requested from core: enough to fill every visible cell. */
export const HEATMAP_DAYS = HEATMAP_WEEKS * 7;

export type HeatLevel = 0 | 1 | 2 | 3 | 4;

export interface HeatCell {
  /** `YYYY-MM-DD` (local calendar date from core). */
  date: string;
  created: number;
  edited: number;
  level: HeatLevel;
  /** Days after `end_date` in the last column; rendered as empty slots. */
  future: boolean;
}

export interface MonthLabel {
  /** Week column the label starts at. */
  column: number;
  label: string;
}

export interface HeatmapGrid {
  /** Column-major: `cells[week * 7 + weekday]`, weekday 0 = Sunday. */
  cells: HeatCell[];
  months: MonthLabel[];
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_ZH = ["1月", "2月", "3月", "4月", "5月", "6月", "7月", "8月", "9月", "10月", "11月", "12月"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const WEEKDAYS_ZH = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

// Dates are calendar days, so do all arithmetic in UTC to avoid DST drift.
function parseDate(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

function formatDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

const DAY_MS = 86_400_000;

/** Intensity level for a day: 0 for none, otherwise 1–4 by quarter of `max` (capped at 4). */
export function heatLevel(count: number, max: number): HeatLevel {
  if (count <= 0 || max <= 0) return 0;
  return Math.min(4, Math.max(1, Math.ceil((count / max) * 4))) as HeatLevel;
}

/**
 * Count that maps to the top level: the 95th percentile of active days, so a
 * single import or bulk-edit day does not flatten the rest of the year.
 */
export function levelScale(totals: number[]): number {
  const active = totals.filter((t) => t > 0).sort((a, b) => a - b);
  if (active.length === 0) return 0;
  return active[Math.min(active.length - 1, Math.floor(active.length * 0.95))];
}

/** Lays the sparse core response out as `HEATMAP_WEEKS` Sunday-first columns ending at `end_date`. */
export function buildHeatmapGrid(
  heatmap: ActivityHeatmap,
  locale: Locale = "en"
): HeatmapGrid {
  const monthNames = locale === "zh" ? MONTHS_ZH : MONTHS;
  const byDate = new Map(heatmap.days.map((d) => [d.date, d]));
  const scale = levelScale(heatmap.days.map((d) => d.created + d.edited));
  const end = parseDate(heatmap.end_date);
  const endWeekday = new Date(end).getUTCDay();
  const start = end - (endWeekday + (HEATMAP_WEEKS - 1) * 7) * DAY_MS;

  const cells: HeatCell[] = [];
  const months: MonthLabel[] = [];
  for (let i = 0; i < HEATMAP_WEEKS * 7; i += 1) {
    const ms = start + i * DAY_MS;
    const date = formatDate(ms);
    const day = byDate.get(date);
    const created = day?.created ?? 0;
    const edited = day?.edited ?? 0;
    cells.push({
      date,
      created,
      edited,
      level: heatLevel(created + edited, scale),
      future: ms > end,
    });

    // Label a month at the first column whose Sunday falls in it; skip labels
    // that would collide with the previous one (needs ~3 columns of room).
    if (i % 7 === 0) {
      const column = i / 7;
      const month = new Date(ms).getUTCMonth();
      const prevMonth = column === 0 ? -1 : new Date(ms - 7 * DAY_MS).getUTCMonth();
      if (month !== prevMonth) {
        const last = months[months.length - 1];
        if (!last || column - last.column >= 3) {
          months.push({ column, label: monthNames[month] });
        } else if (last.column === 0) {
          // The first column is usually a partial month; prefer the full one.
          months[months.length - 1] = { column, label: monthNames[month] };
        }
      }
    }
  }
  return { cells, months };
}

/** Tooltip text, e.g. `3 created · 1 edited` + `Thu, Nov 26, 2026`. */
export function describeCell(
  cell: Pick<HeatCell, "date" | "created" | "edited">,
  locale: Locale = "en"
): {
  counts: string;
  date: string;
} {
  const ms = parseDate(cell.date);
  const d = new Date(ms);
  if (locale === "zh") {
    const date = `${d.getUTCFullYear()}年${d.getUTCMonth() + 1}月${d.getUTCDate()}日 ${WEEKDAYS_ZH[d.getUTCDay()]}`;
    const parts: string[] = [];
    if (cell.created > 0) parts.push(`新建 ${cell.created}`);
    if (cell.edited > 0) parts.push(`编辑 ${cell.edited}`);
    return { counts: parts.length > 0 ? parts.join(" · ") : "无活动", date };
  }
  const date = `${WEEKDAYS[d.getUTCDay()]}, ${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
  const parts: string[] = [];
  if (cell.created > 0) parts.push(`${cell.created} created`);
  if (cell.edited > 0) parts.push(`${cell.edited} edited`);
  return { counts: parts.length > 0 ? parts.join(" · ") : "No activity", date };
}

export const HEATMAP_OPEN_PREFIX = "quiet.heatmapOpen.";

type StorageLike = Pick<Storage, "getItem" | "setItem">;

function defaultStorage(): StorageLike | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Whether the heatmap panel is open for a collection (`stream`, `page:<id>`); closed by default. */
export function loadHeatmapOpen(scope: string, storage = defaultStorage()): boolean {
  try {
    return storage?.getItem(HEATMAP_OPEN_PREFIX + scope) === "1";
  } catch {
    return false;
  }
}

export function saveHeatmapOpen(scope: string, open: boolean, storage = defaultStorage()): void {
  try {
    storage?.setItem(HEATMAP_OPEN_PREFIX + scope, open ? "1" : "0");
  } catch {
    // Storage unavailable (private mode); the toggle still works for this session.
  }
}
