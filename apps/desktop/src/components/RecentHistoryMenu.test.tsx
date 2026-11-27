import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RecentHistoryMenu } from "./RecentHistoryMenu";
import type { RecentViewEntry } from "../types";

afterEach(() => {
  cleanup();
});

const sampleEntries: RecentViewEntry[] = [
  {
    key: "P1",
    kind: "page",
    doc_id: "P1",
    path: "pages/呐喊/孔乙己.md",
    title: "孔乙己",
    viewed_ms: Date.now() - 120_000,
    workspace_path: "/Users/demo/Documents/Quiet",
  },
  {
    key: "/Users/demo/notes/reading-list.md",
    kind: "external",
    doc_id: null,
    path: "/Users/demo/notes/reading-list.md",
    title: "Reading List",
    viewed_ms: Date.now() - 3_600_000,
    workspace_path: "/Users/demo/Documents/Quiet",
  },
];

describe("RecentHistoryMenu", () => {
  it("opens from the top-right button, shows workspace label, and navigates on click", () => {
    const onSelect = vi.fn();
    const onClear = vi.fn();

    render(
      <RecentHistoryMenu
        entries={sampleEntries}
        activeRoute={{ view: "page", id: "P1" }}
        workspacePath="/Users/demo/Documents/Quiet"
        onSelectEntry={onSelect}
        onClear={onClear}
      />
    );

    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Recently viewed" }));

    expect(screen.getByRole("dialog", { name: "Recently viewed" })).toBeTruthy();
    expect(screen.getByText("Quiet")).toBeTruthy();
    expect(screen.getByText("孔乙己")).toBeTruthy();
    expect(screen.getByText("Reading List")).toBeTruthy();
    expect(screen.getByText("Temporary · notes")).toBeTruthy();

    fireEvent.click(screen.getByText("Reading List"));
    expect(onSelect).toHaveBeenCalledWith(sampleEntries[1], false);
  });

  it("supports Opt+Click on workspace pages and clearing history", () => {
    const onSelect = vi.fn();
    const onClear = vi.fn();

    render(
      <RecentHistoryMenu
        entries={sampleEntries}
        activeRoute={{ view: "stream" }}
        workspacePath="/Users/demo/Documents/Quiet"
        onSelectEntry={onSelect}
        onClear={onClear}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Recently viewed" }));
    fireEvent.click(screen.getByText("孔乙己"), { altKey: true });
    expect(onSelect).toHaveBeenCalledWith(sampleEntries[0], true);

    fireEvent.click(screen.getByRole("button", { name: "Recently viewed" }));
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(onClear).toHaveBeenCalledTimes(1);

    act(() => {
      fireEvent.keyDown(document, { key: "Escape" });
    });
    expect(
      screen.getByRole("button", { name: "Recently viewed" }).getAttribute("aria-expanded")
    ).toBe("false");
  });

  it("renders a quiet empty state when no files have been viewed yet", () => {
    render(
      <RecentHistoryMenu
        entries={[]}
        activeRoute={{ view: "stream" }}
        workspacePath="/Users/demo/Documents/Quiet"
        onSelectEntry={vi.fn()}
        onClear={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Recently viewed" }));
    expect(screen.getByText("No recently viewed files yet.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();
  });
});
