import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { EditorContent, useEditor } from "@tiptap/react";
import { EditorState, NodeSelection, TextSelection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import CodeBlockLowlight from "@tiptap/extension-code-block-lowlight";
import StarterKit from "@tiptap/starter-kit";
import { insertNoteLink } from "./noteLink";
import { QuietLinkExtension } from "./extensions/QuietLinkExtension";
import Placeholder from "@tiptap/extension-placeholder";
import { TableKit } from "@tiptap/extension-table";
import TaskItem from "@tiptap/extension-task-item";
import TaskList from "@tiptap/extension-task-list";
import { common, createLowlight } from "lowlight";
import "katex/dist/katex.min.css";

import { IMAGE_SELECT_META, ImageLayoutMenu } from "./components/ImageLayoutMenu";
import { ImageLightbox } from "./components/ImageLightbox";
import { InlineCommandMenu } from "./components/InlineCommandMenu";
import { SelectionBubbleMenu } from "./components/SelectionBubbleMenu";
import { DEFAULT_DATE_FORMAT, EditorDateFormatContext } from "./dateFormat";
import {
  AttachmentExtension,
  formatByteSize,
  inferAttachmentExt,
} from "./extensions/AttachmentExtension";
import { BlockMoveExtension } from "./extensions/BlockMoveExtension";
import { ListJoinExtension } from "./extensions/ListJoinExtension";
import { TrailingBreakCaretExtension } from "./extensions/TrailingBreakCaretExtension";
import { CalloutExtension } from "./extensions/CalloutExtension";
import { HeadingIndicatorExtension } from "./extensions/HeadingIndicatorExtension";
import { MathBlockExtension, MathInlineExtension } from "./extensions/MathExtension";
import { MermaidBlockExtension } from "./extensions/MermaidBlockExtension";
import { MentionDateExtension } from "./extensions/MentionDateExtension";
import { QuietHighlightExtension } from "./extensions/QuietHighlightExtension";
import { QuietImageExtension } from "./extensions/QuietImageExtension";
import {
  ToggleBlockExtension,
  ToggleContentExtension,
  ToggleSummaryExtension,
} from "./extensions/ToggleExtension";
import { ViewBlockExtension } from "./extensions/ViewBlockExtension";
import { ImeSyncController } from "./imeGuard";
import {
  hasLinkModifier,
  isInternalMarkdownHref,
  linkModifierKey,
  linkOpenHint,
  toOpenableUrl,
} from "./links";
import {
  joinLeadingHeading,
  markdownToTiptap,
  parseNoteLink,
  mergeExternalViewUpdates,
  splitLeadingHeading,
  tiptapToMarkdown,
} from "./markdown";
import type { EditorCanvasHandle, EditorCanvasProps, PastedFileAsset } from "./types";

const defaultResolveAssetUrl = (src: string) => src;

const lowlight = createLowlight(common);
lowlight.registerAlias({
  go: ["golang"],
  javascript: ["jsx", "mjs", "cjs"],
  typescript: ["tsx", "mts"],
  bash: ["sh", "zsh", "shell"],
  ini: ["toml"],
});

interface LinkHover {
  /** Raw `href` as written in the Markdown. */
  href: string;
  /** Normalized URL when the link may be opened externally, else `null`. */
  url: string | null;
  /** True when the link targets an internal workspace Markdown page. */
  internal: boolean;
  /** Viewport x of the editor column, where the status pill sits. */
  left: number;
}

/** The `<a>` under `target` when it belongs to this editor. */
function linkAt(root: HTMLElement, target: EventTarget | null): HTMLAnchorElement | null {
  if (!(target instanceof Element)) return null;
  const link = target.closest("a[href]");
  return link instanceof HTMLAnchorElement && root.contains(link) ? link : null;
}

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|svg|avif|heic|heif|bmp|tiff?|ico)$/i;

/** Document position of the image node rendered by `img`, or `null`. */
function imagePosAtDom(view: EditorView, img: HTMLElement): number | null {
  let pos: number;
  try {
    pos = view.posAtDOM(img, 0);
  } catch {
    return null;
  }
  for (const candidate of [pos, pos - 1]) {
    if (candidate < 0) continue;
    const node = view.state.doc.nodeAt(candidate);
    if (node?.type.name === "image" && view.nodeDOM(candidate) === img) return candidate;
  }
  return null;
}

function isImageFile(file: File): boolean {
  return file.type.startsWith("image/") || IMAGE_EXT_RE.test(file.name);
}

