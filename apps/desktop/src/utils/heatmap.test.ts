import { describe, expect, it } from "vitest";
import type { ActivityHeatmap } from "../types";
import {
  HEATMAP_WEEKS,
  buildHeatmapGrid,
  describeCell,
  heatLevel,
  levelScale,
  loadHeatmapOpen,
  saveHeatmapOpen,
} from "./heatmap";

const base = (over: Partial<ActivityHeatmap> = {}): ActivityHeatmap => ({
  // 2026-11-26 is a Thursday.
  start_date: "2025-11-21",
  end_date: "2026-11-26",
  days: [],
  max_count: 0,
  total_created: 0,
  total_edited: 0,
  document_count: 0,
  ...over,
});

describe("heatLevel", () => {
  it("maps counts to quarters of the busiest day", () => {
    expect(heatLevel(0, 8)).toBe(0);
    expect(heatLevel(1, 8)).toBe(1);
    expect(heatLevel(2, 8)).toBe(1);
    expect(heatLevel(3, 8)).toBe(2);
    expect(heatLevel(6, 8)).toBe(3);
    expect(heatLevel(8, 8)).toBe(4);
    expect(heatLevel(5, 0)).toBe(0);
    expect(heatLevel(20, 8)).toBe(4);
  });

  it("scales by the 95th percentile so one outlier day keeps contrast", () => {
    const totals = [...Array.from({ length: 40 }, (_, i) => 1 + (i % 8)), 500, 0];
    expect(levelScale(totals)).toBe(8);
    expect(levelScale([0, 0])).toBe(0);
    expect(levelScale([3])).toBe(3);
  });
});

describe("buildHeatmapGrid", () => {
  it("lays out 53 Sunday-first weeks ending on end_date with future slots", () => {
    const grid = buildHeatmapGrid(base());
    expect(grid.cells).toHaveLength(HEATMAP_WEEKS * 7);
    // First cell is a Sunday, 52 weeks before the Sunday of the end week.
    expect(grid.cells[0].date).toBe("2025-11-23");
    const endIndex = grid.cells.findIndex((c) => c.date === "2026-11-26");
    expect(endIndex).toBe(52 * 7 + 4);
    expect(grid.cells.slice(endIndex + 1).every((c) => c.future)).toBe(true);
    expect(grid.cells.slice(0, endIndex + 1).some((c) => c.future)).toBe(false);
  });

  it("fills counts and levels from the sparse days", () => {
    const grid = buildHeatmapGrid(
      base({
        days: [
          { date: "2026-11-24", created: 3, edited: 1 },
          { date: "2026-03-01", created: 1, edited: 0 },
        ],
        max_count: 4,
      })
    );
    const busy = grid.cells.find((c) => c.date === "2026-11-24")!;
    expect(busy).toMatchObject({ created: 3, edited: 1, level: 4 });
    expect(grid.cells.find((c) => c.date === "2026-03-01")!.level).toBe(1);
    expect(grid.cells.filter((c) => c.level > 0)).toHaveLength(2);
  });

  it("labels months without crowding", () => {
    const { months } = buildHeatmapGrid(base());
    expect(months[0].label).toBe("Dec");
    expect(months.map((m) => m.label)).toContain("Nov");
    for (let i = 1; i < months.length; i += 1) {
      expect(months[i].column - months[i - 1].column).toBeGreaterThanOrEqual(3);
    }
  });

  it("stays on calendar days across DST changes", () => {
    const grid = buildHeatmapGrid(base({ end_date: "2026-03-31" }));
    const dates = grid.cells.map((c) => c.date);
    expect(new Set(dates).size).toBe(dates.length);
    expect(dates).toContain("2026-03-08");
    expect(dates).toContain("2025-11-02");
  });
});

describe("describeCell", () => {
  it("formats counts and the date", () => {
    expect(describeCell({ date: "2026-11-26", created: 2, edited: 1 })).toEqual({
      counts: "2 created · 1 edited",
      date: "Thu, Nov 26, 2026",
    });
    expect(describeCell({ date: "2026-01-04", created: 0, edited: 0 }).counts).toBe("No activity");
    expect(describeCell({ date: "2026-01-04", created: 0, edited: 3 }).counts).toBe("3 edited");
  });
});

describe("heatmap open state", () => {
  it("persists per collection and defaults to closed", () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    };
    expect(loadHeatmapOpen("stream", storage)).toBe(false);
    saveHeatmapOpen("stream", true, storage);
    expect(loadHeatmapOpen("stream", storage)).toBe(true);
    expect(loadHeatmapOpen("page:P1", storage)).toBe(false);
    expect(loadHeatmapOpen("stream", null)).toBe(false);
  });
});
