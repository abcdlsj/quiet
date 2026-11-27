import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EditorCanvas } from "./EditorCanvas";
import { isMacPlatform } from "./links";

afterEach(() => {
  cleanup();
});

const VIEW_DOC = `# Character Dossier

Handwritten introduction.

\`\`\`view
id: character-status
title: Core Character Status
layout: table
updated_by: agent
columns:
  - key: name
    label: Character
    type: text
    width: 140
  - key: faction
    label: Faction
    type: badge
  - key: mentions
    label: Mentions
    type: number
rows:
  - name: Lin Ce
    faction:
      text: Observatory
      color: blue
    mentions: 148
\`\`\`
`;

describe("EditorCanvas (Tiptap v3)", () => {
  it("renders declarative ```view blocks as read-only Notion-style tables with badges and tabular numbers", async () => {
    render(
      <EditorCanvas
        documentId="doc-1"
        markdown={VIEW_DOC}
        readOnly={false}
      />
    );

    await waitFor(() => {
      expect(screen.getByText("Core Character Status")).toBeTruthy();
      expect(screen.getByText("Lin Ce")).toBeTruthy();
      expect(screen.getByText("Observatory")).toBeTruthy();
      expect(screen.getByText("148")).toBeTruthy();
    });

    const badge = screen.getByText("Observatory");
    expect(badge.getAttribute("data-color")).toBe("blue");

    // True WYSIWYG: raw ```view YAML fence must NOT appear as text
    expect(screen.queryByText("```view")).toBeNull();
  });

  it("executes mode: query view blocks through onQueryView callback", async () => {
    const onQueryView = vi.fn().mockResolvedValue([
      { title: "Chapter 1", chars: 2400 },
      { title: "Chapter 2", chars: 3150 },
    ]);

    const queryDoc = `\`\`\`view
id: chapter-stats
title: Chapter Overview
mode: query
layout: table
columns:
  - key: title
    label: Chapter
    type: text
  - key: chars
    label: Characters
    type: number
query:
  kind: page
  limit: 10
\`\`\`
`;

    render(
      <EditorCanvas
        documentId="doc-query"
        markdown={queryDoc}
        onQueryView={onQueryView}
      />
    );

    await waitFor(() => {
      expect(onQueryView).toHaveBeenCalledWith({ kind: "page", limit: 10 });
      expect(screen.getByText("Chapter 1")).toBeTruthy();
      expect(screen.getByText("3,150")).toBeTruthy();
    });
  });

  it("suspends external updates during DOM compositionstart..compositionend", async () => {
    const { rerender } = render(
      <EditorCanvas
        documentId="doc-ime"
        markdown={"# Initial Title\n\nBase paragraph.\n"}
      />
    );

    await waitFor(() => {
      expect(screen.getByText("Base paragraph.")).toBeTruthy();
    });

    const pm = document.querySelector(".quiet-prosemirror") as HTMLElement;
    expect(pm).toBeTruthy();

    // Begin Chinese IME composition
    fireEvent.compositionStart(pm);

    // Incoming external update while composing must NOT inject yet
    rerender(
      <EditorCanvas
        documentId="doc-ime"
        markdown={"# Initial Title\n\nUpdated by CLI during IME.\n"}
      />
    );

    expect(screen.queryByText("Updated by CLI during IME.")).toBeNull();
    expect(screen.getByText("Base paragraph.")).toBeTruthy();

    // End IME composition -> deferred external update applies cleanly
    fireEvent.compositionEnd(pm);

    await waitFor(() => {
      expect(screen.getByText("Updated by CLI during IME.")).toBeTruthy();
    });
  });

  it("uploads pasted binary images via Uint8Array without base64", async () => {
    const onUploadImage = vi
      .fn()
      .mockResolvedValue("assets/ab/abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789.png");

    render(
      <EditorCanvas
        documentId="doc-img"
        markdown={"Drop an image here.\n"}
        onUploadImage={onUploadImage}
        resolveAssetUrl={(src) =>
          `quiet-asset://localhost/${src.replace(/^assets\//, "")}`
        }
      />
    );

    await waitFor(() => {
      expect(screen.getByText("Drop an image here.")).toBeTruthy();
    });

    const pm = document.querySelector(".quiet-prosemirror") as HTMLElement;
    const rawBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const file = new File([rawBytes], "diagram.png", { type: "image/png" });

    // Dispatch synthetic paste event carrying a binary File item
    const pasteEvent = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(pasteEvent, "clipboardData", {
      value: {
        getData: () => "",
        items: [
          {
            kind: "file",
            type: "image/png",
            getAsFile: () => file,
          },
        ],
      },
    });
    pm.dispatchEvent(pasteEvent);

    await waitFor(() => {
      expect(onUploadImage).toHaveBeenCalledTimes(1);
    });

    const [uploadedBytes, ext, mime] = onUploadImage.mock.calls[0];
    expect(uploadedBytes).toBeInstanceOf(Uint8Array);
    expect(Array.from(uploadedBytes as Uint8Array)).toEqual(Array.from(rawBytes));
    expect(ext).toBe("png");
    expect(mime).toBe("image/png");

    await waitFor(() => {
      const img = document.querySelector("img.quiet-editor-image") as HTMLImageElement | null;
      expect(img).toBeTruthy();
      expect(img?.getAttribute("src")).toContain("quiet-asset://localhost/ab/");
      expect(img?.getAttribute("data-canonical-src")).toContain("assets/ab/");
    });
  });

  it("falls back to native clipboard image reader when WebView clipboardData is empty", async () => {
    const onReadClipboardImage = vi
      .fn()
      .mockResolvedValue("assets/cd/cdef0123456789cdef0123456789cdef0123456789cdef0123456789cdef0123.png");

    render(
      <EditorCanvas
        documentId="doc-native-img"
        markdown={"Paste screenshot here.\n"}
        onReadClipboardImage={onReadClipboardImage}
        resolveAssetUrl={(src) =>
          `quiet-asset://localhost/${src.replace(/^assets\//, "")}`
        }
      />
    );

    await waitFor(() => {
      expect(screen.getByText("Paste screenshot here.")).toBeTruthy();
    });

    const pm = document.querySelector(".quiet-prosemirror") as HTMLElement;
    const pasteEvent = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(pasteEvent, "clipboardData", {
      value: {
        getData: () => "",
        items: [],
        files: [],
      },
    });
    pm.dispatchEvent(pasteEvent);

    await waitFor(() => {
      expect(onReadClipboardImage).toHaveBeenCalledTimes(1);
    });

    await waitFor(() => {
      const img = document.querySelector("img.quiet-editor-image") as HTMLImageElement | null;
      expect(img).toBeTruthy();
      expect(img?.getAttribute("src")).toContain("quiet-asset://localhost/cd/");
      expect(img?.getAttribute("data-canonical-src")).toContain("assets/cd/");
    });
  });

  it("renders GitHub alerts as callouts with icon + title and keeps the source on save", async () => {
    const md = "> [!TIP]\n> Press Cmd+K to search.\n\n> [!CAUTION]\n> Irreversible.\n";
    render(<EditorCanvas documentId="doc-callout" markdown={md} />);

    await waitFor(() => {
      expect(document.querySelectorAll(".quiet-callout")).toHaveLength(2);
    });
    const [tip, caution] = Array.from(document.querySelectorAll(".quiet-callout"));
    expect(tip.getAttribute("data-callout")).toBe("tip");
    expect(tip.querySelector(".quiet-callout-title")?.textContent).toBe("Tip");
    expect(tip.querySelector(".quiet-callout-title svg")).toBeTruthy();
    expect(tip.querySelector(".quiet-callout-body")?.textContent).toBe("Press Cmd+K to search.");
    expect(caution.getAttribute("data-callout")).toBe("caution");
    // The `[!TIP]` marker is syntax, never visible text.
    expect(screen.queryByText(/\[!TIP\]/)).toBeNull();
  });

  it("opens http(s)/mailto links only on Cmd/Ctrl+click and shows the URL on hover", async () => {
    const onOpenLink = vi.fn();
    const md = "[Docs](https://example.com/docs) [Bad](javascript:alert(1)) [Rel](notes/a.md)\n";
    render(<EditorCanvas documentId="doc-links" markdown={md} onOpenLink={onOpenLink} />);

    await waitFor(() => expect(screen.getByText("Docs")).toBeTruthy());
    const mod = isMacPlatform() ? { metaKey: true } : { ctrlKey: true };
    const docs = screen.getByText("Docs");

    fireEvent.click(docs);
    expect(onOpenLink).not.toHaveBeenCalled();

    fireEvent.mouseMove(docs);
    expect(document.querySelector(".quiet-link-status")?.textContent).toContain(
      "https://example.com/docs"
    );
    fireEvent.mouseMove(docs, mod);
    expect(document.querySelector(".quiet-editor-root--link-armed")).toBeTruthy();

    fireEvent.click(docs, mod);
    expect(onOpenLink).toHaveBeenCalledWith("https://example.com/docs");

    fireEvent.click(screen.getByText("Bad"), mod);
    fireEvent.click(screen.getByText("Rel"), mod);
    expect(onOpenLink).toHaveBeenCalledTimes(1);

    // Unsafe links never arm the pointer cursor.
    fireEvent.mouseMove(screen.getByText("Bad"), mod);
    expect(document.querySelector(".quiet-editor-root--link-armed")).toBeNull();
  });

  it("renders workspace file attachments as cards and supports pasting non-image files", async () => {
    const onOpenAttachment = vi.fn();
    const onUploadImage = vi.fn().mockResolvedValue("assets/ab/123456.pdf");

    render(
      <EditorCanvas
        documentId="doc-attach"
        markdown={'[Spec.pdf](assets/01/spec.pdf "420 KB")\n'}
        onUploadImage={onUploadImage}
        onOpenAttachment={onOpenAttachment}
      />
    );

    await waitFor(() => {
      expect(screen.getByText("Spec.pdf")).toBeTruthy();
      expect(screen.getByText("420 KB")).toBeTruthy();
      expect(screen.getByText("Attachment")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "Open Spec.pdf" }));
    expect(onOpenAttachment).toHaveBeenCalledWith("assets/01/spec.pdf", false);

    fireEvent.click(screen.getByRole("button", { name: "Reveal Spec.pdf in Finder" }));
    expect(onOpenAttachment).toHaveBeenCalledWith("assets/01/spec.pdf", true);

    // Paste a non-image PDF file directly into the editor
    const pdfFile = new File([new Uint8Array([37, 80, 68, 70])], "invoice.pdf", {
      type: "application/pdf",
    });
    const pm = document.querySelector(".quiet-prosemirror") as HTMLElement;
    const pasteEvent = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(pasteEvent, "clipboardData", {
      value: {
        getData: () => "",
        types: ["Files"],
        items: [{ kind: "file", getAsFile: () => pdfFile }],
        files: [pdfFile],
      },
    });
    pm.dispatchEvent(pasteEvent);

    await waitFor(() => {
      expect(onUploadImage).toHaveBeenCalledTimes(1);
      expect(screen.getByText("invoice.pdf")).toBeTruthy();
    });
  });
});