function isTiffFile(file: File): boolean {
  return file.type === "image/tiff" || /\.tiff?$/i.test(file.name);
}

function extractPastedFiles(data: DataTransfer | null | undefined): File[] {
  if (!data) return [];
  const files: File[] = [];
  const seen = new Set<string>();
  const push = (f: File | null) => {
    if (!f) return;
    const key = `${f.name}:${f.size}:${f.type}`;
    if (seen.has(key)) return;
    seen.add(key);
    files.push(f);
  };
  for (const item of Array.from(data.items ?? [])) {
    if (item.kind === "file") {
      push(item.getAsFile());
    }
  }
  for (const file of Array.from(data.files ?? [])) {
    push(file);
  }
  return files;
}

function inferImageExt(file: File): string {
  const fromName = file.name.split(".").pop()?.toLowerCase();
  if (fromName && /^(png|jpe?g|webp|gif|svg|avif|heic|heif|bmp|tiff?|ico)$/.test(fromName)) {
    return fromName === "jpeg" ? "jpg" : fromName;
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
    case "image/bmp":
      return "bmp";
    case "image/x-icon":
    case "image/vnd.microsoft.icon":
      return "ico";
    case "image/tiff":
      return "tiff";
    default:
      return "png";
  }
}

function inferAnyFileExt(file: File): string {
  const ext = inferAttachmentExt(file.name, "");
  if (ext) return ext;
  const sub = file.type.split("/")[1]?.split("+")[0]?.toLowerCase();
  if (sub && /^[a-z0-9]{1,8}$/.test(sub)) return sub;
  return "bin";
}

