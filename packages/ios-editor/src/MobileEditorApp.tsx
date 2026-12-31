import { useCallback, useEffect, useRef, useState } from "react";
import type { Editor } from "@tiptap/core";
import {
  EditorCanvas,
  insertNoteLink,
  parseNoteLink,
  tiptapToMarkdown,
  type EditorCanvasHandle,
  type ViewQuerySpec,
} from "@quiet/editor-canvas";

interface SubpageSummary {
  id: string;
  title: string;
  excerpt: string;
  charCount: number;
  childCount: number;
}

interface BacklinkSummary {
  sourceId: string;
  sourceTitle: string;
  kind: "page" | "stream";
  createdLabel: string;
  contextLine: string;
}

interface LoadedDocumentPayload {
  id: string;
  kind: "stream" | "page";
  title: string;
  markdown: string;
  tags: string[];
  createdLabel: string;
  charCount: number;
  readOnly?: boolean;
  scrollTop?: number;
  subpages?: SubpageSummary[];
  backlinks?: BacklinkSummary[];
}

interface AppearancePayload {
  theme: "system" | "light" | "dark";
  contentFont: string;
  contentSize: number;
  contentLeading: number;
  hideMarkdownTitle?: boolean;
}

interface SelectionStatePayload {
  headingLevel: number;
  isBold: boolean;
  isItalic: boolean;
  isHighlight: boolean;
  isBulletList: boolean;
  isTaskList: boolean;
  isBlockquote: boolean;
  isCode: boolean;
  canUndo: boolean;
  canRedo: boolean;
  isFocused: boolean;
}

declare global {
  interface Window {
    webkit?: {
      messageHandlers?: {
        quietBridge?: {
          postMessage: (msg: unknown) => void;
        };
      };
    };
    __quietIOS?: {
      loadDocument: (payload: LoadedDocumentPayload) => void;
      applyAppearance: (payload: AppearancePayload) => void;
      execCommand: (cmd: string, arg?: unknown) => void;
      resolveViewQuery: (requestId: string, rows: Record<string, unknown>[]) => void;
      clearDocument: () => void;
      prepareNavigation: (id: string) => Promise<boolean>;
    };
  }
}

const BADGE_COLORS = ["gray", "blue", "green", "amber", "purple", "rose"] as const;

function badgeColorForTag(tag: string): string {
  let hash = 0;
  for (let i = 0; i < tag.length; i += 1) {
    hash = (hash * 31 + tag.charCodeAt(i)) >>> 0;
  }
  return BADGE_COLORS[hash % BADGE_COLORS.length];
}

/**
 * Content-font presets, mirroring `QuietContentFont` in the SwiftUI shell. Space
 * Grotesk is bundled through `@quiet/design-tokens/tokens.css` (which also applies
 * the `size-adjust` compensation), so the editor and the native chrome agree.
 */
const CONTENT_FONT_STACKS: Record<string, string> = {
  default: '"Avenir Next", -apple-system, "PingFang SC", "Hiragino Sans GB", sans-serif',
  system: '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", sans-serif',
  space: '"Space Grotesk", "PingFang SC", "Hiragino Sans GB", -apple-system, sans-serif',
  serif: '"New York", "Iowan Old Style", Georgia, "Songti SC", "STSong", serif',
};

function postToSwift(type: string, payload?: Record<string, unknown>) {
  window.webkit?.messageHandlers?.quietBridge?.postMessage({
    type,
    ...(payload ?? {}),
  });
}

