import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ActivityHeatmap, HeatmapToggle } from "./ActivityHeatmap";
import type { ActivityHeatmap as HeatmapData } from "../types";

const mockGetActivityHeatmap = vi.fn();

vi.mock("../api", () => ({
  api: {
    getActivityHeatmap: (...args: unknown[]) => mockGetActivityHeatmap(...args),
  },
}));

afterEach(() => {
  cleanup();
  mockGetActivityHeatmap.mockReset();
});

const data: HeatmapData = {
  start_date: "2025-11-21",
  end_date: "2026-11-26",
  days: [
    { date: "2026-11-24", created: 3, edited: 1 },
    { date: "2026-11-20", created: 1, edited: 0 },
  ],
  max_count: 4,
  total_created: 4,
  total_edited: 1,
  document_count: 12,
};

describe("ActivityHeatmap", () => {
  it("requests the scope from core and renders one cell per past day", async () => {
    mockGetActivityHeatmap.mockResolvedValue(data);
    const { container } = render(
      <ActivityHeatmap scope={{ kind: "page_subtree", root_id: "P1" }} noun="pages" />
    );
    await screen.findByText("4 created · 1 edited in the last year");
    expect(mockGetActivityHeatmap).toHaveBeenCalledWith(
      { kind: "page_subtree", root_id: "P1" },
      371
    );
    const grid = screen.getByRole("img");
    expect(grid.getAttribute("aria-label")).toContain("across 12 pages");
    // 52 full weeks + Sun..Thu of the last week.
    expect(container.querySelectorAll(".heatmap-grid [data-i]")).toHaveLength(52 * 7 + 5);
    expect(container.querySelectorAll('.heatmap-grid [data-level="4"]')).toHaveLength(1);
    expect(container.querySelectorAll('.heatmap-grid [data-level="1"]')).toHaveLength(1);
  });

  it("shows a tooltip with counts and date on hover", async () => {
    mockGetActivityHeatmap.mockResolvedValue(data);
    const { container } = render(<ActivityHeatmap scope={{ kind: "stream" }} />);
    await screen.findByRole("img");
    const cell = container.querySelector('.heatmap-grid [data-level="4"]')!;
    fireEvent.mouseMove(cell);
    const tip = await screen.findByRole("tooltip");
    expect(tip.textContent).toContain("3 created · 1 edited");
    expect(tip.textContent).toContain("Tue, Nov 24, 2026");
    fireEvent.mouseLeave(screen.getByRole("img"));
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("refetches when refreshKey changes and reports failures quietly", async () => {
    mockGetActivityHeatmap.mockResolvedValueOnce(data).mockRejectedValueOnce(new Error("boom"));
    const { rerender } = render(<ActivityHeatmap scope={{ kind: "stream" }} refreshKey={1} />);
    await screen.findByRole("img");
    rerender(<ActivityHeatmap scope={{ kind: "stream" }} refreshKey={2} />);
    await waitFor(() => expect(mockGetActivityHeatmap).toHaveBeenCalledTimes(2));
    await screen.findByText("Activity is unavailable right now.");
  });
});

describe("HeatmapToggle", () => {
  it("exposes pressed state and toggles", () => {
    const onToggle = vi.fn();
    render(<HeatmapToggle open={false} onToggle={onToggle} />);
    const btn = screen.getByRole("button", { name: "Show activity heatmap" });
    expect(btn.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(btn);
    expect(onToggle).toHaveBeenCalledTimes(1);
  });
});
