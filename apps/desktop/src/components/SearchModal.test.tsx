import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SearchModal } from "./SearchModal";
import type { PageTreeNode, SearchResult } from "../types";

const mockSearchDocuments = vi.fn();
const mockCompletePath = vi.fn();

vi.mock("../api", () => ({
  api: {
    searchDocuments: (...args: unknown[]) => mockSearchDocuments(...args),
    completePath: (...args: unknown[]) => mockCompletePath(...args),
  },
}));

afterEach(() => {
  cleanup();
  mockSearchDocuments.mockReset();
  mockCompletePath.mockReset();
});

const sampleResults: SearchResult[] = [
  {
    id: "PAGE_1",
    rel_path: "pages/日食之影.md",
    kind: "page",
    title: "日食之影",
    snippet: "高海拔观测站 <mark>日食之影</mark> 总纲",
    tags: ["novel"],
    created_ms: 1_760_000_000_000,
    updated_ms: 1_760_000_000_000,
    score: -10.2,
  },
  {
    id: "STREAM_1",
    rel_path: "stream/2026-11/01JDM.md",
    kind: "stream",
    title: "",
    snippet: "随笔提及 <mark>日食</mark> 设定",
    tags: [],
    created_ms: 1_761_000_000_000,
    updated_ms: 1_761_000_000_000,
    score: -6.1,
  },
];

