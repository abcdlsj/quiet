import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SearchModal } from "./SearchModal";
import type { SearchResult } from "../types";

const mockSearchDocuments = vi.fn();

vi.mock("../api", () => ({
  api: {
    searchDocuments: (...args: unknown[]) => mockSearchDocuments(...args),
  },
}));

afterEach(() => {
  cleanup();
  mockSearchDocuments.mockReset();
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

  it("opens result in right split reference pane on Opt+Enter", async () => {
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
});