export function EditorCanvas({
  documentId,
  markdown,
  hideLeadingHeading = false,
  readOnly = false,
  compact = false,
  placeholder = "Start writing...",
  locale = "en",
  saveDebounceMs = 450,
  onChange,
  onSave,
  onUploadImage,
  onUploadAsset,
  onReadClipboardImage,
  onReadClipboardFiles,
  onOpenAttachment,
  onQueryView,
  resolveAssetUrl = defaultResolveAssetUrl,
  onTypingActivity,
  onBlur,
  onCompositionChange,
  onOpenLink,
  onOpenInternalLink,
  onSubmitShortcut,
  onEscape,
  autoFocus = false,
  hideBubbleMenu = false,
  openLinksOnTap = false,
  mentionPages = [],
  availableTags = [],
  dateFormat = DEFAULT_DATE_FORMAT,
  onCreateSubpage,
  onEditorReady,
  onHandleReady,
}: EditorCanvasProps) {
  const resolvedDateFormat = dateFormat || DEFAULT_DATE_FORMAT;
  const [lightbox, setLightbox] = useState<{ src: string; alt: string } | null>(
    null
  );
  const [uploadingCount, setUploadingCount] = useState(0);
  const uploadingCountRef = useRef(0);
  uploadingCountRef.current = uploadingCount;
  const [linkHover, setLinkHover] = useState<LinkHover | null>(null);
  const [linkModifierHeld, setLinkModifierHeld] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Tracks last document & markdown synchronized with disk/parent to distinguish
  // self-updates from external CLI / Agent updates and bind callbacks to the active doc.
  const lastSyncedDocIdRef = useRef(documentId);
  const lastSyncedMarkdownRef = useRef(markdown);
  const lastSyncedHideLeadingHeadingRef = useRef(hideLeadingHeading);
  const suppressNextUpdateRef = useRef(false);

  // Refs to keep ProseMirror handlers fresh without recreating the editor.
  // Document-scoped callbacks (`onChange`, `onSave`, `onBlur`) stay bound to
  // `lastSyncedDocIdRef` until the document-switch effect flushes the previous
  // document, preventing a pending save from overwriting the newly opened page.
  const onChangeRef = useRef(onChange);
  const onSaveRef = useRef(onSave);
  const onBlurRef = useRef(onBlur);
  const onCompositionChangeRef = useRef(onCompositionChange);
  if (lastSyncedDocIdRef.current === documentId) {
    onChangeRef.current = onChange;
    onSaveRef.current = onSave;
    onBlurRef.current = onBlur;
    onCompositionChangeRef.current = onCompositionChange;
  }
  const onUploadImageRef = useRef(onUploadImage);
  onUploadImageRef.current = onUploadImage;
  const onUploadAssetRef = useRef(onUploadAsset ?? onUploadImage);
  onUploadAssetRef.current = onUploadAsset ?? onUploadImage;
  const onReadClipboardImageRef = useRef(onReadClipboardImage);
  onReadClipboardImageRef.current = onReadClipboardImage;
  const onReadClipboardFilesRef = useRef(onReadClipboardFiles);
  onReadClipboardFilesRef.current = onReadClipboardFiles;
  const onOpenAttachmentRef = useRef(onOpenAttachment);
  onOpenAttachmentRef.current = onOpenAttachment;
  const resolveAssetUrlRef = useRef(resolveAssetUrl);
  resolveAssetUrlRef.current = resolveAssetUrl;
  const onTypingActivityRef = useRef(onTypingActivity);
  onTypingActivityRef.current = onTypingActivity;
  const onOpenLinkRef = useRef(onOpenLink);
  onOpenLinkRef.current = onOpenLink;
  const onOpenInternalLinkRef = useRef(onOpenInternalLink);
  onOpenInternalLinkRef.current = onOpenInternalLink;
  const onSubmitShortcutRef = useRef(onSubmitShortcut);
  onSubmitShortcutRef.current = onSubmitShortcut;
  const onEscapeRef = useRef(onEscape);
  onEscapeRef.current = onEscape;
  const readOnlyRef = useRef(readOnly);
  readOnlyRef.current = readOnly;
  const openLinksOnTapRef = useRef(openLinksOnTap);
  openLinksOnTapRef.current = openLinksOnTap;
  const hideLeadingHeadingRef = useRef(hideLeadingHeading);
  hideLeadingHeadingRef.current = hideLeadingHeading;

  const initialSplit = useMemo(
    () =>
      hideLeadingHeading
        ? splitLeadingHeading(markdown)
        : { heading: null, body: markdown },
    // Initial document only; subsequent updates are synchronized explicitly below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );
  // Preserves a stripped leading `# Title` line in memory so saves never delete it from disk.
  const hiddenLeadingHeadingRef = useRef<string | null>(initialSplit.heading);

  const editorRef = useRef<ReturnType<typeof useEditor>>(null);

  const serializeFullMarkdown = useCallback(
    (ed: NonNullable<ReturnType<typeof useEditor>>): string => {
      const visibleMd = tiptapToMarkdown(ed.getJSON());
      return joinLeadingHeading(hiddenLeadingHeadingRef.current, visibleMd);
    },
    []
  );

  const replaceContentWithoutHistory = useCallback(
    (
      ed: NonNullable<ReturnType<typeof useEditor>>,
      nextDocJson: ReturnType<typeof markdownToTiptap>,
      preserveSelectionFrom?: number
    ) => {
      const nextDoc = ed.schema.nodeFromJSON(nextDocJson);
      const tr = ed.state.tr
        .replaceWith(0, ed.state.doc.content.size, nextDoc.content)
        .setMeta("addToHistory", false)
        .setMeta("preventUpdate", true);
      if (typeof preserveSelectionFrom === "number") {
        try {
          const clamped = Math.max(0, Math.min(preserveSelectionFrom, tr.doc.content.size));
          tr.setSelection(TextSelection.near(tr.doc.resolve(clamped)));
        } catch {
          // Ignore selection restoration if document shrank drastically.
        }
      }
      suppressNextUpdateRef.current = true;
      ed.view.dispatch(tr);
      suppressNextUpdateRef.current = false;
    },
    []
  );

  const resetEditorDocument = useCallback(
    (
      ed: NonNullable<ReturnType<typeof useEditor>>,
      nextDocJson: ReturnType<typeof markdownToTiptap>
    ) => {
      const nextDoc = ed.schema.nodeFromJSON(nextDocJson);
      const nextState = EditorState.create({
        doc: nextDoc,
        plugins: ed.state.plugins,
      });
      suppressNextUpdateRef.current = true;
      ed.view.updateState(nextState);
      suppressNextUpdateRef.current = false;
      // Notify listeners (e.g. iOS toolbar undo/redo buttons) that state/selection reset.
      ed.emit("selectionUpdate", { editor: ed, transaction: nextState.tr });
    },
    []
  );

  const applyExternalMarkdown = useCallback(
    (externalMd: string) => {
      const ed = editorRef.current;
      if (!ed || ed.isDestroyed) return;

      const currentLocalMd = serializeFullMarkdown(ed);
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

      const split = hideLeadingHeadingRef.current
        ? splitLeadingHeading(nextMd)
        : { heading: null, body: nextMd };
      const currentVisibleMd = tiptapToMarkdown(ed.getJSON());
      hiddenLeadingHeadingRef.current = split.heading;
      lastSyncedMarkdownRef.current = externalMd;

      // If only the hidden leading heading changed on disk, keep editor DOM & selection intact.
      if (split.body.trim() === currentVisibleMd.trim()) {
        return;
      }

      const prevSelection = ed.state.selection;
      const nextDoc = markdownToTiptap(split.body, resolveAssetUrlRef.current);
      replaceContentWithoutHistory(ed, nextDoc, prevSelection.from);
    },
    [replaceContentWithoutHistory, serializeFullMarkdown]
  );

  const imeController = useMemo(
    () =>
      new ImeSyncController(
        {
          onFlushSave: (nextMd) => {
            lastSyncedMarkdownRef.current = nextMd;
            return onSaveRef.current?.(nextMd);
          },
          onApplyExternal: (extMd) => {
            applyExternalMarkdown(extMd);
          },
        },
        saveDebounceMs
      ),
    [applyExternalMarkdown, saveDebounceMs]
  );

  const insertCanonicalImage = useCallback((canonicalSrc: string, alt = "") => {
    const ed = editorRef.current;
    if (!ed || ed.isDestroyed) return;
    const displaySrc = resolveAssetUrlRef.current(canonicalSrc);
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
  }, []);

  const insertAttachmentNode = useCallback(
    (canonicalSrc: string, name: string, byteSize = 0, ext = "") => {
      const ed = editorRef.current;
      if (!ed || ed.isDestroyed) return;
      const cleanExt = ext || inferAttachmentExt(name, canonicalSrc);
      ed.chain()
        .focus()
        .insertContent({
          type: "attachment",
          attrs: {
            src: canonicalSrc,
            name: name || canonicalSrc.split("/").pop() || "attachment",
            size: formatByteSize(byteSize),
            ext: cleanExt,
          },
        })
        .run();
    },
    []
  );

  const insertPastedFileAssets = useCallback(
    (items: PastedFileAsset[]) => {
      for (const item of items) {
        if (item.isImage) {
          const rawAlt = item.name.replace(/\.[^.]+$/, "");
          const alt = /^image$/i.test(rawAlt) ? "" : rawAlt;
          insertCanonicalImage(item.relPath, alt);
        } else {
          insertAttachmentNode(item.relPath, item.name, item.byteSize, item.ext);
        }
      }
    },
    [insertAttachmentNode, insertCanonicalImage]
  );

  // Zero-base64 binary image & file attachment ingestion pipeline (DESIGN.md §8.1)
  const ingestFiles = useCallback(
    async (files: File[]) => {
      const ed = editorRef.current;
      if (!ed || ed.isDestroyed || files.length === 0) return;

      const eligible = files.filter((f) =>
        isImageFile(f) ? Boolean(onUploadImageRef.current) : Boolean(onUploadAssetRef.current)
      );
      if (eligible.length === 0) return;

      const originDocId = lastSyncedDocIdRef.current;
      setUploadingCount((c) => c + eligible.length);
      try {
        for (const file of eligible) {
          const buffer = await file.arrayBuffer();
          if (lastSyncedDocIdRef.current !== originDocId) return;
          const bytes = new Uint8Array(buffer);
          if (bytes.byteLength === 0) continue;
          if (isImageFile(file)) {
            const handler = onUploadImageRef.current;
            if (!handler) continue;
            const ext = inferImageExt(file);
            const canonicalSrc = await handler(bytes, ext, file.type || "image/png");
            if (lastSyncedDocIdRef.current !== originDocId) return;
            const rawAlt = file.name.replace(/\.[^.]+$/, "");
            const alt = /^image$/i.test(rawAlt) ? "" : rawAlt;
            insertCanonicalImage(canonicalSrc, alt);
          } else {
            const handler = onUploadAssetRef.current;
            if (!handler) continue;
            const ext = inferAnyFileExt(file);
            const canonicalSrc = await handler(
              bytes,
              ext,
              file.type || "application/octet-stream"
            );
            if (lastSyncedDocIdRef.current !== originDocId) return;
            insertAttachmentNode(canonicalSrc, file.name || `attachment.${ext}`, bytes.byteLength, ext);
          }
        }
      } catch (err) {
        console.error("Failed to ingest file:", err);
      } finally {
        setUploadingCount((c) => Math.max(0, c - eligible.length));
      }
    },
    [insertAttachmentNode, insertCanonicalImage]
  );

  const ingestNativeClipboard = useCallback(
    async (fallbackPlainText?: string) => {
      const fileReader = onReadClipboardFilesRef.current;
      const imageReader = onReadClipboardImageRef.current;
      const ed = editorRef.current;
      if ((!fileReader && !imageReader) || !ed || ed.isDestroyed) return;

      const originDocId = lastSyncedDocIdRef.current;
      setUploadingCount((c) => c + 1);
      try {
        // Prefer Finder / OS file URLs first so copying a PDF/PNG/ICO file pastes
        // the real file instead of macOS's TIFF file-icon preview.
        if (fileReader) {
          const files = await fileReader();
          if (lastSyncedDocIdRef.current !== originDocId) return;
          if (files.length > 0) {
            insertPastedFileAssets(files);
            return;
          }
        }
        if (imageReader) {
          const canonicalSrc = await imageReader();
          if (lastSyncedDocIdRef.current !== originDocId) return;
          if (canonicalSrc) {
            insertCanonicalImage(canonicalSrc, "");
            return;
          }
        }
        if (fallbackPlainText && !ed.isDestroyed && lastSyncedDocIdRef.current === originDocId) {
          ed.chain().focus().insertContent(fallbackPlainText).run();
        }
      } catch (err) {
        console.error("Failed to read clipboard asset:", err);
      } finally {
        setUploadingCount((c) => Math.max(0, c - 1));
      }
    },
    [insertCanonicalImage, insertPastedFileAssets]
  );

  const extensions = useMemo(
    () => [
      StarterKit.configure({
        heading: { levels: [1, 2, 3, 4, 5, 6] },
        link: false,
        codeBlock: false,
      }),
      CodeBlockLowlight.configure({
        lowlight,
        defaultLanguage: "plaintext",
      }),
      QuietHighlightExtension,
      MentionDateExtension,
      QuietLinkExtension.configure({
        // Opening is handled below: Cmd/Ctrl+click only, http(s)/mailto or internal .md links.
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
      ToggleBlockExtension,
      ToggleSummaryExtension,
      ToggleContentExtension,
      TaskItem.configure({ nested: true }),
      QuietImageExtension,
      AttachmentExtension.configure({
        onOpenAttachment: (src, reveal) => onOpenAttachmentRef.current?.(src, reveal),
        resolveAssetUrl: (src) => resolveAssetUrl(src),
      }),
      ViewBlockExtension.configure({
        onQueryView,
      }),
      MermaidBlockExtension,
      MathBlockExtension,
      MathInlineExtension,
      HeadingIndicatorExtension,
      BlockMoveExtension,
      ListJoinExtension,
      TrailingBreakCaretExtension,
    ],
    [onQueryView, placeholder]
  );

  const initialContent = useMemo(
    () => markdownToTiptap(initialSplit.body, resolveAssetUrl),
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
          onCompositionChangeRef.current?.(true);
          return false;
        },
        compositionend: (view) => {
          const originDocId = lastSyncedDocIdRef.current;
          // Defer one microtask so ProseMirror commits final IME text into state first.
          queueMicrotask(() => {
            const ed = editorRef.current;
            if (!ed || ed.isDestroyed || lastSyncedDocIdRef.current !== originDocId) return;
            const latestMd = serializeFullMarkdown(ed);
            onChangeRef.current?.(latestMd);
            imeController.onCompositionEnd(latestMd);
            onCompositionChangeRef.current?.(false);
            void view;
          });
          return false;
        },
        mousemove: (view, evt) => {
          // WebKit synthesizes a mouse move before a tap. The desktop shortcut
          // hint would otherwise remain visible after a failed navigation.
          if (openLinksOnTapRef.current) return false;
          setLinkModifierHeld(hasLinkModifier(evt));
          const link = linkAt(view.dom, evt.target);
          const href = link?.getAttribute("href") ?? null;
          setLinkHover((prev) => {
            if (!href) return null;
            if (prev?.href === href) return prev;
            const left = rootRef.current?.getBoundingClientRect().left ?? 0;
            const url = toOpenableUrl(href);
            const internal = !url && isInternalMarkdownHref(href);
            return { href, url, internal, left };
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
          if ((evt.metaKey || evt.ctrlKey) && evt.key === "Enter" && onSubmitShortcutRef.current) {
            evt.preventDefault();
            const ed = editorRef.current;
            const latestMd = ed && !ed.isDestroyed ? serializeFullMarkdown(ed) : "";
            onSubmitShortcutRef.current(latestMd);
            return true;
          }
          if (evt.key === "Escape" && onEscapeRef.current) {
            evt.preventDefault();
            onEscapeRef.current();
            return true;
          }
          return false;
        },
        mousedown: (view, evt) => {
          // Keep the caret where it is on Cmd/Ctrl+click, read-only/mobile link taps,
          // image lightbox taps, and task-list checkbox toggles so iOS never raises
          // the software keyboard or drops a stray cursor.
          if (evt.button !== 0) return false;
          const target = evt.target as HTMLElement | null;
          if (target instanceof HTMLImageElement && target.classList.contains("quiet-editor-image")) {
            evt.preventDefault();
            return true;
          }
          if (
            target instanceof HTMLInputElement &&
            target.type === "checkbox" &&
            target.closest('ul[data-type="taskList"]')
          ) {
            evt.preventDefault();
            return false;
          }
          const link = linkAt(view.dom, evt.target);
          if (!link) return false;
          const rawHref = link.getAttribute("href");
          const canOpenInternal =
            isInternalMarkdownHref(rawHref) && Boolean(onOpenInternalLinkRef.current);
          const canOpenExternal = Boolean(toOpenableUrl(rawHref) && onOpenLinkRef.current);
          if (
            ((hasLinkModifier(evt) || openLinksOnTapRef.current) &&
              (canOpenExternal || canOpenInternal)) ||
            (readOnlyRef.current && canOpenInternal)
          ) {
            evt.preventDefault();
            return true;
          }
          return false;
        },
        click: (view, evt) => {
          const link = linkAt(view.dom, evt.target);
          if (link) {
            // Never let the webview navigate itself (read-only views have live anchors).
            evt.preventDefault();
            if (evt.button === 0) {
              // `getAttribute`, not `link.href`: relative hrefs must not resolve
              // against the app origin and become "http" URLs.
              const rawHref = link.getAttribute("href");
              const url = toOpenableUrl(rawHref);
              if (url && (hasLinkModifier(evt) || openLinksOnTapRef.current)) {
                if (openLinksOnTapRef.current) {
                  (view.dom as HTMLElement).blur();
                }
                onOpenLinkRef.current?.(url);
                return true;
              }
              if (
                rawHref &&
                !url &&
                isInternalMarkdownHref(rawHref) &&
                onOpenInternalLinkRef.current &&
                (hasLinkModifier(evt) || readOnlyRef.current || openLinksOnTapRef.current)
              ) {
                if (openLinksOnTapRef.current) {
                  (view.dom as HTMLElement).blur();
                }
                onOpenInternalLinkRef.current(rawHref, evt.altKey);
                return true;
              }
            }
            return false;
          }
          const target = evt.target as HTMLElement | null;
          if (target instanceof HTMLImageElement && target.classList.contains("quiet-editor-image")) {
            evt.preventDefault();
            // Editable: the first click selects the image (layout toolbar), a
            // second click on the selected image opens the viewer.
            if (!readOnlyRef.current) {
              const imagePos = imagePosAtDom(view, target);
              const sel = view.state.selection;
              const alreadySelected = sel instanceof NodeSelection && sel.from === imagePos;
              if (imagePos !== null && !alreadySelected) {
                view.dispatch(
                  view.state.tr
                    .setSelection(NodeSelection.create(view.state.doc, imagePos))
                    .setMeta(IMAGE_SELECT_META, true)
                );
                // On touch devices focusing would raise the software keyboard.
                if (!openLinksOnTapRef.current) view.focus();
                return true;
              }
            }
            (view.dom as HTMLElement).blur();
            setLightbox({
              src: target.currentSrc || target.src,
              alt: target.alt || "",
            });
            return true;
          }
          return false;
        },
      },
      handlePaste: (view, evt) => {
        if (readOnlyRef.current) return false;
        const plainText = evt.clipboardData?.getData("text/plain") ?? "";
        const note = parseNoteLink(plainText);
        if (note && insertNoteLink(view, note)) return true;
        const canUpload = Boolean(onUploadImageRef.current || onUploadAssetRef.current);
        const canReadNativeImage = Boolean(onReadClipboardImageRef.current);
        const canReadNativeFiles = Boolean(onReadClipboardFilesRef.current);
        if (!canUpload && !canReadNativeImage && !canReadNativeFiles) return false;

        const pastedFiles = extractPastedFiles(evt.clipboardData);
        const htmlText = evt.clipboardData?.getData("text/html") ?? "";

        if (pastedFiles.length > 0) {
          // macOS WKWebView exposes both screenshots AND Finder-copied files as TIFF previews.
          // Check native Finder file URLs first, then fall back to native screenshot PNG.
          if ((canReadNativeFiles || canReadNativeImage) && pastedFiles.every(isTiffFile)) {
            evt.preventDefault();
            void ingestNativeClipboard();
            return true;
          }
          if (canUpload) {
            evt.preventDefault();
            void ingestFiles(pastedFiles);
            return true;
          }
        }

        // macOS WKWebView often exposes Finder Cmd+C files with `Files` in clipboardData.types
        // alongside the filename in `text/plain`, or omits bytes entirely for screenshots.
        const types = Array.from(evt.clipboardData?.types ?? []);
        const hasFilesType = types.includes("Files");
        if (canReadNativeFiles && hasFilesType) {
          evt.preventDefault();
          void ingestNativeClipboard(plainText || undefined);
          return true;
        }

        if (canReadNativeImage || canReadNativeFiles) {
          const hasOnlyImageHtml = Boolean(htmlText) && /<img\b/i.test(htmlText);
          if (!plainText && (!htmlText || hasOnlyImageHtml)) {
            evt.preventDefault();
            void ingestNativeClipboard();
            return true;
          }
        }

        return false;
      },
      handleDrop: (_view, evt) => {
        if (readOnlyRef.current) return false;
        const canUpload = Boolean(onUploadImageRef.current || onUploadAssetRef.current);
        if (!canUpload) return false;
        const files = Array.from(evt.dataTransfer?.files ?? []);
        if (files.length === 0) return false;

        evt.preventDefault();
        void ingestFiles(files);
        return true;
      },
    },
    onUpdate: ({ editor: ed }) => {
      if (suppressNextUpdateRef.current || readOnlyRef.current) return;
      onTypingActivityRef.current?.();
      const serialized = serializeFullMarkdown(ed);
      onChangeRef.current?.(serialized);
      if (!imeController.hasPendingSave && serialized === lastSyncedMarkdownRef.current) {
        return;
      }
      imeController.onLocalEdit(serialized);
    },
    onBlur: () => {
      if (!readOnlyRef.current) {
        imeController.flushSaveNow();
        onBlurRef.current?.();
      }
    },
  });

  editorRef.current = editor;

  useEffect(() => {
    onEditorReady?.(editor ?? null);
    return () => {
      onEditorReady?.(null);
    };
  }, [editor, onEditorReady]);

  useEffect(() => {
    if (!onHandleReady) return;
    const handle: EditorCanvasHandle = {
      isComposing: () => imeController.isComposing,
      hasPendingUploads: () => uploadingCountRef.current > 0,
      flushSave: async () => {
        if (readOnlyRef.current) return;
        const ok = await imeController.flushSaveAsync();
        if (!ok) {
          throw new Error("Editor is in active IME composition");
        }
      },
      getMarkdown: () => {
        const ed = editorRef.current;
        if (!ed || ed.isDestroyed) return lastSyncedMarkdownRef.current;
        return serializeFullMarkdown(ed);
      },
      getSelection: () => {
        const ed = editorRef.current;
        if (!ed || ed.isDestroyed) return null;
        return { from: ed.state.selection.from, to: ed.state.selection.to };
      },
      restoreSelection: (range) => {
        const ed = editorRef.current;
        if (!ed || ed.isDestroyed) return;
        try {
          const max = ed.state.doc.content.size;
          const from = Math.max(0, Math.min(range.from, max));
          const to = Math.max(from, Math.min(range.to, max));
          ed.commands.setTextSelection({ from, to });
        } catch {
          // Ignore if document content changed externally.
        }
      },
    };
    onHandleReady(handle);
    return () => {
      onHandleReady(null);
    };
  }, [imeController, onHandleReady, serializeFullMarkdown]);

  // Toggle editable state if readOnly prop changes.
  useEffect(() => {
    if (editor && !editor.isDestroyed) {
      // Updating editability must not mark an untouched document dirty or save a
      // normalized copy of its Markdown just because someone followed a link.
      editor.setEditable(!readOnly, false);
    }
  }, [editor, readOnly]);

  // Synchronize document switches, hideLeadingHeading toggles, AND external CLI/Agent updates.
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;

    if (lastSyncedDocIdRef.current !== documentId) {
      imeController.flushSaveNow();
      imeController.reset();
      lastSyncedDocIdRef.current = documentId;
      onChangeRef.current = onChange;
      onSaveRef.current = onSave;
      onBlurRef.current = onBlur;
      onCompositionChangeRef.current = onCompositionChange;
      onCompositionChangeRef.current?.(false);
      lastSyncedMarkdownRef.current = markdown;
      lastSyncedHideLeadingHeadingRef.current = hideLeadingHeading;

      const split = hideLeadingHeading
        ? splitLeadingHeading(markdown)
        : { heading: null, body: markdown };
      hiddenLeadingHeadingRef.current = split.heading;

      setLightbox(null);
      setLinkHover(null);
      resetEditorDocument(
        editor,
        markdownToTiptap(split.body, resolveAssetUrlRef.current)
      );
      return;
    }

    if (lastSyncedHideLeadingHeadingRef.current !== hideLeadingHeading) {
      lastSyncedHideLeadingHeadingRef.current = hideLeadingHeading;
      // Derive from the editor's current full markdown so unsaved edits are preserved.
      const currentFullMd = serializeFullMarkdown(editor);
      const split = hideLeadingHeading
        ? splitLeadingHeading(currentFullMd)
        : { heading: null, body: currentFullMd };
      hiddenLeadingHeadingRef.current = split.heading;

      replaceContentWithoutHistory(
        editor,
        markdownToTiptap(split.body, resolveAssetUrlRef.current)
      );

      if (markdown !== lastSyncedMarkdownRef.current) {
        imeController.onExternalUpdate(markdown);
      }
      return;
    }

    if (markdown !== lastSyncedMarkdownRef.current) {
      imeController.onExternalUpdate(markdown);
    }
  }, [
    documentId,
    editor,
    hideLeadingHeading,
    imeController,
    markdown,
    replaceContentWithoutHistory,
    resetEditorDocument,
    serializeFullMarkdown,
  ]);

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

  const canActivateHover = Boolean(
    (linkHover?.url && onOpenLink) || (linkHover?.internal && onOpenInternalLink)
  );
  const linkArmed = Boolean(
    canActivateHover && (linkModifierHeld || (readOnly && linkHover?.internal))
  );

  // Flush any pending save cleanly on unmount.
  useEffect(() => {
    return () => {
      imeController.flushSaveNow();
    };
  }, [imeController]);

  return (
    <EditorDateFormatContext.Provider value={resolvedDateFormat}>
      <div
        ref={rootRef}
        className={`quiet-editor-root ${readOnly ? "quiet-editor-root--readonly" : ""} ${
          compact ? "quiet-editor-root--compact" : ""
        } ${linkArmed ? "quiet-editor-root--link-armed" : ""}`}
      >
      {uploadingCount > 0 && (
        <div className="quiet-upload-pill tabular-nums">
          Saving {uploadingCount} {uploadingCount === 1 ? "file" : "files"} to assets/…
        </div>
      )}

      {!readOnly && !hideBubbleMenu && <SelectionBubbleMenu editor={editor} locale={locale} />}
      {!readOnly && (
        <ImageLayoutMenu
          editor={editor}
          locale={locale}
          onOpenLightbox={(src, alt) => {
            (editor?.view.dom as HTMLElement | undefined)?.blur();
            setLightbox({ src, alt });
          }}
        />
      )}

      {!readOnly && (
        <InlineCommandMenu
          editor={editor}
          isComposing={() => imeController.isComposing}
          mentionPages={mentionPages}
          availableTags={availableTags}
          onCreateSubpage={onCreateSubpage}
          onPickImage={onUploadImage ? () => imageInputRef.current?.click() : undefined}
          onPickFile={
            onUploadAsset || onUploadImage ? () => fileInputRef.current?.click() : undefined
          }
          locale={locale}
        />
      )}

      {!readOnly && (onUploadImage || onUploadAsset) && (
        <>
          <input
            ref={imageInputRef}
            type="file"
            accept="image/*"
            multiple
            style={{ display: "none" }}
            tabIndex={-1}
            aria-hidden="true"
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = "";
              if (files.length > 0) void ingestFiles(files);
            }}
          />
          <input
            ref={fileInputRef}
            type="file"
            multiple
            style={{ display: "none" }}
            tabIndex={-1}
            aria-hidden="true"
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = "";
              if (files.length > 0) void ingestFiles(files);
            }}
          />
        </>
      )}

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
            {canActivateHover && !linkArmed && (
              <span className="quiet-link-status-hint">{linkOpenHint()}</span>
            )}
          </div>,
          document.body
        )}

      <ImageLightbox
        src={lightbox?.src ?? null}
        alt={lightbox?.alt ?? ""}
        onClose={() => setLightbox(null)}
        locale={locale}
      />
      </div>
    </EditorDateFormatContext.Provider>
  );
}
