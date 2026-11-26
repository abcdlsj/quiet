import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Sidebar } from "./Sidebar";
import type { PageTreeNode } from "../types";

afterEach(() => {
  cleanup();
});

const tree: PageTreeNode[] = [
  {
    id: "P1",
    rel_path: "pages/Novel.md",
    title: "Novel",
    excerpt: "",
    sort_order: 0,
    char_count: 100,
    total_char_count: 250,
    children: [
      {
        id: "P1_1",
        rel_path: "pages/Novel/Ch1.md",
        title: "Chapter 1",
        excerpt: "",
        sort_order: 0,
        char_count: 150,
        total_char_count: 150,
        children: [],
      },
    ],
  },
  {
    id: "P2",
    rel_path: "pages/Wiki.md",
    title: "Wiki",
    excerpt: "",
    sort_order: 1,
    char_count: 80,
    total_char_count: 80,
    children: [],
  },
];

describe("Sidebar page tree", () => {
  it("supports Opt+Click to open in split view and drag-and-drop nesting", () => {
    const onSelectPage = vi.fn();
    const onMovePage = vi.fn();

    render(
      <Sidebar
        width={230}
        collapsed={false}
        peeking={false}
        streamCount={42}
        pageTree={tree}
        activeRoute={{ view: "stream" }}
        splitDocId={null}
        theme="light"
        workspacePath="/tmp/quiet"
        onSelectStream={vi.fn()}
        onSelectPage={onSelectPage}
        onCreatePage={vi.fn()}
        onMovePage={onMovePage}
        onOpenSearch={vi.fn()}
        onToggleCollapse={vi.fn()}
        onCycleTheme={vi.fn()}
        onOpenSettings={vi.fn()}
        onReindex={vi.fn()}
        onSwitchWorkspace={vi.fn()}
        onStartResize={vi.fn()}
        onPeekLeave={vi.fn()}
      />
    );

    const wikiRow = screen.getByText("Wiki").closest(".tree-row") as HTMLElement;
    const novelRow = screen.getByText("Novel").closest(".tree-row") as HTMLElement;

    // Regular click opens primary pane
    fireEvent.click(wikiRow);
    expect(onSelectPage).toHaveBeenCalledWith("P2", false);

    // Opt+Click opens split reference pane
    fireEvent.click(wikiRow, { altKey: true });
    expect(onSelectPage).toHaveBeenCalledWith("P2", true);

    // Drag Wiki onto the middle of Novel to nest it inside Novel
    vi.spyOn(novelRow, "getBoundingClientRect").mockReturnValue({
      top: 100,
      height: 30,
      bottom: 130,
      left: 0,
      right: 200,
      width: 200,
      x: 0,
      y: 100,
      toJSON: () => {},
    });

    const dataTransfer = {
      effectAllowed: "move",
      dropEffect: "move",
      setData: vi.fn(),
    };
    fireEvent.dragStart(wikiRow, { dataTransfer });
    fireEvent.dragOver(novelRow, { clientY: 115, dataTransfer });
    fireEvent.drop(novelRow, { clientY: 115, dataTransfer });

    expect(onMovePage).toHaveBeenCalledWith("P2", "P1", 1);
  });
});
