import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DocumentDetail } from "../types";
import { DocumentView } from "./DocumentView";

vi.mock("@quiet/editor-canvas", async () => {
  const actual = await vi.importActual<typeof import("@quiet/editor-canvas")>(
    "@quiet/editor-canvas"
  );
  return {
    ...actual,
    EditorCanvas: () => <div data-testid="mock-editor-canvas" />,
  };
});

afterEach(() => {
  cleanup();
});

function makeDetail(overrides: Partial<DocumentDetail["record"]> = {}): DocumentDetail {
  return {
    record: {
      id: "doc-1",
      rel_path: "stream/2026/12/17-2023.md",
      kind: "stream",
      parent_id: null,
      sort_order: 0,
      title: "",
      excerpt: "hello",
      is_truncated: false,
      char_count: 5,
      tags: [],
      agent_processed: false,
      meta_json: "{}",
      content_hash: "abc",
      created_ms: Date.UTC(2026, 11, 17, 12, 23),
      updated_ms: Date.UTC(2026, 11, 17, 12, 23),
      ...overrides,
    },
    body_markdown: "hello",
    raw_markdown: "hello",
    children: [],
    backlinks: [],
  };
}

describe("DocumentView untitled stream header", () => {
  it("hides the giant title input for untitled stream threads and reveals it via Add title", () => {
    const onSaveDocument = vi.fn().mockResolvedValue(undefined);
    render(
      <DocumentView
        detail={makeDetail({ kind: "stream", title: "" })}
        loading={false}
        isPeek
        onSelectPage={vi.fn()}
        onSaveDocument={onSaveDocument}
      />
    );

    expect(screen.queryByLabelText("Page title")).toBeNull();
    const addBtn = screen.getByRole("button", { name: "Add title" });
    expect(addBtn).toBeTruthy();

    fireEvent.click(addBtn);
    const input = screen.getByLabelText("Page title") as HTMLInputElement;
    expect(input.placeholder).toBe("Title");
    expect(document.activeElement).toBe(input);

    // Pressing Escape cancels without saving and returns to the compact untitled header.
    fireEvent.keyDown(input, { key: "Escape" });
    expect(onSaveDocument).not.toHaveBeenCalled();
    expect(screen.queryByLabelText("Page title")).toBeNull();

    // Clicking Add title again and committing a title saves it.
    fireEvent.click(screen.getByRole("button", { name: "Add title" }));
    const nextInput = screen.getByLabelText("Page title") as HTMLInputElement;
    fireEvent.change(nextInput, { target: { value: "Toothache note" } });
    fireEvent.blur(nextInput);
    expect(onSaveDocument).toHaveBeenCalledWith("doc-1", "hello", "Toothache note");
  });

  it("renders the title input directly for titled stream threads", () => {
    render(
      <DocumentView
        detail={makeDetail({ kind: "stream", title: "Existing Memo" })}
        loading={false}
        onSelectPage={vi.fn()}
      />
    );

    const input = screen.getByLabelText("Page title") as HTMLInputElement;
    expect(input.value).toBe("Existing Memo");
    expect(screen.queryByRole("button", { name: "Add title" })).toBeNull();
  });

  it("keeps the title input visible with Untitled placeholder for untitled pages", () => {
    render(
      <DocumentView
        detail={makeDetail({
          id: "page-1",
          rel_path: "pages/untitled.md",
          kind: "page",
          title: "",
        })}
        loading={false}
        onSelectPage={vi.fn()}
      />
    );

    const input = screen.getByLabelText("Page title") as HTMLInputElement;
    expect(input.placeholder).toBe("Untitled");
    expect(screen.queryByRole("button", { name: "Add title" })).toBeNull();
  });
});
