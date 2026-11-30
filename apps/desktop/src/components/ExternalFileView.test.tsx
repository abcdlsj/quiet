import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ExternalFileView } from "./ExternalFileView";
import { HideMarkdownTitleContext } from "../settings/markdownTitle";

const mockReadExternalFile = vi.fn();
const mockSaveExternalFile = vi.fn();
const mockCloseExternalFile = vi.fn().mockResolvedValue(undefined);
const mockOnExternalFileChanged = vi.fn().mockResolvedValue(() => {});

vi.mock("../api", () => ({
  api: {
    readExternalFile: (...args: unknown[]) => mockReadExternalFile(...args),
    saveExternalFile: (...args: unknown[]) => mockSaveExternalFile(...args),
    closeExternalFile: (...args: unknown[]) => mockCloseExternalFile(...args),
    onExternalFileChanged: (...args: unknown[]) => mockOnExternalFileChanged(...args),
  },
}));

afterEach(() => {
  cleanup();
  mockReadExternalFile.mockReset();
  mockSaveExternalFile.mockReset();
  mockCloseExternalFile.mockClear();
  mockOnExternalFileChanged.mockClear();
});

describe("ExternalFileView (temporary read-only mode)", () => {
  it("renders a clear temporary read-only badge and never saves back to disk", async () => {
    const doc = {
      path: "/Users/demo/notes/reading-list.md",
      file_name: "reading-list.md",
      title: "Reading List",
      body_markdown: "# Books\n\nNotes here.\n",
      content_hash: "abc",
      modified_ms: 1_760_000_000_000,
      char_count: 16,
    };
    mockReadExternalFile.mockResolvedValue(doc);
    const onLoaded = vi.fn();

    render(
      <ExternalFileView path={doc.path} onError={vi.fn()} onLoaded={onLoaded} />
    );

    await waitFor(() => {
      expect(screen.getByText("Reading List")).toBeTruthy();
    });
    expect(screen.getByText("Temporary · Read-only")).toBeTruthy();
    expect(onLoaded).toHaveBeenCalledWith(doc);
    expect(mockSaveExternalFile).not.toHaveBeenCalled();

    // Editor canvas must be non-editable (contenteditable="false").
    const editable = document.querySelector(".ProseMirror");
    expect(editable?.getAttribute("contenteditable")).toBe("false");
  });

  it("hides the leading Markdown H1 by default and shows it when HideMarkdownTitleContext is false", async () => {
    const doc = {
      path: "/Users/demo/notes/reading-list.md",
      file_name: "reading-list.md",
      title: "Reading List",
      body_markdown: "# Books\n\nNotes here.\n",
      content_hash: "abc",
      modified_ms: 1_760_000_000_000,
      char_count: 16,
    };
    mockReadExternalFile.mockResolvedValue(doc);

    const { rerender } = render(
      <ExternalFileView path={doc.path} onError={vi.fn()} />
    );

    await waitFor(() => {
      expect(screen.getByText("Reading List")).toBeTruthy();
      expect(screen.getByText("Notes here.")).toBeTruthy();
    });
    expect(screen.queryByText("Books")).toBeNull();

    rerender(
      <HideMarkdownTitleContext.Provider value={false}>
        <ExternalFileView path={doc.path} onError={vi.fn()} />
      </HideMarkdownTitleContext.Provider>
    );

    await waitFor(() => {
      expect(screen.getByText("Books")).toBeTruthy();
    });
  });
});
