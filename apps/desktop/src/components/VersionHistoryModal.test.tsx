import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../api";
import type { DocumentDetail, DocumentVersion, DocumentVersionDetail } from "../types";
import { VersionHistoryModal } from "./VersionHistoryModal";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const VERSIONS: DocumentVersion[] = [
  {
    id: "1700000100000-aaaaaaaa",
    docId: "doc-1",
    savedMs: 1_700_000_100_000,
    bytes: 42,
    hash: "aaaaaaaa",
    bodyChars: 24,
    preview: "Second saved draft",
  },
  {
    id: "1700000000000-bbbbbbbb",
    docId: "doc-1",
    savedMs: 1_700_000_000_000,
    bytes: 38,
    hash: "bbbbbbbb",
    bodyChars: 19,
    preview: "Original good draft",
  },
];

const DETAILS: Record<string, DocumentVersionDetail> = {
  "1700000100000-aaaaaaaa": {
    id: "1700000100000-aaaaaaaa",
    docId: "doc-1",
    savedMs: 1_700_000_100_000,
    title: "Architecture Notes",
    bodyMarkdown: "Second saved draft body.\n",
    bodyChars: 24,
  },
  "1700000000000-bbbbbbbb": {
    id: "1700000000000-bbbbbbbb",
    docId: "doc-1",
    savedMs: 1_700_000_000_000,
    title: "Architecture Notes",
    bodyMarkdown: "Original good draft body.\n",
    bodyChars: 25,
  },
};

const RESTORED_DETAIL: DocumentDetail = {
  record: {
    id: "doc-1",
    rel_path: "pages/Architecture.md",
    kind: "page",
    parent_id: null,
    sort_order: 0,
    title: "Architecture Notes",
    excerpt: "Original good draft body.",
    is_truncated: false,
    char_count: 25,
    tags: [],
    agent_processed: false,
    meta_json: "{}",
    content_hash: "bbbbbbbb",
    created_ms: 1_700_000_000_000,
    updated_ms: 1_700_000_200_000,
    images: [],
  },
  body_markdown: "Original good draft body.\n",
  raw_markdown: "Original good draft body.\n",
  children: [],
  backlinks: [],
};

describe("VersionHistoryModal", () => {
  it("lists versions, switches preview on click, and restores the selected version", async () => {
    vi.spyOn(api, "listDocumentVersions").mockResolvedValue(VERSIONS);
    vi.spyOn(api, "readDocumentVersion").mockImplementation(async (_docId, vid) => DETAILS[vid]);
    const restoreSpy = vi
      .spyOn(api, "restoreDocumentVersion")
      .mockResolvedValue(RESTORED_DETAIL);

    const onClose = vi.fn();
    const onRestored = vi.fn();

    render(
      <VersionHistoryModal
        target={{ id: "doc-1", title: "Architecture Notes" }}
        onClose={onClose}
        onRestored={onRestored}
      />
    );

    await waitFor(() => {
      expect(screen.getByText("Second saved draft body.")).toBeTruthy();
    });

    // Switch to the older snapshot.
    fireEvent.click(screen.getByText("Original good draft"));
    await waitFor(() => {
      expect(screen.getByText("Original good draft body.")).toBeTruthy();
    });

    // Restore it.
    fireEvent.click(screen.getByRole("button", { name: "Restore this version" }));
    await waitFor(() => {
      expect(restoreSpy).toHaveBeenCalledWith("doc-1", "1700000000000-bbbbbbbb");
      expect(onRestored).toHaveBeenCalledWith(RESTORED_DETAIL);
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  it("shows an empty state when no snapshots exist yet", async () => {
    vi.spyOn(api, "listDocumentVersions").mockResolvedValue([]);

    render(
      <VersionHistoryModal
        target={{ id: "doc-empty", title: "Fresh Page" }}
        onClose={vi.fn()}
        onRestored={vi.fn()}
      />
    );

    await waitFor(() => {
      expect(screen.getByText("No previous versions yet")).toBeTruthy();
    });
  });
});