function resolveAssetUrl(canonicalSrc: string): string {
  const trimmed = canonicalSrc.trim();
  if (/^(https?:|data:|quiet-asset:|blob:)/i.test(trimmed)) {
    return trimmed;
  }
  const clean = trimmed.replace(/^(?:\.\/|\/)+/, "").replace(/^assets\//, "");
  return `quiet-asset://localhost/${clean}`;
}

export function MobileEditorApp() {
  const [doc, setDoc] = useState<LoadedDocumentPayload | null>(null);
  const [titleValue, setTitleValue] = useState("");
  const [addingTitle, setAddingTitle] = useState(false);
  const [liveCharCount, setLiveCharCount] = useState(0);
  const [hideMarkdownTitle, setHideMarkdownTitle] = useState(true);

  const editorRef = useRef<Editor | null>(null);
  const editorHandleRef = useRef<EditorCanvasHandle | null>(null);
  const titleAreaRef = useRef<HTMLTextAreaElement | null>(null);
  const docRef = useRef<LoadedDocumentPayload | null>(null);
  const titleRef = useRef("");
  const isDirtyRef = useRef(false);
  const pickerRange = useRef<{ from: number; to: number } | null>(null);
  const titleSaveTimerRef = useRef<number | null>(null);
  const pendingViewQueriesRef = useRef<
    Map<string, (rows: Record<string, unknown>[]) => void>
  >(new Map());

  docRef.current = doc;
  titleRef.current = titleValue;

  const autoResizeTitle = useCallback(() => {
    const el = titleAreaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, []);

  useEffect(() => {
    autoResizeTitle();
  }, [titleValue, addingTitle, doc?.id, autoResizeTitle]);

  useEffect(() => {
    if (!doc) return;
    const frame = requestAnimationFrame(() => {
      window.scrollTo({ top: doc.scrollTop ?? 0, behavior: "instant" as ScrollBehavior });
    });
    return () => cancelAnimationFrame(frame);
  }, [doc]);

  const emitSelectionState = useCallback((ed: Editor | null) => {
    if (!ed || ed.isDestroyed) return;
    let headingLevel = 0;
    for (const lvl of [1, 2, 3]) {
      if (ed.isActive("heading", { level: lvl })) {
        headingLevel = lvl;
        break;
      }
    }
    const state: SelectionStatePayload = {
      headingLevel,
      isBold: ed.isActive("bold"),
      isItalic: ed.isActive("italic"),
      isHighlight: ed.isActive("highlight"),
      isBulletList: ed.isActive("bulletList"),
      isTaskList: ed.isActive("taskList"),
      isBlockquote: ed.isActive("blockquote"),
      isCode: ed.isActive("code") || ed.isActive("codeBlock"),
      canUndo: ed.can().undo(),
      canRedo: ed.can().redo(),
      isFocused: ed.isFocused,
    };
    postToSwift("selectionState", state as unknown as Record<string, unknown>);
  }, []);

  const handleEditorReady = useCallback(
    (ed: Editor | null) => {
      editorRef.current = ed;
      if (!ed) return;
      const sync = () => emitSelectionState(ed);
      ed.on("selectionUpdate", sync);
      ed.on("transaction", sync);
      ed.on("focus", sync);
      ed.on("blur", sync);
      sync();
    },
    [emitSelectionState]
  );

  const handleSaveBody = useCallback((markdown: string, sourceId?: string) => {
    const active = docRef.current;
    // A swipe can unmount the outgoing canvas after the next payload has arrived.
    // Its final debounce belongs to the original document, never the new title.
    if (sourceId && active?.id !== sourceId) {
      postToSwift("save", { documentId: sourceId, markdown });
      return;
    }
    if (!active) return;
    if (titleSaveTimerRef.current !== null) {
      window.clearTimeout(titleSaveTimerRef.current);
      titleSaveTimerRef.current = null;
    }
    isDirtyRef.current = false;
    postToSwift("save", {
      documentId: active.id,
      markdown,
      title: active.kind === "page" ? titleRef.current : titleRef.current || null,
    });
  }, []);

  const handleChangeBody = useCallback((markdown: string) => {
    const active = docRef.current;
    if (!active) return;
    isDirtyRef.current = true;
    const count = Array.from((editorRef.current?.getText() ?? markdown).replace(/\s+/g, "")).length;
    setLiveCharCount(count);
    postToSwift("change", {
      documentId: active.id,
      charCount: count,
    });
  }, []);

  const handleTitleChange = useCallback((next: string) => {
    const singleLine = next.replace(/\r?\n/g, " ");
    setTitleValue(singleLine);
    isDirtyRef.current = true;
    if (titleSaveTimerRef.current !== null) {
      window.clearTimeout(titleSaveTimerRef.current);
    }
    titleSaveTimerRef.current = window.setTimeout(() => {
      titleSaveTimerRef.current = null;
      const active = docRef.current;
      const ed = editorRef.current;
      if (!active || !ed || ed.isDestroyed) return;
      isDirtyRef.current = false;
      const md = editorHandleRef.current?.getMarkdown() ?? tiptapToMarkdown(ed.getJSON());
      postToSwift("save", {
        documentId: active.id,
        markdown: md,
        title: singleLine,
      });
    }, 350);
  }, []);

  const handleQueryView = useCallback((spec: ViewQuerySpec) => {
    const requestId = `vq_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    return new Promise<Record<string, unknown>[]>((resolve) => {
      pendingViewQueriesRef.current.set(requestId, resolve);
      postToSwift("queryView", {
        requestId,
        spec: spec as unknown as Record<string, unknown>,
      });
      // Fallback guard so a dropped bridge response never hangs the block.
      window.setTimeout(() => {
        const pending = pendingViewQueriesRef.current.get(requestId);
        if (pending) {
          pendingViewQueriesRef.current.delete(requestId);
          pending([]);
        }
      }, 4000);
    });
  }, []);

  useEffect(() => {
    window.__quietIOS = {
      loadDocument: (payload) => {
        if (docRef.current?.id !== payload.id && isDirtyRef.current) {
          window.__quietIOS?.execCommand("flushSave");
        }
        if (titleSaveTimerRef.current !== null) {
          window.clearTimeout(titleSaveTimerRef.current);
          titleSaveTimerRef.current = null;
        }
        isDirtyRef.current = false;
        setDoc(payload);
        setTitleValue(payload.title ?? "");
        setAddingTitle(false);
        setLiveCharCount(payload.charCount ?? 0);
        pickerRange.current = null;
      },
      prepareNavigation: async (id) => {
        const handle = editorHandleRef.current;
        if (docRef.current?.id !== id || !handle || handle.isComposing()) return false;
        await handle.flushSave();
        if (docRef.current?.id !== id) return false;
        if (isDirtyRef.current) handleSaveBody(handle.getMarkdown());
        return true;
      },
      clearDocument: () => {
        if (titleSaveTimerRef.current !== null) {
          window.clearTimeout(titleSaveTimerRef.current);
          titleSaveTimerRef.current = null;
        }
        isDirtyRef.current = false;
        setDoc(null);
        setTitleValue("");
        setAddingTitle(false);
      },
      applyAppearance: ({
        theme,
        contentFont,
        contentSize,
        contentLeading,
        hideMarkdownTitle: nextHideTitle,
      }) => {
        const root = document.documentElement;
        root.setAttribute("data-theme", theme || "system");
        root.style.setProperty(
          "--font-content",
          CONTENT_FONT_STACKS[contentFont] ?? CONTENT_FONT_STACKS.default
        );
        root.style.setProperty("--content-size", `${Math.min(22, Math.max(13, contentSize))}px`);
        root.style.setProperty(
          "--content-leading",
          String(Math.min(2.2, Math.max(1.4, contentLeading)))
        );
        if (typeof nextHideTitle === "boolean") {
          setHideMarkdownTitle(nextHideTitle);
        }
      },
      resolveViewQuery: (requestId, rows) => {
        const resolve = pendingViewQueriesRef.current.get(requestId);
        if (resolve) {
          pendingViewQueriesRef.current.delete(requestId);
          resolve(rows);
        }
      },
      execCommand: (cmd, arg) => {
        const ed = editorRef.current;
        if (cmd === "flushSave") {
          const handle = editorHandleRef.current;
          if (handle && !handle.isComposing()) void handle.flushSave();
          if (titleSaveTimerRef.current !== null) {
            window.clearTimeout(titleSaveTimerRef.current);
            titleSaveTimerRef.current = null;
          }
          const active = docRef.current;
          // Only save when the user actually edited the body or title; reading a note
          // and navigating back must never rewrite disk, bump updated_ms, or trigger sync.
          if (isDirtyRef.current && active && ed && !ed.isDestroyed) {
            isDirtyRef.current = false;
            postToSwift("save", {
              documentId: active.id,
              markdown: editorHandleRef.current?.getMarkdown() ?? tiptapToMarkdown(ed.getJSON()),
              title: active.kind === "page" ? titleRef.current : titleRef.current || null,
            });
          }
          return;
        }
        if (cmd === "blur") {
          (document.activeElement as HTMLElement | null)?.blur();
          ed?.commands.blur();
          return;
        }
        if (!ed || ed.isDestroyed) return;
        switch (cmd) {
          case "retrySave":
            isDirtyRef.current = true;
            break;
          case "pickNote":
            if (document.activeElement === titleAreaRef.current || ed.isActive("code") ||
                ed.isActive("codeBlock") || ed.view.composing) return;
            pickerRange.current = editorHandleRef.current?.getSelection() ?? null;
            postToSwift("pickNote", { documentId: docRef.current?.id });
            break;
          case "finishNotePicker": {
            const result = arg as { id: string; markdown?: string };
            if (docRef.current?.id !== result.id || !pickerRange.current) return;
            editorHandleRef.current?.restoreSelection(pickerRange.current);
            pickerRange.current = null;
            const note = result.markdown && parseNoteLink(result.markdown);
            if (note) insertNoteLink(ed.view, note);
            ed.commands.focus();
            break;
          }
          case "focus":
            ed.commands.focus("end");
            break;
          case "heading": {
            const explicit = typeof arg === "number" ? arg : null;
            if (explicit && explicit >= 1 && explicit <= 3) {
              ed.chain()
                .focus()
                .toggleHeading({ level: explicit as 1 | 2 | 3 })
                .run();
            } else if (ed.isActive("heading", { level: 1 })) {
              ed.chain().focus().toggleHeading({ level: 2 }).run();
            } else if (ed.isActive("heading", { level: 2 })) {
              ed.chain().focus().toggleHeading({ level: 3 }).run();
            } else if (ed.isActive("heading", { level: 3 })) {
              ed.chain().focus().setParagraph().run();
            } else {
              ed.chain().focus().toggleHeading({ level: 1 }).run();
            }
            break;
          }
          case "bold":
            ed.chain().focus().toggleBold().run();
            break;
          case "italic":
            ed.chain().focus().toggleItalic().run();
            break;
          case "strike":
            ed.chain().focus().toggleStrike().run();
            break;
          case "highlight":
            ed.chain().focus().toggleHighlight().run();
            break;
          case "code":
            ed.chain().focus().toggleCode().run();
            break;
          case "bulletList":
            ed.chain().focus().toggleBulletList().run();
            break;
          case "orderedList":
            ed.chain().focus().toggleOrderedList().run();
            break;
          case "taskList":
            ed.chain().focus().toggleTaskList().run();
            break;
          case "blockquote":
            ed.chain().focus().toggleBlockquote().run();
            break;
          case "codeBlock":
            ed.chain().focus().toggleCodeBlock().run();
            break;
          case "indent":
            if (ed.can().sinkListItem("taskItem")) {
              ed.chain().focus().sinkListItem("taskItem").run();
            } else if (ed.can().sinkListItem("listItem")) {
              ed.chain().focus().sinkListItem("listItem").run();
            }
            break;
          case "outdent":
            if (ed.can().liftListItem("taskItem")) {
              ed.chain().focus().liftListItem("taskItem").run();
            } else if (ed.can().liftListItem("listItem")) {
              ed.chain().focus().liftListItem("listItem").run();
            }
            break;
          case "undo":
            ed.chain().focus().undo().run();
            break;
          case "redo":
            ed.chain().focus().redo().run();
            break;
          case "insertImage": {
            const img = arg as { canonicalSrc?: string; alt?: string } | undefined;
            if (img?.canonicalSrc) {
              ed.chain()
                .focus()
                .insertContent({
                  type: "image",
                  attrs: {
                    src: resolveAssetUrl(img.canonicalSrc),
                    canonicalSrc: img.canonicalSrc,
                    alt: img.alt ?? "",
                  },
                })
                .run();
            }
            break;
          }
          case "insertAttachment": {
            const att = arg as { canonicalSrc?: string; name?: string; size?: string; ext?: string } | undefined;
            if (att?.canonicalSrc) {
              ed.chain()
                .focus()
                .insertContent({
                  type: "attachment",
                  attrs: {
                    src: att.canonicalSrc,
                    name: att.name ?? "video.mp4",
                    size: att.size ?? "",
                    ext: att.ext ?? "mp4",
                  },
                })
                .run();
            }
            break;
          }
          default:
            break;
        }
        emitSelectionState(ed);
      },
    };

    postToSwift("ready");
    return () => {
      delete window.__quietIOS;
    };
  }, [emitSelectionState, handleSaveBody]);

  if (!doc) {
    return <div className="ios-doc-shell" aria-hidden="true" />;
  }

  const showTitleInput =
    doc.kind === "page" || Boolean(titleValue.trim()) || addingTitle;

  return (
    <main className="ios-doc-shell" data-linked={!!doc.backlinks?.length}>
      {showTitleInput && (
        <textarea
          key={doc.id}
          ref={titleAreaRef}
          className="ios-doc-title"
          rows={1}
          value={titleValue}
          readOnly={doc.readOnly}
          placeholder={doc.kind === "page" ? "Untitled" : "Add a title…"}
          onChange={(e) => handleTitleChange(e.target.value)}
          onBlur={() => {
            if (doc.kind === "stream" && !titleRef.current.trim()) {
              setAddingTitle(false);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              editorRef.current?.commands.focus("start");
            }
          }}
        />
      )}

      <div
        className="ios-meta-strip tabular-nums"
        role="button"
        tabIndex={0}
        onClick={() => postToSwift("tapProperties")}
      >
        <span>{doc.createdLabel}</span>
        <span className="ios-meta-dot">·</span>
        <span>{liveCharCount.toLocaleString("en-US")} chars</span>
        {doc.tags.map((tag) => (
          <span
            key={tag}
            className="quiet-badge"
            data-color={badgeColorForTag(tag)}
          >
            {tag}
          </span>
        ))}
        <span className="ios-meta-more">
          {!showTitleInput && !doc.readOnly && (
            <button
              type="button"
              className="ios-add-title-btn"
              onClick={(e) => {
                e.stopPropagation();
                setAddingTitle(true);
                requestAnimationFrame(() => titleAreaRef.current?.focus());
              }}
            >
              + Title
            </button>
          )}
          <span>Info ›</span>
        </span>
      </div>

      <EditorCanvas
        key={"body-" + doc.id}
        documentId={doc.id}
        markdown={doc.markdown}
        hideLeadingHeading={hideMarkdownTitle && Boolean(titleValue.trim())}
        readOnly={Boolean(doc.readOnly)}
        placeholder="Start writing…"
        saveDebounceMs={380}
        resolveAssetUrl={resolveAssetUrl}
        onSave={(markdown) => handleSaveBody(markdown, doc.id)}
        onChange={handleChangeBody}
        onQueryView={handleQueryView}
        onOpenLink={(url) => postToSwift("openExternalLink", { url })}
        onOpenInternalLink={(href) => postToSwift("openInternalLink", { href })}
        onEditorReady={handleEditorReady}
        onHandleReady={(h) => {
          editorHandleRef.current = h;
        }}
        hideBubbleMenu
        openLinksOnTap
      />

      {doc.kind === "page" && (doc.subpages?.length ?? 0) > 0 && (
        <section className="ios-section" aria-label="Subpages">
          <div className="ios-section-header">
            <span className="ios-section-title tabular-nums">
              Subpages · {doc.subpages!.length}
            </span>
            <button
              type="button"
              className="ios-section-action"
              onClick={() => postToSwift("tapAddSubpage")}
            >
              + New
            </button>
          </div>
          <div className="ios-subpage-list">
            {doc.subpages!.map((child) => (
              <button
                key={child.id}
                type="button"
                className="ios-subpage-row"
                onClick={() => postToSwift("openSubpage", { id: child.id })}
              >
                <div className="ios-subpage-main">
                  <div className="ios-subpage-name">{child.title || "Untitled"}</div>
                  {child.excerpt && (
                    <div className="ios-subpage-excerpt">{child.excerpt}</div>
                  )}
                </div>
                <span className="ios-subpage-meta tabular-nums">
                  {child.childCount > 0 ? `${child.childCount} · ` : ""}
                  {child.charCount.toLocaleString("en-US")} ›
                </span>
              </button>
            ))}
          </div>
        </section>
      )}

      {(doc.backlinks?.length ?? 0) > 0 && (
        <section className="ios-section" aria-label="Backlinks">
          <div className="ios-section-header">
            <span className="ios-section-title tabular-nums">
              Backlinks · {doc.backlinks!.length}
            </span>
          </div>
          {doc.backlinks!.map((bl) => (
            <button
              key={bl.sourceId}
              type="button"
              className="ios-backlink-row"
              onClick={() => postToSwift("openBacklink", { id: bl.sourceId })}
            >
              <div className="ios-backlink-title">
                <svg width="15" height="15" viewBox="0 0 20 20" aria-hidden="true" fill="none"
                  stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                  {bl.kind === "stream" ? (
                    <><circle cx="10" cy="10" r="8" /><path d="M10 5.5V10l3 2" /></>
                  ) : <path d="M4 2h8l4 4v12H4zM11 2v5h5M7 10h6M7 13h4" />}
                </svg>
                <span>{bl.sourceTitle || "Untitled"}</span>
                <time>{bl.createdLabel}</time>
              </div>
              {bl.contextLine && bl.contextLine !== bl.sourceTitle && (
                <div className="ios-backlink-ctx">{bl.contextLine}</div>
              )}
            </button>
          ))}
        </section>
      )}
    </main>
  );
}
