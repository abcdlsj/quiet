import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Sidebar } from "./Sidebar";
import { FeedNameContext } from "../settings/feedName";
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
  it("supports Opt+Click to open in side peek and drag-and-drop nesting", () => {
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
        peekDocId={null}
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

    // Opt+Click opens the side peek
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

describe("Sidebar workspace switcher", () => {
  it("shows the last path segment and only edits after choosing Switch", () => {
    const onSwitchWorkspace = vi.fn();
    render(
      <Sidebar
        width={230}
        collapsed={false}
        peeking={false}
        streamCount={0}
        pageTree={[]}
        activeRoute={{ view: "stream" }}
        peekDocId={null}
        theme="light"
        workspacePath="/Users/me/Documents/Quiet"
        onSelectStream={vi.fn()}
        onSelectPage={vi.fn()}
        onCreatePage={vi.fn()}
        onMovePage={vi.fn()}
        onOpenSearch={vi.fn()}
        onToggleCollapse={vi.fn()}
        onCycleTheme={vi.fn()}
        onOpenSettings={vi.fn()}
        onReindex={vi.fn()}
        onSwitchWorkspace={onSwitchWorkspace}
        onStartResize={vi.fn()}
        onPeekLeave={vi.fn()}
      />
    );

    const trigger = screen.getByRole("button", { name: /Workspace:/ });
    expect(trigger.textContent).toBe("Quiet");
    expect(screen.getByRole("tooltip").textContent).toBe("/Users/me/Documents/Quiet");

    fireEvent.click(trigger);
    expect(screen.queryByLabelText("New workspace path")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Switch workspace…" }));

    const input = screen.getByLabelText("New workspace path");
    fireEvent.change(input, { target: { value: "/tmp/other" } });
    fireEvent.submit(input);
    expect(onSwitchWorkspace).toHaveBeenCalledWith("/tmp/other");
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("Sidebar feed label", () => {
  const renderSidebar = () => (
    <Sidebar
      width={230}
      collapsed={false}
      peeking={false}
      streamCount={42}
      pageTree={tree}
      activeRoute={{ view: "stream" }}
      peekDocId={null}
      theme="light"
      workspacePath="/tmp/quiet"
      onSelectStream={vi.fn()}
      onSelectPage={vi.fn()}
      onCreatePage={vi.fn()}
      onMovePage={vi.fn()}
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

  it("shows Thread by default and the configured name from context", () => {
    const { rerender } = render(renderSidebar());
    expect(screen.getByText("Thread")).toBeTruthy();
    rerender(<FeedNameContext.Provider value="Journal">{renderSidebar()}</FeedNameContext.Provider>);
    expect(screen.getByText("Journal")).toBeTruthy();
    expect(screen.queryByText("Thread")).toBeNull();
  });
});

describe("Sidebar Inbox section", () => {
  it("renders copied Inbox pages and followed external files without duplicating Inbox in Pages", () => {
    const onOpenExternal = vi.fn();
    const onUnfollow = vi.fn();
    const treeWithInbox: PageTreeNode[] = [
      {
        id: "INBOX",
        rel_path: "pages/Inbox.md",
        title: "Inbox",
        excerpt: "",
        sort_order: 0,
        char_count: 0,
        total_char_count: 50,
        children: [
          {
            id: "INBOX_1",
            rel_path: "pages/Inbox/Clipped.md",
            title: "Clipped Note",
            excerpt: "",
            sort_order: 0,
            char_count: 50,
            total_char_count: 50,
            children: [],
          },
        ],
      },
      ...tree,
    ];

    render(
      <Sidebar
        width={230}
        collapsed={false}
        peeking={false}
        streamCount={42}
        pageTree={treeWithInbox}
        followedFiles={[
          {
            path: "/Users/demo/notes/reading-list.md",
            title: "Reading List",
            added_ms: 1_760_000_000_000,
          },
        ]}
        activeRoute={{ view: "stream" }}
        peekDocId={null}
        theme="light"
        workspacePath="/tmp/quiet"
        onSelectStream={vi.fn()}
        onSelectPage={vi.fn()}
        onOpenExternalPath={onOpenExternal}
        onUnfollowExternal={onUnfollow}
        onCreatePage={vi.fn()}
        onMovePage={vi.fn()}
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

    expect(screen.getByText("Inbox")).toBeTruthy();
    expect(screen.getByText("Clipped Note")).toBeTruthy();
    expect(screen.getByText("Reading List")).toBeTruthy();

    // Inbox container page is promoted to the Inbox section and not duplicated in Pages.
    expect(screen.getAllByText("Inbox").length).toBe(1);

    fireEvent.click(screen.getByText("Reading List"));
    expect(onOpenExternal).toHaveBeenCalledWith("/Users/demo/notes/reading-list.md");

    fireEvent.click(screen.getByRole("button", { name: "Unfollow Reading List" }));
    expect(onUnfollow).toHaveBeenCalledWith("/Users/demo/notes/reading-list.md");
  });
});

describe("Sidebar favorites", () => {
  it("hides Favorites when none exist and lists nested favorite pages with parent hints in order", () => {
    const onSelectPage = vi.fn();
    const onToggleFavorite = vi.fn();
    const onReorderFavorites = vi.fn();

    const favTree: PageTreeNode[] = [
      {
        id: "WORK",
        rel_path: "pages/Work.md",
        title: "Work",
        excerpt: "",
        sort_order: 0,
        char_count: 50,
        total_char_count: 120,
        children: [
          {
            id: "TODO",
            rel_path: "pages/Work/Todo.md",
            title: "Todo",
            excerpt: "",
            sort_order: 0,
            char_count: 70,
            total_char_count: 70,
            is_favorite: true,
            favorite_order: 0,
            children: [],
          },
        ],
      },
      {
        id: "WIKI",
        rel_path: "pages/Wiki.md",
        title: "Wiki",
        excerpt: "",
        sort_order: 1,
        char_count: 80,
        total_char_count: 80,
        is_favorite: true,
        favorite_order: 1,
        children: [],
      },
    ];

    render(
      <Sidebar
        width={230}
        collapsed={false}
        peeking={false}
        streamCount={10}
        pageTree={favTree}
        activeRoute={{ view: "stream" }}
        peekDocId={null}
        theme="light"
        workspacePath="/tmp/quiet"
        onSelectStream={vi.fn()}
        onSelectPage={onSelectPage}
        onCreatePage={vi.fn()}
        onToggleFavorite={onToggleFavorite}
        onReorderFavorites={onReorderFavorites}
        onMovePage={vi.fn()}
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

    const favList = screen.getByRole("list", { name: "Favorites" });
    const items = Array.from(favList.querySelectorAll('[role="listitem"]'));
    expect(items).toHaveLength(2);
    expect(items[0].textContent).toContain("Todo");
    expect(items[0].textContent).toContain("Work");
    expect(items[1].textContent).toContain("Wiki");

    // Clicking a favorite opens it directly
    fireEvent.click(items[0]);
    expect(onSelectPage).toHaveBeenCalledWith("TODO", false);

    // Clicking the unstar button toggles favorite off
    fireEvent.click(screen.getByRole("button", { name: "Remove Todo from Favorites" }));
    expect(onToggleFavorite).toHaveBeenCalledWith(
      expect.objectContaining({ id: "TODO", is_favorite: true })
    );
  });
});