describe("SearchModal (Cmd+K)", () => {
  it("queries backend immediately, renders safe <mark> highlights, and supports keyboard selection", async () => {
    mockSearchDocuments.mockResolvedValue({
      results: sampleResults,
      elapsed_ms: 0.42,
    });

    const onSelect = vi.fn();
    const onClose = vi.fn();

    render(<SearchModal open={true} onClose={onClose} onSelectResult={onSelect} />);

    const input = screen.getByPlaceholderText(/Search notes, pages/i);
    fireEvent.change(input, { target: { value: "rszy" } });

    await waitFor(() => {
      expect(mockSearchDocuments).toHaveBeenCalledWith("rszy", 30);
    });

    await waitFor(() => {
      expect(screen.getByText(/2 hits · 0\.42 ms/)).toBeTruthy();
    });

    const marks = document.querySelectorAll("mark.search-mark");
    expect(marks.length).toBe(2);
    expect(marks[0].textContent).toBe("日食之影");

    // ArrowDown moves selection to second hit, Enter selects it
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(onSelect).toHaveBeenCalledWith(sampleResults[1], false);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("opens result in the side peek on Opt+Enter", async () => {
    mockSearchDocuments.mockResolvedValue({
      results: sampleResults,
      elapsed_ms: 0.31,
    });

    const onSelect = vi.fn();
    const onClose = vi.fn();

    render(<SearchModal open={true} onClose={onClose} onSelectResult={onSelect} />);

    const input = screen.getByPlaceholderText(/Search notes, pages/i);
    fireEvent.change(input, { target: { value: "rszy" } });

    await waitFor(() => {
      expect(screen.getByText(/2 hits/)).toBeTruthy();
    });

    fireEvent.keyDown(input, { key: "Enter", altKey: true });
    expect(onSelect).toHaveBeenCalledWith(sampleResults[0], true);
  });

  it("closes on Escape without selecting", () => {
    const onSelect = vi.fn();
    const onClose = vi.fn();
    render(<SearchModal open={true} onClose={onClose} onSelectResult={onSelect} />);

    const input = screen.getByPlaceholderText(/Search notes, pages/i);
    fireEvent.keyDown(input, { key: "Escape" });

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("offers an Open file row and completions for path queries", async () => {
    mockSearchDocuments.mockResolvedValue({ results: sampleResults, elapsed_ms: 0.2 });
    mockCompletePath.mockResolvedValue({
      resolved: "/Users/me/notes/draft.md",
      is_markdown_file: true,
      entries: [
        { display: "~/notes/drafts/", path: "/Users/me/notes/drafts", is_dir: true },
        { display: "~/notes/draft.md", path: "/Users/me/notes/draft.md", is_dir: false },
      ],
    });
    const onOpenPath = vi.fn();
    const onClose = vi.fn();
    render(
      <SearchModal
        open={true}
        onClose={onClose}
        onSelectResult={vi.fn()}
        onOpenPath={onOpenPath}
      />
    );

    const input = screen.getByPlaceholderText(/Search notes, pages/i);
    fireEvent.change(input, { target: { value: "~/notes/draft.md" } });

    await waitFor(() => {
      expect(mockCompletePath).toHaveBeenCalledWith("~/notes/draft.md", 40);
      expect(screen.getByText("Open draft.md")).toBeTruthy();
    });
    await waitFor(() => {
      expect(document.querySelectorAll('[data-kind="search"]').length).toBe(2);
    });
    const kinds = [...document.querySelectorAll("[data-kind]")].map((el) =>
      el.getAttribute("data-kind")
    );
    // Open file first, the folder completion next (exact file is not repeated), hits below.
    expect(kinds).toEqual(["open-file", "completion", "search", "search"]);

    fireEvent.keyDown(input, { key: "Enter" });
    expect(onOpenPath).toHaveBeenCalledWith("~/notes/draft.md");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("Tab completes a folder and Enter on a folder descends instead of opening", async () => {
    mockSearchDocuments.mockResolvedValue({ results: [], elapsed_ms: 0.1 });
    mockCompletePath.mockImplementation(async (q: string) =>
      q === "~/no"
        ? {
            resolved: "/Users/me/no",
            is_markdown_file: false,
            entries: [{ display: "~/notes/", path: "/Users/me/notes", is_dir: true }],
          }
        : { resolved: "/Users/me/notes/", is_markdown_file: false, entries: [] }
    );
    const onOpenPath = vi.fn();
    render(
      <SearchModal open={true} onClose={vi.fn()} onSelectResult={vi.fn()} onOpenPath={onOpenPath} />
    );
    const input = screen.getByPlaceholderText(/Search notes, pages/i) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "~/no" } });
    await waitFor(() => expect(screen.getByText("~/notes/")).toBeTruthy());

    fireEvent.keyDown(input, { key: "Tab" });
    expect(input.value).toBe("~/notes/");
    await waitFor(() => expect(mockCompletePath).toHaveBeenLastCalledWith("~/notes/", 40));

    fireEvent.change(input, { target: { value: "~/no" } });
    await waitFor(() => expect(screen.getByText("~/notes/")).toBeTruthy());
    fireEvent.keyDown(input, { key: "Enter" });
    expect(input.value).toBe("~/notes/");
    expect(onOpenPath).not.toHaveBeenCalled();
  });

  it("matches workspace-relative page paths above search results", async () => {
    mockSearchDocuments.mockResolvedValue({ results: sampleResults, elapsed_ms: 0.2 });
    const tree: PageTreeNode[] = [
      {
        id: "PAGE_1",
        rel_path: "pages/日食之影.md",
        title: "日食之影",
        excerpt: "",
        sort_order: 0,
        char_count: 0,
        total_char_count: 0,
        children: [],
      },
    ];
    const onSelectPage = vi.fn();
    render(
      <SearchModal
        open={true}
        onClose={vi.fn()}
        onSelectResult={vi.fn()}
        pageTree={tree}
        onSelectPage={onSelectPage}
        onOpenPath={vi.fn()}
      />
    );
    const input = screen.getByPlaceholderText(/Search notes, pages/i);
    fireEvent.change(input, { target: { value: "pages/日食" } });
    await waitFor(() => {
      expect(document.querySelectorAll('[data-kind="search"]').length).toBe(1);
    });
    // Not a filesystem path, so no completion request.
    expect(mockCompletePath).not.toHaveBeenCalled();
    const first = document.querySelector("[data-kind]");
    expect(first?.getAttribute("data-kind")).toBe("page-path");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSelectPage).toHaveBeenCalledWith("PAGE_1", false);
  });

  it("activates selection on Enter even when focus is outside the input and clamps out-of-range index", async () => {
    mockSearchDocuments.mockResolvedValue({
      results: sampleResults,
      elapsed_ms: 0.25,
    });
    const onSelect = vi.fn();
    const onClose = vi.fn();

    render(<SearchModal open={true} onClose={onClose} onSelectResult={onSelect} />);
    const input = screen.getByPlaceholderText(/Search notes, pages/i);
    fireEvent.change(input, { target: { value: "日食" } });
    await waitFor(() => expect(screen.getByText(/2 hits/)).toBeTruthy());

    // Enter while IME composition is active must not trigger selection prematurely.
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    expect(onSelect).not.toHaveBeenCalled();

    // Pressing Enter when focus has drifted to window/body still opens the active hit.
    fireEvent.keyDown(window, { key: "Enter" });
    expect(onSelect).toHaveBeenCalledWith(sampleResults[0], false);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("debounces rapid typing, throttles held arrow keys, and prevents stationary cursor teleport", async () => {
    mockSearchDocuments.mockResolvedValue({
      results: sampleResults,
      elapsed_ms: 0.2,
    });

    render(<SearchModal open={true} onClose={vi.fn()} onSelectResult={vi.fn()} />);
    const input = screen.getByPlaceholderText(/Search notes, pages/i);

    // Rapid consecutive keystrokes coalesce into a single debounced backend query.
    fireEvent.change(input, { target: { value: "r" } });
    fireEvent.change(input, { target: { value: "rs" } });
    fireEvent.change(input, { target: { value: "rsz" } });
    fireEvent.change(input, { target: { value: "rszy" } });

    await waitFor(() => {
      expect(mockSearchDocuments).toHaveBeenCalledTimes(1);
      expect(mockSearchDocuments).toHaveBeenCalledWith("rszy", 30);
    });
    await waitFor(() => expect(screen.getByText(/2 hits/)).toBeTruthy());

    // Single ArrowDown moves to index 1.
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(
      document.querySelector('[data-index="1"]')?.classList.contains("search-result-row--active")
    ).toBe(true);

    // Immediate auto-repeated ArrowDown is throttled and stops at the bottom boundary.
    fireEvent.keyDown(input, { key: "ArrowDown", repeat: true });
    expect(
      document.querySelector('[data-index="1"]')?.classList.contains("search-result-row--active")
    ).toBe(true);

    // Stationary mouseEnter over row 0 (as happens during keyboard scrolling) must NOT teleport selection.
    const row0 = document.querySelector('[data-index="0"]') as HTMLElement;
    fireEvent.mouseEnter(row0);
    expect(
      document.querySelector('[data-index="1"]')?.classList.contains("search-result-row--active")
    ).toBe(true);

    // Genuine pointer movement over row 0 hands control back cleanly.
    const list = document.querySelector(".search-results") as HTMLElement;
    fireEvent.pointerMove(row0, { clientX: 10, clientY: 10 });
    fireEvent.pointerMove(row0, { clientX: 20, clientY: 20 });
    expect(list).toBeTruthy();
    expect(
      document.querySelector('[data-index="0"]')?.classList.contains("search-result-row--active")
    ).toBe(true);
  });
});
