import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Highlight from "@tiptap/extension-highlight";
import Link from "@tiptap/extension-link";
import Placeholder from "@tiptap/extension-placeholder";
import { TableKit } from "@tiptap/extension-table";
import TaskItem from "@tiptap/extension-task-item";
import TaskList from "@tiptap/extension-task-list";

import { ImageLightbox } from "./components/ImageLightbox";
import { SelectionBubbleMenu } from "./components/SelectionBubbleMenu";
import { BlockMoveExtension } from "./extensions/BlockMoveExtension";
import { CalloutExtension } from "./extensions/CalloutExtension";
import { HeadingIndicatorExtension } from "./extensions/HeadingIndicatorExtension";
import { QuietImageExtension } from "./extensions/QuietImageExtension";
import { ViewBlockExtension } from "./extensions/ViewBlockExtension";
import { ImeSyncController } from "./imeGuard";
import { hasLinkModifier, linkModifierKey, linkOpenHint, toOpenableUrl } from "./links";
import {
  markdownToTiptap,
  mergeExternalViewUpdates,
  tiptapToMarkdown,
} from "./markdown";
import type { EditorCanvasProps } from "./types";

const defaultResolveAssetUrl = (src: string) => src;

interface LinkHover {
  /** Raw `href` as written in the Markdown. */
  href: string;
  /** Normalized URL when the link may be opened externally, else `null`. */
  url: string | null;
  /** Viewport x of the editor column, where the status pill sits. */
  left: number;
}

/** The `<a>` under `target` when it belongs to this editor. */
function linkAt(root: HTMLElement, target: EventTarget | null): HTMLAnchorElement | null {
  if (!(target instanceof Element)) return null;
  const link = target.closest("a[href]");
  return link instanceof HTMLAnchorElement && root.contains(link) ? link : null;
}

function inferImageExt(file: File): string {
  const fromName = file.name.split(".").pop()?.toLowerCase();
  if (fromName && /^[a-z0-9]{2,5}$/.test(fromName)) {
    return fromName;
  }
  switch (file.type) {
    case "image/png":
      return "png";
    case "image/jpeg":
      return "jpg";
    case "image/webp":
      return "webp";
    case "image/gif":
      return "gif";
    case "image/svg+xml":
      return "svg";
    case "image/avif":
      return "avif";
    default:
      return "png";
  }
}

