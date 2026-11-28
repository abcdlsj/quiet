import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StreamTimeline } from "./StreamTimeline";
import type { DocumentRecord, MonthBucket } from "../types";

const mockReadDocument = vi.fn();
const mockGetStreamReview = vi.fn();

vi.mock("../api", () => ({
  api: {
    readDocument: (...args: unknown[]) => mockReadDocument(...args),
    getStreamReview: (...args: unknown[]) => mockGetStreamReview(...args),
  },
}));

// Make TanStack Virtual render deterministic items in jsdom/happy-dom (zero layout box height).
vi.mock("@tanstack/react-virtual", () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 140,
    getVirtualItems: () =>
      Array.from({ length: Math.min(count, 10) }, (_, index) => ({
        index,
        key: index,
        start: index * 140,
        size: 140,
      })),
    measureElement: () => {},
    scrollToIndex: vi.fn(),
  }),
}));

afterEach(() => {
  cleanup();
  mockReadDocument.mockReset();
  mockGetStreamReview.mockReset();
});

const items: DocumentRecord[] = [
  {
    id: "S1",
    rel_path: "thread/2026-11/S1.md",
    kind: "stream",
    parent_id: null,
    sort_order: 0,
    title: "",
    excerpt: "Short note visible in full.",
    is_truncated: false,
    char_count: 24,
    tags: ["journal"],
    agent_processed: false,
    meta_json: "{}",
    content_hash: "aaa",
    created_ms: 1_764_000_000_000,
    updated_ms: 1_764_000_000_000,
  },
  {
    id: "S2",
    rel_path: "thread/2026-10/S2.md",
    kind: "stream",
    parent_id: null,
    sort_order: 0,
    title: "",
    excerpt: "Truncated preview excerpt...",
    is_truncated: true,
    char_count: 520,
    tags: [],
    agent_processed: false,
    meta_json: "{}",
    content_hash: "bbb",
    created_ms: 1_761_000_000_000,
    updated_ms: 1_761_000_000_000,
  },
];

const months: MonthBucket[] = [
  { month: "2026-11", count: 1, first_offset: 0 },
  { month: "2026-10", count: 1, first_offset: 1 },
];

describe("StreamTimeline", () => {
  it("opens in calm reading mode without stealing focus and expands long entries on demand", async () => {
    mockReadDocument.mockResolvedValue({
      record: items[1],
      body_markdown: "Full expanded body fetched asynchronously from disk.",
      raw_markdown: "Full expanded body fetched asynchronously from disk.",
      children: [],
      backlinks: [],
    });

    render(
      <StreamTimeline
        items={items}
        total={2}
        hasMore={false}
        months={months}
        captureTrigger={0}
        onLoadMore={vi.fn()}
        onAddEntry={vi.fn().mockResolvedValue(undefined)}
      />
    );

    // Must not focus an editor on mount (DESIGN.md §7.1)
    expect(document.activeElement).toBe(document.body);
    expect(screen.getByText("Short note visible in full.")).toBeTruthy();

    // Long entry shows "Read full entry" and fetches full body via IPC
    const expandBtn = screen.getByRole("button", { name: /Read full entry/i });
    fireEvent.click(expandBtn);

    await waitFor(() => {
      expect(mockReadDocument).toHaveBeenCalledWith("S2");
      expect(
        screen.getByText("Full expanded body fetched asynchronously from disk.")
      ).toBeTruthy();
    });
  });

  it("expands WYSIWYG inline quick capture and submits on Cmd+Enter", async () => {
    const onAddEntry = vi.fn().mockResolvedValue(undefined);

    const { container } = render(
      <StreamTimeline
        items={items}
        total={2}
        hasMore={false}
        months={months}
        captureTrigger={0}
        onLoadMore={vi.fn()}
        onAddEntry={onAddEntry}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /Write a thought/i }));
    const pm = container.querySelector(".inline-capture-editor .quiet-prosemirror") as HTMLElement;
    expect(pm).toBeTruthy();

    // Simulate typing optional title + body into WYSIWYG editor and submitting via Cmd+Enter
    const titleInput = screen.getByLabelText("Title (optional)");
    fireEvent.change(titleInput, { target: { value: "Quick Title" } });
    pm.innerHTML = "<p>Captured inline note.</p>";
    fireEvent.input(pm);
    await waitFor(() => {
      fireEvent.keyDown(pm, { key: "Enter", metaKey: true });
      expect(onAddEntry).toHaveBeenCalledWith("Captured inline note.", [], "Quick Title");
    });
  });

  it("switches to Random Walk review mode and returns to timeline", async () => {
    mockGetStreamReview.mockResolvedValue([items[0]]);

    render(
      <StreamTimeline
        items={items}
        total={2}
        hasMore={false}
        months={months}
        captureTrigger={0}
        onLoadMore={vi.fn()}
        onAddEntry={vi.fn().mockResolvedValue(undefined)}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /Random Walk/i }));

    await waitFor(() => {
      expect(mockGetStreamReview).toHaveBeenCalledWith("random_walk", 12);
      expect(screen.getByText(/Random Walk · rediscover past notes/)).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: /Back to Timeline/i }));
    expect(screen.getByText(/2 entries · calm reading mode/)).toBeTruthy();
  });

  it("renders preview images in stream list entries and opens lightbox on click", () => {
    const withImages: DocumentRecord[] = [
      {
        ...items[0],
        id: "S_IMG",
        excerpt: "Photo caption",
        images: ["assets/7f/7f83.png", "https://example.com/a.jpg"],
      },
    ];

    const { container } = render(
      <StreamTimeline
        items={withImages}
        total={1}
        hasMore={false}
        months={months}
        captureTrigger={0}
        onLoadMore={vi.fn()}
        onAddEntry={vi.fn().mockResolvedValue(undefined)}
      />
    );

    const imgs = container.querySelectorAll<HTMLImageElement>(".stream-entry-media-img");
    expect(imgs.length).toBe(2);
    expect(imgs[0].getAttribute("src")).toBe("quiet-asset://localhost/7f/7f83.png");
    expect(imgs[1].getAttribute("src")).toBe("https://example.com/a.jpg");

    fireEvent.click(imgs[0].closest("button")!);
    expect(screen.getByRole("dialog", { name: "Image viewer" })).toBeTruthy();
  });
});
