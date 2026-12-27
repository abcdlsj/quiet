import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Editor } from "@tiptap/core";
import { EditorCanvas } from "./EditorCanvas";
import type { EditorCanvasHandle } from "./types";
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
  it("does not emit edits when viewing a linked note or toggling editability", async () => {
    const onSave = vi.fn();
    const onChange = vi.fn();
    let handle: EditorCanvasHandle | null = null;
    const props = {
      documentId: "untouched",
      markdown: "[海](thread/sea.md#quiet=id)",
      saveDebounceMs: 10,
      onSave, onChange,
      onHandleReady: (h: EditorCanvasHandle | null) => { handle = h; },
    };
    const { rerender } = render(<EditorCanvas {...props} />);
    await waitFor(() => expect(handle).not.toBeNull());
    rerender(<EditorCanvas {...props} readOnly />);
    rerender(<EditorCanvas {...props} />);
    await act(async () => { await handle?.flushSave(); });
    expect(onChange).not.toHaveBeenCalled();
    expect(onSave).not.toHaveBeenCalled();
  });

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

  it("opens a note on tap without showing a desktop hover hint", async () => {
    const onOpenInternalLink = vi.fn();
    render(
      <EditorCanvas documentId="mobile" markdown="[海](thread/a.md#quiet=abc)"
        openLinksOnTap onOpenInternalLink={onOpenInternalLink} />
    );
    const link = await screen.findByText("海");
    fireEvent.mouseMove(link);
    expect(document.querySelector(".quiet-link-status")).toBeNull();
    fireEvent.click(link);
    expect(onOpenInternalLink).toHaveBeenCalledWith("thread/a.md#quiet=abc", false);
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

  it("hides the leading H1 when hideLeadingHeading is enabled while preserving it on save and live toggles", async () => {
    const onSave = vi.fn();
    const editorBox: { current: Editor | null } = { current: null };
    const handleBox: { current: EditorCanvasHandle | null } = { current: null };

    const md = "# Document Title\n\n## Section One\n\nBody paragraph.\n";

    const { rerender } = render(
      <EditorCanvas
        documentId="doc-hide-h1"
        markdown={md}
        hideLeadingHeading
        saveDebounceMs={10}
        onSave={onSave}
        onEditorReady={(ed) => {
          editorBox.current = ed;
        }}
        onHandleReady={(h) => {
          handleBox.current = h;
        }}
      />
    );

    await waitFor(() => {
      expect(screen.getByText("Section One")).toBeTruthy();
      expect(screen.getByText("Body paragraph.")).toBeTruthy();
    });
    expect(screen.queryByText("Document Title")).toBeNull();
    expect(handleBox.current?.getMarkdown()).toBe(md);

    // Editing the body must keep the hidden `# Document Title` intact when saving.
    editorBox.current!.commands.insertContentAt(editorBox.current!.state.doc.content.size, {
      type: "paragraph",
      content: [{ type: "text", text: "Added line." }],
    });

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith(
        "# Document Title\n\n## Section One\n\nBody paragraph.\n\nAdded line.\n"
      );
    });

    const savesBeforeToggle = onSave.mock.calls.length;

    const updatedMd = "# Document Title\n\n## Section One\n\nBody paragraph.\n\nAdded line.\n";

    // Toggling hideLeadingHeading off restores the H1 immediately without losing edits or triggering a save.
    rerender(
      <EditorCanvas
        documentId="doc-hide-h1"
        markdown={updatedMd}
        hideLeadingHeading={false}
        saveDebounceMs={10}
        onSave={onSave}
        onEditorReady={(ed) => {
          editorBox.current = ed;
        }}
        onHandleReady={(h) => {
          handleBox.current = h;
        }}
      />
    );

    await waitFor(() => {
      expect(screen.getByText("Document Title")).toBeTruthy();
      expect(screen.getByText("Added line.")).toBeTruthy();
    });
    expect(onSave).toHaveBeenCalledTimes(savesBeforeToggle);

    // Toggling hideLeadingHeading back on hides the H1 again.
    rerender(
      <EditorCanvas
        documentId="doc-hide-h1"
        markdown={updatedMd}
        hideLeadingHeading
        saveDebounceMs={10}
        onSave={onSave}
        onEditorReady={(ed) => {
          editorBox.current = ed;
        }}
        onHandleReady={(h) => {
          handleBox.current = h;
        }}
      />
    );

    await waitFor(() => {
      expect(screen.queryByText("Document Title")).toBeNull();
      expect(screen.getByText("Added line.")).toBeTruthy();
    });
  });

  it("keeps an H1-only document editable and preserves the leading H1 when new body text is typed", async () => {
    const onSave = vi.fn();
    const editorBox: { current: Editor | null } = { current: null };

    render(
      <EditorCanvas
        documentId="doc-h1-only"
        markdown={"# Fresh Page\n\n"}
        hideLeadingHeading
        saveDebounceMs={10}
        onSave={onSave}
        onEditorReady={(ed) => {
          editorBox.current = ed;
        }}
      />
    );

    await waitFor(() => {
      expect(editorBox.current).toBeTruthy();
    });
    expect(screen.queryByText("Fresh Page")).toBeNull();
    expect(document.querySelector(".quiet-prosemirror p")).toBeTruthy();

    editorBox.current!.commands.insertContent("First sentence.");

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith("# Fresh Page\n\nFirst sentence.\n");
    });
  });

  it("flushes pending edits to the previous document's onSave when switching documentId to an empty folder page", async () => {
    const saveByDoc = vi.fn<(id: string, md: string) => void>();
    const editorBox: { current: Editor | null } = { current: null };

    const { rerender } = render(
      <EditorCanvas
        documentId="thread-memo-1"
        markdown={"Memo body from stream.\n"}
        saveDebounceMs={5000}
        onSave={(md) => saveByDoc("thread-memo-1", md)}
        onEditorReady={(ed) => {
          editorBox.current = ed;
        }}
      />
    );

    await waitFor(() => {
      expect(screen.getByText("Memo body from stream.")).toBeTruthy();
    });

    // Queue a pending debounced local edit on the memo thread.
    editorBox.current!.commands.insertContentAt(editorBox.current!.state.doc.content.size, {
      type: "paragraph",
      content: [{ type: "text", text: "Unsaved follow-up." }],
    });

    // Immediately switch to an empty directory page (before the debounce timer fires).
    rerender(
      <EditorCanvas
        documentId="page-dir-1"
        markdown={""}
        saveDebounceMs={5000}
        onSave={(md) => saveByDoc("page-dir-1", md)}
        onEditorReady={(ed) => {
          editorBox.current = ed;
        }}
      />
    );

    await waitFor(() => {
      expect(screen.queryByText("Memo body from stream.")).toBeNull();
      expect(screen.queryByText("Unsaved follow-up.")).toBeNull();
    });

    // The flushed save must target the memo thread, never the directory page.
    expect(saveByDoc).toHaveBeenCalledTimes(1);
    expect(saveByDoc).toHaveBeenCalledWith(
      "thread-memo-1",
      "Memo body from stream.\n\nUnsaved follow-up.\n"
    );
  });

  it("clears memo content cleanly when switching to an H1-only directory page with hideLeadingHeading", async () => {
    const saveByDoc = vi.fn<(id: string, md: string) => void>();

    const { rerender } = render(
      <EditorCanvas
        documentId="thread-memo-2"
        markdown={"Detailed memo content.\n"}
        hideLeadingHeading
        saveDebounceMs={10}
        onSave={(md) => saveByDoc("thread-memo-2", md)}
      />
    );

    await waitFor(() => {
      expect(screen.getByText("Detailed memo content.")).toBeTruthy();
    });

    rerender(
      <EditorCanvas
        documentId="page-dir-2"
        markdown={"# Folder Page\n"}
        hideLeadingHeading
        saveDebounceMs={10}
        onSave={(md) => saveByDoc("page-dir-2", md)}
      />
    );

    await waitFor(() => {
      expect(screen.queryByText("Detailed memo content.")).toBeNull();
      expect(screen.queryByText("Folder Page")).toBeNull();
    });
    expect(saveByDoc).not.toHaveBeenCalled();
  });

  it("resets undo/redo history on document switch so Ctrl/Cmd+Z never restores the previous page", async () => {
    const editorBox: { current: Editor | null } = { current: null };
    const saveByDoc = vi.fn<(id: string, md: string) => void>();

    const { rerender } = render(
      <EditorCanvas
        documentId="page-a"
        markdown={"Page A original text.\n"}
        saveDebounceMs={50}
        onSave={(md) => saveByDoc("page-a", md)}
        onEditorReady={(ed) => {
          editorBox.current = ed;
        }}
      />
    );

    await waitFor(() => {
      expect(editorBox.current).not.toBeNull();
      expect(screen.getByText("Page A original text.")).toBeTruthy();
    });

    // Make an edit on Page A so Page A has undo history too.
    editorBox.current!.commands.insertContentAt(editorBox.current!.state.doc.content.size, {
      type: "paragraph",
      content: [{ type: "text", text: "Page A extra line." }],
    });
    expect(editorBox.current!.can().undo()).toBe(true);

    // Switch to Page B.
    rerender(
      <EditorCanvas
        documentId="page-b"
        markdown={"Page B fresh content.\n"}
        saveDebounceMs={50}
        onSave={(md) => saveByDoc("page-b", md)}
        onEditorReady={(ed) => {
          editorBox.current = ed;
        }}
      />
    );

    await waitFor(() => {
      expect(screen.getByText("Page B fresh content.")).toBeTruthy();
      expect(screen.queryByText("Page A original text.")).toBeNull();
    });

    // Undo/Redo stack must be completely empty after switching pages.
    expect(editorBox.current!.can().undo()).toBe(false);
    expect(editorBox.current!.can().redo()).toBe(false);

    // Attempting undo must NOT restore Page A's text into Page B.
    editorBox.current!.commands.undo();
    expect(editorBox.current!.getText()).toContain("Page B fresh content.");
    expect(editorBox.current!.getText()).not.toContain("Page A");
    expect(saveByDoc).not.toHaveBeenCalledWith("page-b", expect.anything());

    // New edits on Page B should still undo cleanly back to Page B's initial content, never Page A.
    editorBox.current!.commands.insertContentAt(editorBox.current!.state.doc.content.size, {
      type: "paragraph",
      content: [{ type: "text", text: "Page B second line." }],
    });
    expect(editorBox.current!.can().undo()).toBe(true);
    editorBox.current!.commands.undo();
    expect(editorBox.current!.getText()).toContain("Page B fresh content.");
    expect(editorBox.current!.getText()).not.toContain("Page B second line.");
    expect(editorBox.current!.can().undo()).toBe(false);
  });

  it("drops in-flight async image uploads when documentId switches before upload resolves", async () => {
    let resolveUpload!: (src: string) => void;
    const onUploadImage = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          resolveUpload = resolve;
        })
    );
    const editorBox: { current: Editor | null } = { current: null };

    const { rerender } = render(
      <EditorCanvas
        documentId="upload-page-a"
        markdown={"Page A.\n"}
        onUploadImage={onUploadImage}
        onEditorReady={(ed) => {
          editorBox.current = ed;
        }}
      />
    );

    await waitFor(() => {
      expect(editorBox.current).not.toBeNull();
    });

    const pm = document.querySelector(".quiet-prosemirror") as HTMLElement;
    const file = new File([new Uint8Array([137, 80, 78, 71])], "shot.png", {
      type: "image/png",
    });
    fireEvent.paste(pm, {
      clipboardData: {
        items: [{ kind: "file", getAsFile: () => file }],
        files: [file],
      },
    });

    await waitFor(() => {
      expect(onUploadImage).toHaveBeenCalledTimes(1);
    });

    // Switch to Page B while Page A's upload is still in flight.
    rerender(
      <EditorCanvas
        documentId="upload-page-b"
        markdown={"Page B.\n"}
        onUploadImage={onUploadImage}
        onEditorReady={(ed) => {
          editorBox.current = ed;
        }}
      />
    );

    await waitFor(() => {
      expect(screen.getByText("Page B.")).toBeTruthy();
    });

    resolveUpload("assets/shot.png");
    await new Promise((r) => setTimeout(r, 20));

    expect(document.querySelector('img[src="assets/shot.png"]')).toBeNull();
    expect(editorBox.current!.getText()).toContain("Page B.");
  });

  it("does not pollute undo history when toggling hideLeadingHeading or applying external updates", async () => {
    const editorBox: { current: Editor | null } = { current: null };

    const { rerender } = render(
      <EditorCanvas
        documentId="page-settings"
        markdown={"# Hidden Title\n\nBody paragraph.\n"}
        hideLeadingHeading={false}
        onEditorReady={(ed) => {
          editorBox.current = ed;
        }}
      />
    );

    await waitFor(() => {
      expect(editorBox.current).not.toBeNull();
      expect(screen.getByText("Hidden Title")).toBeTruthy();
    });

    // Toggle hideLeadingHeading on.
    rerender(
      <EditorCanvas
        documentId="page-settings"
        markdown={"# Hidden Title\n\nBody paragraph.\n"}
        hideLeadingHeading
        onEditorReady={(ed) => {
          editorBox.current = ed;
        }}
      />
    );

    await waitFor(() => {
      expect(screen.queryByText("Hidden Title")).toBeNull();
      expect(screen.getByText("Body paragraph.")).toBeTruthy();
    });

    expect(editorBox.current!.can().undo()).toBe(false);
    editorBox.current!.commands.undo();
    expect(editorBox.current!.getText()).not.toContain("Hidden Title");

    // External update (e.g. CLI/Agent reload) must also stay out of undo history.
    rerender(
      <EditorCanvas
        documentId="page-settings"
        markdown={"# Hidden Title\n\nExternal synced body.\n"}
        hideLeadingHeading
        onEditorReady={(ed) => {
          editorBox.current = ed;
        }}
      />
    );

    await waitFor(() => {
      expect(screen.getByText("External synced body.")).toBeTruthy();
    });

    expect(editorBox.current!.can().undo()).toBe(false);
    editorBox.current!.commands.undo();
    expect(editorBox.current!.getText()).toContain("External synced body.");
  });

  it("renders toggle blocks with collapsible state and multi-color highlights", async () => {
    const md = [
      'A ==default== and <mark data-color="green">green</mark> highlight.',
      "",
      "<details>",
      "<summary>Toggle Heading</summary>",
      "",
      "Hidden details body",
      "",
      "</details>",
      "",
    ].join("\n");

    const { container } = render(<EditorCanvas documentId="doc-p2" markdown={md} />);

    await waitFor(() => {
      expect(screen.getByText("Toggle Heading")).toBeTruthy();
    });

    const greenMark = container.querySelector('mark[data-color="green"]');
    expect(greenMark?.textContent).toBe("green");

    const toggleEl = container.querySelector(".quiet-toggle");
    expect(toggleEl?.getAttribute("data-open")).toBe("false");

    const toggleBtn = container.querySelector(".quiet-toggle-btn") as HTMLButtonElement;
    fireEvent.click(toggleBtn);
    expect(toggleEl?.getAttribute("data-open")).toBe("true");
  });

  it("renders inline date/reminder pills in user dateFormat and edits via plain text input", async () => {
    const { container } = render(
      <EditorCanvas
        documentId="doc-date-fmt"
        markdown={"Review @(2026-12-09 16:30 !) and @(2026-12-10).\n"}
        dateFormat="YYMMDD HH:mm"
      />
    );

    await waitFor(() => {
      const pills = container.querySelectorAll(".quiet-mention-date");
      expect(pills.length).toBe(2);
    });

    const pills = container.querySelectorAll(".quiet-mention-date");
    expect(pills[0].textContent).toBe("@261209 16:30");
    expect(pills[1].textContent).toBe("@261210");

    // Open popover on the first pill and verify plain text input (no native date/time pickers).
    fireEvent.click(pills[0]);

    const dialog = await screen.findByRole("dialog", { name: "Edit date and reminder" });
    expect(dialog.querySelector('input[type="date"]')).toBeNull();
    expect(dialog.querySelector('input[type="time"]')).toBeNull();

    const textInput = dialog.querySelector('input[type="text"]') as HTMLInputElement;
    expect(textInput).not.toBeNull();
    expect(textInput.value).toBe("261209 16:30");

    // Invalid input sets aria-invalid and stays open on Enter.
    fireEvent.change(textInput, { target: { value: "not-a-date" } });
    fireEvent.keyDown(textInput, { key: "Enter" });
    expect(textInput.getAttribute("aria-invalid")).toBe("true");

    // Valid input in user's dateFormat commits and updates the pill label.
    fireEvent.change(textInput, { target: { value: "261215 09:45" } });
    fireEvent.keyDown(textInput, { key: "Enter" });

    await waitFor(() => {
      expect(pills[0].textContent).toBe("@261215 09:45");
    });
  });

  it("auto-grays overdue reminder when its parent checkbox is checked and supports manual dismiss", async () => {
    let latestMarkdown = "";
    const { container } = render(
      <EditorCanvas
        documentId="doc-reminder-done"
        markdown={
          "- [ ] Task reminder @(2020-01-01 09:00 !)\n\nStandalone reminder @(2020-01-02 10:00 !)\n"
        }
        onChange={(md) => {
          latestMarkdown = md;
        }}
      />
    );

    await waitFor(() => {
      expect(container.querySelectorAll(".quiet-mention-date").length).toBe(2);
    });

    const getPills = () => container.querySelectorAll(".quiet-mention-date");
    expect(getPills()[0].getAttribute("data-mention-state")).toBe("overdue");
    expect(getPills()[1].getAttribute("data-mention-state")).toBe("overdue");

    // 1. Checking the task item checkbox immediately grays out the nested reminder pill.
    const checkbox = container.querySelector(
      'ul[data-type="taskList"] input[type="checkbox"]'
    ) as HTMLInputElement;
    expect(checkbox).not.toBeNull();
    fireEvent.click(checkbox);

    await waitFor(() => {
      expect(getPills()[0].getAttribute("data-mention-state")).toBe("done");
      expect(getPills()[0].classList.contains("is-done")).toBe(true);
    });

    // 2. Clicking the standalone reminder pill lets the user mark it done manually (`!x`).
    fireEvent.click(getPills()[1]);
    const dialog = await screen.findByRole("dialog", { name: "Edit date and reminder" });
    const markDoneBtn = Array.from(dialog.querySelectorAll("button")).find((btn) =>
      btn.textContent?.includes("Mark as done")
    );
    expect(markDoneBtn).toBeDefined();
    fireEvent.click(markDoneBtn!);

    await waitFor(() => {
      expect(getPills()[1].getAttribute("data-mention-state")).toBe("done");
      expect(getPills()[1].classList.contains("is-done")).toBe(true);
      expect(latestMarkdown).toContain("@(2020-01-02 10:00 !x)");
    });

    // 3. Reopening the dismissed standalone reminder lets the user restore it.
    fireEvent.click(getPills()[1]);
    const dialog2 = await screen.findByRole("dialog", { name: "Edit date and reminder" });
    const restoreBtn = Array.from(dialog2.querySelectorAll("button")).find((btn) =>
      btn.textContent?.includes("Restore reminder")
    );
    expect(restoreBtn).toBeDefined();
    fireEvent.click(restoreBtn!);

    await waitFor(() => {
      expect(getPills()[1].getAttribute("data-mention-state")).toBe("overdue");
      expect(latestMarkdown).toContain("@(2020-01-02 10:00 !)");
    });
  });

  it("keeps @ menu focused on in-page date & reminder items without listing Link to page", async () => {
    const editorBox: { current: Editor | null } = { current: null };
    render(
      <EditorCanvas
        documentId="doc-at-menu"
        markdown=""
        dateFormat="YYMMDD HH:mm"
        mentionPages={[
          { id: "p1", title: "Architecture Notes", relPath: "pages/Architecture.md" },
        ]}
        onEditorReady={(ed) => {
          editorBox.current = ed;
        }}
      />
    );

    await waitFor(() => {
      expect(editorBox.current).not.toBeNull();
    });

    const ed = editorBox.current!;
    // Mock coordsAtPos in jsdom so the portal menu can position itself.
    ed.view.coordsAtPos = () => ({ top: 100, bottom: 120, left: 40, right: 48 });

    act(() => {
      fireEvent.focus(ed.view.dom);
      ed.commands.focus();
      ed.commands.insertContent("@");
    });

    const listbox = await screen.findByRole("listbox", { name: "Date and reminder" });
    expect(listbox.textContent).toContain("Today");
    expect(listbox.textContent).toContain("Now");
    expect(listbox.textContent).not.toContain("Link to page");
    expect(listbox.textContent).not.toContain("Architecture Notes");
  });

  it("renders [[Page]] wiki-links as clickable internal links and safely handles missing targets", async () => {
    const onOpenInternalLink = vi.fn();
    render(
      <EditorCanvas
        documentId="doc-wiki-render"
        markdown={"See [[设计规范]] and [[不存在的页面]].\n"}
        onOpenInternalLink={onOpenInternalLink}
      />
    );

    await waitFor(() => expect(screen.getByText("设计规范")).toBeTruthy());
    const mod = isMacPlatform() ? { metaKey: true } : { ctrlKey: true };

    const linkEl = screen.getByText("设计规范").closest("a");
    expect(linkEl).not.toBeNull();
    expect(linkEl?.getAttribute("href")).toBe("pages/设计规范.md");
    expect(linkEl?.getAttribute("data-wiki-target")).toBe("设计规范");

    // Plain click does not navigate while editing; Cmd/Ctrl+click invokes onOpenInternalLink.
    fireEvent.click(linkEl!);
    expect(onOpenInternalLink).not.toHaveBeenCalled();

    fireEvent.click(linkEl!, mod);
    expect(onOpenInternalLink).toHaveBeenCalledWith("pages/设计规范.md", false);

    // Clicking a missing target still routes through onOpenInternalLink without throwing.
    const missingEl = screen.getByText("不存在的页面").closest("a");
    expect(missingEl?.getAttribute("href")).toBe("pages/不存在的页面.md");
    fireEvent.click(missingEl!, mod);
    expect(onOpenInternalLink).toHaveBeenCalledWith("pages/不存在的页面.md", false);
  });

  it("converts typed and pasted [[Page]] wiki-links in place and preserves [[...]] markdown", async () => {
    const editorBox: { current: Editor | null } = { current: null };
    const onChange = vi.fn();
    render(
      <EditorCanvas
        documentId="doc-wiki-input"
        markdown=""
        onChange={onChange}
        onEditorReady={(ed) => {
          editorBox.current = ed;
        }}
      />
    );

    await waitFor(() => expect(editorBox.current).not.toBeNull());
    const ed = editorBox.current!;

    // Simulate typing `[[周报]` then closing `]` to fire the InputRule.
    act(() => {
      ed.commands.setContent("<p>查看 [[周报]</p>");
      const endPos = ed.state.doc.content.size - 1;
      ed.commands.setTextSelection(endPos);
      ed.view.someProp("handleTextInput", (fn) =>
        fn(ed.view, endPos, endPos, "]", () => ed.state.tr.insertText("]", endPos, endPos))
      );
    });

    await waitFor(() => {
      const anchor = ed.view.dom.querySelector('a[data-wiki-target="周报"]');
      expect(anchor).not.toBeNull();
      expect(anchor?.getAttribute("href")).toBe("pages/周报.md");
      expect(anchor?.textContent).toBe("周报");
    });

    expect(onChange).toHaveBeenLastCalledWith("查看 [[周报]]\n");

    // Simulate pasting plain text containing a wiki-link to fire the PasteRule.
    act(() => {
      ed.commands.setContent("<p></p>");
      const dt = new DataTransfer();
      dt.setData("text/plain", "参考 [[架构文档|架构]]");
      const pasteEvent = new ClipboardEvent("paste", {
        bubbles: true,
        cancelable: true,
        clipboardData: dt,
      });
      ed.view.dom.dispatchEvent(pasteEvent);
    });

    await waitFor(() => {
      const anchor = ed.view.dom.querySelector('a[data-wiki-target="架构文档"]');
      expect(anchor).not.toBeNull();
      expect(anchor?.getAttribute("href")).toBe("pages/架构文档.md");
      expect(anchor?.textContent).toBe("架构");
    });

    expect(onChange).toHaveBeenLastCalledWith("参考 [[架构文档|架构]]\n");
  });
});