export function EditorCanvas({
  documentId,
  markdown,
  readOnly = false,
  placeholder = "Start writing...",
  saveDebounceMs = 450,
  onSave,
  onUploadImage,
  onQueryView,
  resolveAssetUrl = defaultResolveAssetUrl,
  onTypingActivity,
  onBlur,
  onOpenLink,
  autoFocus = false,
}: EditorCanvasProps) {
  const [lightbox, setLightbox] = useState<{ src: string; alt: string } | null>(
    null
  );
  const [uploadingCount, setUploadingCount] = useState(0);
  const [linkHover, setLinkHover] = useState<LinkHover | null>(null);
  const [linkModifierHeld, setLinkModifierHeld] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  // Refs to keep ProseMirror handlers fresh without recreating the editor.
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;
  const onUploadImageRef = useRef(onUploadImage);
  onUploadImageRef.current = onUploadImage;
  const resolveAssetUrlRef = useRef(resolveAssetUrl);
  resolveAssetUrlRef.current = resolveAssetUrl;
  const onTypingActivityRef = useRef(onTypingActivity);
  onTypingActivityRef.current = onTypingActivity;
  const onBlurRef = useRef(onBlur);
  onBlurRef.current = onBlur;
  const onOpenLinkRef = useRef(onOpenLink);
  onOpenLinkRef.current = onOpenLink;

  // Tracks last markdown synchronized with disk/parent to distinguish self-updates
  // from external CLI / Agent updates.
  const lastSyncedDocIdRef = useRef(documentId);
  const lastSyncedMarkdownRef = useRef(markdown);
  const suppressNextUpdateRef = useRef(false);

  const editorRef = useRef<ReturnType<typeof useEditor>>(null);

  const applyExternalMarkdown = useCallback((externalMd: string) => {
    const ed = editorRef.current;
    if (!ed || ed.isDestroyed) return;

    const currentLocalMd = tiptapToMarkdown(ed.getJSON());
    const baseMd = lastSyncedMarkdownRef.current;

    let nextMd = externalMd;
    // If the user has unsaved local edits and only ` ```view ` blocks changed externally
    // (e.g., `quiet upsert-view`), merge the view blocks surgically without clobbering prose.
    if (currentLocalMd.trim() !== baseMd.trim()) {
      const merged = mergeExternalViewUpdates(baseMd, currentLocalMd, externalMd);
      if (merged !== null) {
        nextMd = merged;
      } else {
        // External prose also changed while user is actively editing; avoid clobbering.
        return;
      }
    }

    if (nextMd.trim() === currentLocalMd.trim()) {
      lastSyncedMarkdownRef.current = externalMd;
      return;
    }

    const prevSelection = ed.state.selection;
    suppressNextUpdateRef.current = true;
    const nextDoc = markdownToTiptap(nextMd, resolveAssetUrlRef.current);
    ed.commands.setContent(nextDoc, { emitUpdate: false });
    try {
      const clampedPos = Math.min(prevSelection.from, ed.state.doc.content.size);
      ed.commands.setTextSelection(clampedPos);
    } catch {
      // Ignore selection restoration if document shrank drastically
    }
    suppressNextUpdateRef.current = false;
    lastSyncedMarkdownRef.current = externalMd;
  }, []);

  const imeController = useMemo(
    () =>
      new ImeSyncController(
        {
          onFlushSave: (nextMd) => {
            lastSyncedMarkdownRef.current = nextMd;
            void onSaveRef.current?.(nextMd);
          },
          onApplyExternal: (extMd) => {
            applyExternalMarkdown(extMd);
          },
        },
        saveDebounceMs
      ),
    [applyExternalMarkdown, saveDebounceMs]
  );

  // Zero-base64 binary image ingestion pipeline (DESIGN.md §8.1)
  const ingestImageFiles = useCallback(async (files: File[]) => {
    const handler = onUploadImageRef.current;
    const ed = editorRef.current;
    if (!handler || !ed || ed.isDestroyed || files.length === 0) return;

    setUploadingCount((c) => c + files.length);
    try {
      for (const file of files) {
        const buffer = await file.arrayBuffer();
        const bytes = new Uint8Array(buffer);
        const ext = inferImageExt(file);
        const canonicalSrc = await handler(bytes, ext, file.type || "image/png");
        const displaySrc = resolveAssetUrlRef.current(canonicalSrc);
        const alt = file.name.replace(/\.[^.]+$/, "");

        ed.chain()
          .focus()
          .insertContent({
            type: "image",
            attrs: {
              src: displaySrc,
              canonicalSrc,
              alt,
            },
          })
          .run();
      }
    } finally {
      setUploadingCount((c) => Math.max(0, c - files.length));
    }
  }, []);

  const extensions = useMemo(
    () => [
      StarterKit.configure({
        heading: { levels: [1, 2, 3, 4, 5, 6] },
        link: false,
      }),
      Highlight,
      Link.configure({
        // Opening is handled below: Cmd/Ctrl+click only, http(s)/mailto only.
        openOnClick: false,
        autolink: true,
        HTMLAttributes: {
          rel: "noopener noreferrer",
        },
      }),
      Placeholder.configure({
        placeholder,
      }),
      TableKit.configure({
        table: { resizable: false },
      }),
      TaskList,
      CalloutExtension,
      TaskItem.configure({ nested: true }),
      QuietImageExtension,
      ViewBlockExtension.configure({
        onQueryView,
      }),
      HeadingIndicatorExtension,
      BlockMoveExtension,
    ],
    [onQueryView, placeholder]
  );

  const initialContent = useMemo(
    () => markdownToTiptap(markdown, resolveAssetUrl),
    // Initial document only; subsequent updates are synchronized explicitly below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const editor = useEditor({
    extensions,
    content: initialContent,
    editable: !readOnly,
    autofocus: autoFocus ? "end" : false,
    editorProps: {
      attributes: {
        class: "quiet-prosemirror",
        spellcheck: "true",
      },
      handleDOMEvents: {
        compositionstart: () => {
          imeController.onCompositionStart();
          return false;
        },
        compositionend: (view) => {
          // Defer one microtask so ProseMirror commits final IME text into state first.
          queueMicrotask(() => {
            const ed = editorRef.current;
            if (!ed || ed.isDestroyed) return;
            const latestMd = tiptapToMarkdown(ed.getJSON());
            imeController.onCompositionEnd(latestMd);
            void view;
          });
          return false;
        },
        mousemove: (view, evt) => {
          setLinkModifierHeld(hasLinkModifier(evt));
          const link = linkAt(view.dom, evt.target);
          const href = link?.getAttribute("href") ?? null;
          setLinkHover((prev) => {
            if (!href) return null;
            if (prev?.href === href) return prev;
            const left = rootRef.current?.getBoundingClientRect().left ?? 0;
            return { href, url: toOpenableUrl(href), left };
          });
          return false;
        },
        mouseleave: () => {
          setLinkHover(null);
          return false;
        },
        keydown: (_view, evt) => {
          // Typing hides the status pill until the pointer moves again.
          if (evt.key !== linkModifierKey()) setLinkHover(null);
          return false;
        },
        mousedown: (view, evt) => {
          // Keep the caret where it is on Cmd/Ctrl+click on a link.
          if (evt.button !== 0 || !hasLinkModifier(evt)) return false;
          const link = linkAt(view.dom, evt.target);
          if (!link || !onOpenLinkRef.current) return false;
          evt.preventDefault();
          return true;
        },
        click: (view, evt) => {
          const link = linkAt(view.dom, evt.target);
          if (link) {
            // Never let the webview navigate itself (read-only views have live anchors).
            evt.preventDefault();
            if (evt.button === 0 && hasLinkModifier(evt)) {
              // `getAttribute`, not `link.href`: relative hrefs must not resolve
              // against the app origin and become "http" URLs.
              const url = toOpenableUrl(link.getAttribute("href"));
              if (url) onOpenLinkRef.current?.(url);
              return true;
            }
            return false;
          }
          const target = evt.target as HTMLElement | null;
          if (target instanceof HTMLImageElement && target.classList.contains("quiet-editor-image")) {
            setLightbox({
              src: target.currentSrc || target.src,
              alt: target.alt || "",
            });
            return true;
          }
          return false;
        },
      },
      handlePaste: (_view, evt) => {
        if (readOnly || !onUploadImageRef.current) return false;
        const items = Array.from(evt.clipboardData?.items ?? []);
        const imageFiles = items
          .filter((item) => item.kind === "file" && item.type.startsWith("image/"))
          .map((item) => item.getAsFile())
          .filter((f): f is File => f !== null);
        if (imageFiles.length === 0) return false;

        evt.preventDefault();
        void ingestImageFiles(imageFiles);
        return true;
      },
      handleDrop: (_view, evt) => {
        if (readOnly || !onUploadImageRef.current) return false;
        const files = Array.from(evt.dataTransfer?.files ?? []).filter((f) =>
          f.type.startsWith("image/")
        );
        if (files.length === 0) return false;

        evt.preventDefault();
        void ingestImageFiles(files);
        return true;
      },
    },
    onUpdate: ({ editor: ed }) => {
      if (suppressNextUpdateRef.current || readOnly) return;
      onTypingActivityRef.current?.();
      const serialized = tiptapToMarkdown(ed.getJSON());
      imeController.onLocalEdit(serialized);
    },
    onBlur: () => {
      if (!readOnly) {
        imeController.flushSaveNow();
        onBlurRef.current?.();
      }
    },
  });

  editorRef.current = editor;

  // Toggle editable state if readOnly prop changes.
  useEffect(() => {
    if (editor && !editor.isDestroyed) {
      editor.setEditable(!readOnly);
    }
  }, [editor, readOnly]);

  // Synchronize document switches AND external CLI/Agent updates through the IME guard.
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;

    if (lastSyncedDocIdRef.current !== documentId) {
      imeController.flushSaveNow();
      imeController.reset();
      lastSyncedDocIdRef.current = documentId;
      lastSyncedMarkdownRef.current = markdown;

      suppressNextUpdateRef.current = true;
      editor.commands.setContent(
        markdownToTiptap(markdown, resolveAssetUrlRef.current),
        { emitUpdate: false }
      );
      suppressNextUpdateRef.current = false;
      return;
    }

    if (markdown !== lastSyncedMarkdownRef.current) {
      imeController.onExternalUpdate(markdown);
    }
  }, [documentId, editor, imeController, markdown]);

  // Track the link modifier (Cmd on macOS, Ctrl elsewhere) while the pointer rests.
  useEffect(() => {
    const modifier = linkModifierKey();
    const onKey = (evt: KeyboardEvent) => {
      if (evt.key === modifier) setLinkModifierHeld(evt.type === "keydown");
    };
    const onBlurWindow = () => setLinkModifierHeld(false);
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKey);
    window.addEventListener("blur", onBlurWindow);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKey);
      window.removeEventListener("blur", onBlurWindow);
    };
  }, []);

  const linkArmed = Boolean(linkModifierHeld && linkHover?.url && onOpenLink);

  // Flush any pending save cleanly on unmount.
  useEffect(() => {
    return () => {
      imeController.flushSaveNow();
    };
  }, [imeController]);

  return (
    <div
      ref={rootRef}
      className={`quiet-editor-root ${readOnly ? "quiet-editor-root--readonly" : ""} ${
        linkArmed ? "quiet-editor-root--link-armed" : ""
      }`}
    >
      {uploadingCount > 0 && (
        <div className="quiet-upload-pill tabular-nums">
          Saving {uploadingCount} {uploadingCount === 1 ? "image" : "images"} to assets/…
        </div>
      )}

      {!readOnly && <SelectionBubbleMenu editor={editor} />}

      <EditorContent editor={editor} />

      {linkHover &&
        createPortal(
          <div
            className="quiet-link-status"
            role="status"
            style={{ left: Math.max(8, linkHover.left) }}
            data-armed={linkArmed ? "true" : undefined}
          >
            <span className="quiet-link-status-url">{linkHover.href}</span>
            {linkHover.url && onOpenLink && !linkArmed && (
              <span className="quiet-link-status-hint">{linkOpenHint()}</span>
            )}
          </div>,
          document.body
        )}

      <ImageLightbox
        src={lightbox?.src ?? null}
        alt={lightbox?.alt ?? ""}
        onClose={() => setLightbox(null)}
      />
    </div>
  );
}
