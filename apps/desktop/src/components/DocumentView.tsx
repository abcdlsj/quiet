import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import {
  EditorCanvas,
  splitLeadingHeading,
  type CreatedSubpageResult,
  type EditorCanvasHandle,
  type EditorSelectionRange,
  type MentionPageItem,
} from "@quiet/editor-canvas";
import type { FlushRegistry } from "../state/updateHandoff";
import {
  ChevronDown,
  ChevronRight,
  Link2,
  Maximize2,
  Plus,
  X,
} from "@quiet/editor-canvas/icons";
import { api } from "../api";
import {
  openWorkspaceAttachment,
  readNativeClipboardFiles,
  readNativeClipboardImage,
  uploadWorkspaceAsset,
} from "../utils/clipboardImage";
import { openLink } from "../utils/links";
import {
  exportDocumentAsHtml,
  exportDocumentAsMarkdown,
  printDocument,
} from "../utils/exportDocument";
import type { DocumentDetail, PageTreeNode } from "../types";
import { ICON, ICON_SM, ICON_STROKE } from "../ui/icons";
import { formatCount } from "../utils/format";
import { findAncestorTrail } from "../utils/properties";
import { prefersReducedMotion } from "../state/motion";
import { PageOptionsMenu } from "./PageOptionsMenu";
import { PageProperties } from "./PageProperties";
import {
  pageDisplayFromMeta,
  pageFontStack,
  resolveShowLinkedReferences,
  resolveShowSubpages,
  type PageDisplay,
} from "../settings/pageDisplay";
import { FloatingOutline } from "./FloatingOutline";
import { SubpagesSection } from "./SubpagesSection";
import { useFeedName } from "../settings/feedName";
import { useDateFormat } from "../settings/dateFormat";
import { useMetadataVisibility } from "../settings/metadataVisibility";
import { useHideMarkdownTitle } from "../settings/markdownTitle";
import { useShowSubpages } from "../settings/showSubpages";
import { useShowLinkedReferences } from "../settings/showLinkedReferences";
import { isWindowsPlatform, type PlatformNavigatorLike } from "../utils/platform";
import { useI18n } from "../i18n";

interface DocumentViewProps {
  detail: DocumentDetail | null;
  loading: boolean;
  readOnly?: boolean;
  /** Rendered inside the side peek panel (expand / close controls, no width toggle). */
  isPeek?: boolean;
  onSelectPage: (id: string, openInPeek?: boolean) => void;
  onSaveDocument?: (id: string, bodyMarkdown: string, title?: string) => Promise<void>;
  /** Persists per-page display options (page "⋯" menu) into the page's frontmatter. */
  onSetPageDisplay?: (id: string, display: PageDisplay) => Promise<void>;
  /** Optional controlled display state (when PageOptionsMenu is hoisted to the fixed titlebar). */
  displayOverride?: PageDisplay;
  /** Updates created_at / updated_at timestamps for this document. */
  onUpdateTimestamp?: (id: string, field: "created" | "updated", nextMs: number) => Promise<void>;
  /** Opens the local version history modal for this page/thread. */
  onOpenVersionHistory?: (id: string, title: string) => void;
  /** Deletes this page (and any nested child pages) or thread. */
  onDeleteDocument?: (id: string, title: string, childCount: number) => Promise<void>;
  /** Opens an internal `.md` link clicked inside the editor. */
  onOpenInternalLink?: (href: string, currentRelPath: string, openInPeek: boolean) => void;
  onCreateSubpage?: (parentId: string) => Promise<void>;
  /** Creates a child page from `/page` slash command and returns its metadata for inline linking. */
  onCreateInlineSubpage?: (parentId: string, title?: string) => Promise<CreatedSubpageResult | null>;
  /** Flattened workspace pages for `@` mention completion. */
  mentionPages?: MentionPageItem[];
  /** Workspace tags for `#tag` autocomplete. */
  availableTags?: string[];
  onClosePeek?: () => void;
  onExpandPeek?: () => void;
  /** Page tree used to render the ancestor breadcrumb trail. */
  pageTree?: PageTreeNode[];
  /** Navigates to the note feed timeline (breadcrumb root for threads). */
  onOpenStream?: () => void;
  /** Optional zero-data-loss restart registry for flushing debounced edits. */
  flushRegistry?: FlushRegistry;
  /** One-shot scroll position restored after an update restart. */
  initialScrollTop?: number | null;
  /** One-shot ProseMirror selection restored after an update restart. */
  initialSelection?: EditorSelectionRange | null;
  /** Called once one-shot scroll/selection restoration has been applied. */
  onRestoredViewState?: () => void;
}

export function resolveDesktopAssetUrl(
  canonicalSrc: string,
  nav?: PlatformNavigatorLike
): string {
  if (
    canonicalSrc.startsWith("quiet-asset://") ||
    canonicalSrc.startsWith("http://") ||
    canonicalSrc.startsWith("https://")
  ) {
    return canonicalSrc;
  }
  const idx = canonicalSrc.indexOf("assets/");
  if (idx >= 0) {
    const rest = canonicalSrc.slice(idx + "assets/".length);
    return isWindowsPlatform(nav)
      ? `http://quiet-asset.localhost/${rest}`
      : `quiet-asset://localhost/${rest}`;
  }
  return canonicalSrc;
}

/**
 * Structured page view powered by `@quiet/editor-canvas` (Tiptap v3 WYSIWYG).
 * Full page detail (breadcrumb, title, properties, body) used both as the primary
 * canvas and inside the editable side peek (`DESIGN.md` §7.2).
 */
export function DocumentView({
  detail,
  loading,
  readOnly = false,
  isPeek = false,
  onSelectPage,
  onSaveDocument,
  onSetPageDisplay,
  displayOverride,
  onUpdateTimestamp,
  onOpenVersionHistory,
  onDeleteDocument,
  onOpenInternalLink,
  onCreateSubpage,
  onCreateInlineSubpage,
  mentionPages,
  availableTags,
  onClosePeek,
  onExpandPeek,
  pageTree,
  onOpenStream,
  flushRegistry,
  initialScrollTop,
  initialSelection,
  onRestoredViewState,
}: DocumentViewProps) {
  const feedName = useFeedName();
  const { t, locale } = useI18n();
  const dateFormat = useDateFormat();
  const metadataVisibility = useMetadataVisibility();
  const hideMarkdownTitle = useHideMarkdownTitle();
  const globalShowSubpages = useShowSubpages();
  const globalShowLinkedReferences = useShowLinkedReferences();
  // Shown immediately while the frontmatter write is in flight.
  const [pendingDisplay, setPendingDisplay] = useState<{ id: string; display: PageDisplay } | null>(
    null
  );
  const [backlinksOpen, setBacklinksOpen] = useState(false);
  const [calmTyping, setCalmTyping] = useState(false);
  const [addingTitle, setAddingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState<{ docId: string; value: string } | null>(null);
  const titleDraftRef = useRef<{ docId: string; value: string } | null>(null);
  titleDraftRef.current = titleDraft;
  const titleInputRef = useRef<HTMLInputElement>(null);
  const calmTimerRef = useRef<number | null>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const editorHandleRef = useRef<EditorCanvasHandle | null>(null);
  const detailRef = useRef(detail);
  detailRef.current = detail;
  const onSaveDocRef = useRef(onSaveDocument);
  onSaveDocRef.current = onSaveDocument;
  const shownDocId = detail?.record.id ?? null;

  useEffect(() => {
    if (!flushRegistry) return;
    const prefix = isPeek ? "peek" : "primary";
    return flushRegistry.register({
      id: `document-${prefix}`,
      getBlockingReason: () => {
        const handle = editorHandleRef.current;
        if (handle?.isComposing()) return "IME composition in progress";
        if (handle?.hasPendingUploads()) return "Uploading attachment";
        return null;
      },
      flushBeforeRestart: async () => {
        if (readOnly) return;
        await editorHandleRef.current?.flushSave();
        const cur = detailRef.current;
        const save = onSaveDocRef.current;
        if (cur && save) {
          const draft = titleDraftRef.current;
          const trimmed = draft && draft.docId === cur.record.id ? draft.value.trim() : "";
          if (trimmed && trimmed !== cur.record.title) {
            await save(cur.record.id, cur.body_markdown, trimmed);
          }
        }
      },
      captureState: () => {
        const scrollTop = scrollRef.current?.scrollTop ?? 0;
        const selection = editorHandleRef.current?.getSelection() ?? null;
        return isPeek
          ? { peekScrollTop: scrollTop, peekSelection: selection }
          : { primaryScrollTop: scrollTop, primarySelection: selection };
      },
    });
  }, [flushRegistry, isPeek, readOnly]);

  // Apply one-shot scroll & selection restoration after update restart.
  useEffect(() => {
    if (!shownDocId) return;
    if (initialScrollTop == null && initialSelection == null) return;
    const raf = window.requestAnimationFrame(() => {
      if (typeof initialScrollTop === "number" && scrollRef.current) {
        scrollRef.current.scrollTop = initialScrollTop;
      }
      if (initialSelection) {
        editorHandleRef.current?.restoreSelection(initialSelection);
      }
      onRestoredViewState?.();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [initialScrollTop, initialSelection, onRestoredViewState, shownDocId]);

  // Page open: fade the column up with a composited (transform/opacity) Web
  // Animation whenever a different document is shown. The editor instance is
  // reused across documents (EditorCanvas swaps content by `documentId`), so no
  // remount is needed to restart the animation.
  useLayoutEffect(() => {
    const el = measureRef.current;
    if (!el || !shownDocId || typeof el.animate !== "function" || prefersReducedMotion()) return;
    el.animate(
      [
        { opacity: 0, transform: "translate3d(0, 6px, 0)" },
        { opacity: 1, transform: "none" },
      ],
      { duration: 200, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" }
    );
  }, [shownDocId]);

  useEffect(() => {
    setTitleDraft(null);
    setAddingTitle(false);
  }, [detail?.record.id, detail?.record.title]);

  useEffect(() => {
    if (addingTitle) {
      titleInputRef.current?.focus();
    }
  }, [addingTitle]);

  useEffect(() => {
    setBacklinksOpen(false);
    setCalmTyping(false);
    if (calmTimerRef.current !== null) {
      window.clearTimeout(calmTimerRef.current);
      calmTimerRef.current = null;
    }
    if (initialScrollTop == null && scrollRef.current) {
      scrollRef.current.scrollTop = 0;
    }
  }, [initialScrollTop, shownDocId]);

  // Continuous typing for >3s fades subtle word count (DESIGN.md §7.2).
  const handleTypingActivity = useCallback(() => {
    if (calmTimerRef.current !== null) {
      window.clearTimeout(calmTimerRef.current);
    }
    calmTimerRef.current = window.setTimeout(() => {
      setCalmTyping(true);
    }, 3000);
  }, []);

  const handlePointerWake = useCallback(() => {
    if (calmTyping) {
      setCalmTyping(false);
    }
    if (calmTimerRef.current !== null) {
      window.clearTimeout(calmTimerRef.current);
      calmTimerRef.current = null;
    }
  }, [calmTyping]);

  useEffect(() => {
    return () => {
      if (calmTimerRef.current !== null) {
        window.clearTimeout(calmTimerRef.current);
      }
    };
  }, []);

  const handleQueryView = useCallback(
    async (spec: Parameters<typeof api.queryView>[0]) => api.queryView(spec),
    []
  );

  if (loading && !detail) {
    return (
      <div className="canvas-scroll">
        <div className="doc-measure">
          <div className="doc-loading" aria-busy="true" />
        </div>
      </div>
    );
  }

  if (!detail) {
    return (
      <div className="canvas-scroll">
        <div className="doc-measure">
          <div className="doc-loading">{t.document.selectFromSidebar}</div>
        </div>
      </div>
    );
  }

  const { record, children, backlinks } = detail;
  const display =
    displayOverride ??
    (pendingDisplay?.id === record.id
      ? pendingDisplay.display
      : pageDisplayFromMeta(record.meta_json));
  const fontStack = pageFontStack(display.font);
  const measureStyle = fontStack ? ({ "--font-content": fontStack } as CSSProperties) : undefined;

  const changeDisplay = (next: PageDisplay) => {
    if (!onSetPageDisplay) return;
    const id = record.id;
    setPendingDisplay({ id, display: next });
    void onSetPageDisplay(id, next)
      .catch(() => {
        // The caller reports the error; fall back to what is on disk.
      })
      .finally(() => {
        setPendingDisplay((prev) => (prev?.id === id && prev.display === next ? null : prev));
      });
  };
  const trail = record.kind === "page" && pageTree ? findAncestorTrail(pageTree, record.id) : [];

  const displayedTitle = titleDraft?.docId === record.id ? titleDraft.value : record.title;
  const isUntitledStream = record.kind === "stream" && !record.title.trim() && !addingTitle;

  const commitTitleIfChanged = () => {
    setAddingTitle(false);
    if (readOnly || !onSaveDocument) return;
    if (!titleDraft || titleDraft.docId !== record.id) return;
    const trimmed = titleDraft.value.trim();
    if (trimmed && trimmed !== record.title) {
      void onSaveDocument(record.id, detail.body_markdown, trimmed);
    } else if (!trimmed) {
      setTitleDraft(null);
    }
  };

  return (
    <div className="doc-shell">
      <div
        ref={scrollRef}
        className={`canvas-scroll ${calmTyping ? "canvas-scroll--calm" : ""}`}
        onMouseMove={handlePointerWake}
      >
      <div
        ref={measureRef}
        className={`doc-measure ${!isPeek ? "doc-measure--compact-top" : ""}`}
        data-width={isPeek ? undefined : display.width}
        data-font={display.font}
        style={measureStyle}
      >
        {isPeek && (
          <div className="doc-topbar doc-topbar--peek">
            <nav className="doc-breadcrumb" aria-label={t.document.breadcrumbAria}>
              {record.kind === "stream" ? (
                <button
                  type="button"
                  className="doc-crumb"
                  onClick={onOpenStream}
                  disabled={!onOpenStream}
                >
                  {feedName}
                </button>
              ) : (
                trail.map((node) => (
                  <button
                    key={node.id}
                    type="button"
                    className="doc-crumb"
                    onClick={(e) => onSelectPage(node.id, e.altKey)}
                    title={node.title}
                  >
                    {node.title}
                  </button>
                ))
              )}
            </nav>

            <div className="doc-topbar-actions">
              {!readOnly && onSetPageDisplay && (
                <PageOptionsMenu
                  display={display}
                  onChange={changeDisplay}
                  showWidth={false}
                  showSubpagesToggle={record.kind === "page" && children.length > 0}
                  showLinkedReferencesToggle={backlinks.length > 0}
                  showOutlineToggle={false}
                  onExportHtml={() => {
                    const contentRoot = measureRef.current?.querySelector(
                      ".quiet-prosemirror"
                    ) as HTMLElement | null;
                    void exportDocumentAsHtml({
                      title: record.title || record.rel_path,
                      contentRoot,
                    });
                  }}
                  onPrintPdf={() => printDocument()}
                  onExportMarkdown={() => {
                    void exportDocumentAsMarkdown({
                      title: record.title || record.rel_path,
                      markdown: detail.body_markdown,
                    });
                  }}
                  onOpenVersionHistory={
                    onOpenVersionHistory
                      ? () =>
                          onOpenVersionHistory(
                            record.id,
                            record.title || record.rel_path
                          )
                      : undefined
                  }
                  onDelete={
                    onDeleteDocument
                      ? () =>
                          void onDeleteDocument(
                            record.id,
                            record.title || record.rel_path,
                            children.length
                          )
                      : undefined
                  }
                  deleteLabel={record.kind === "stream" ? t.common.delete : t.document.deletePage}
                  childCount={children.length}
                />
              )}
              {onExpandPeek && (
                <button
                  type="button"
                  className="icon-btn"
                  onClick={onExpandPeek}
                  title={t.document.openAsFullPage}
                  aria-label={t.document.openAsFullPage}
                >
                  <Maximize2 size={ICON_SM} strokeWidth={ICON_STROKE} />
                </button>
              )}
              {onClosePeek && (
                <button
                  type="button"
                  className="icon-btn"
                  onClick={onClosePeek}
                  title={t.document.closeSidePeekTitle}
                  aria-label={t.document.closeSidePeek}
                >
                  <X size={ICON} strokeWidth={ICON_STROKE} />
                </button>
              )}
            </div>
          </div>
        )}

        <header
          className={`doc-header ${isUntitledStream ? "doc-header--untitled-stream" : ""}`}
        >
          {!isUntitledStream &&
            (readOnly ? (
              <h1 className="doc-title">{record.title || t.common.untitled}</h1>
            ) : (
              <input
                ref={titleInputRef}
                key={record.id}
                type="text"
                className="doc-title-input"
                value={displayedTitle}
                placeholder={
                  record.kind === "stream" ? t.document.titlePlaceholder : t.common.untitled
                }
                onChange={(e) => setTitleDraft({ docId: record.id, value: e.target.value })}
                onBlur={commitTitleIfChanged}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.currentTarget.blur();
                  } else if (e.key === "Escape") {
                    setTitleDraft(null);
                    setAddingTitle(false);
                    e.currentTarget.blur();
                  }
                }}
                aria-label={t.document.pageTitleAria}
              />
            ))}

          <PageProperties
            record={record}
            onUpdateTimestamp={
              readOnly || !onUpdateTimestamp
                ? undefined
                : (field, nextMs) => void onUpdateTimestamp(record.id, field, nextMs)
            }
          />

          {isUntitledStream && !readOnly && (
            <button
              type="button"
              className="doc-add-title-btn"
              onClick={() => {
                setTitleDraft({ docId: record.id, value: "" });
                setAddingTitle(true);
              }}
            >
              <Plus size={ICON_SM} strokeWidth={ICON_STROKE} />
              <span>{t.document.addTitle}</span>
            </button>
          )}
        </header>

        <EditorCanvas
          documentId={record.id}
          markdown={detail.body_markdown}
          hideLeadingHeading={hideMarkdownTitle}
          readOnly={readOnly}
          placeholder={t.document.writeHere}
          locale={locale}
          onSave={
            readOnly || !onSaveDocument
              ? undefined
              : (nextMd) => onSaveDocument(record.id, nextMd)
          }
          onUploadImage={readOnly ? undefined : uploadWorkspaceAsset}
          onReadClipboardImage={readOnly ? undefined : readNativeClipboardImage}
          onReadClipboardFiles={readOnly ? undefined : readNativeClipboardFiles}
          onOpenAttachment={openWorkspaceAttachment}
          onQueryView={handleQueryView}
          resolveAssetUrl={resolveDesktopAssetUrl}
          onTypingActivity={handleTypingActivity}
          onOpenLink={openLink}
          onOpenInternalLink={
            onOpenInternalLink
              ? (href, inPeek) => onOpenInternalLink(href, record.rel_path, inPeek)
              : undefined
          }
          mentionPages={mentionPages}
          availableTags={availableTags}
          dateFormat={dateFormat}
          onCreateSubpage={
            !readOnly && record.kind === "page" && onCreateInlineSubpage
              ? (title) => onCreateInlineSubpage(record.id, title)
              : undefined
          }
          onHandleReady={(h) => {
            editorHandleRef.current = h;
          }}
        />

        {/* Automatic borderless child chapters list for parent pages (DESIGN.md §7.2); per-page override > global default */}
        {record.kind === "page" &&
          resolveShowSubpages(display.showSubpages, globalShowSubpages) &&
          (children.length > 0 || (!readOnly && onCreateSubpage)) && (
            <SubpagesSection
              pageId={record.id}
              children={children}
              scrollRef={scrollRef}
              onSelectPage={onSelectPage}
              onCreateSubpage={
                !readOnly && onCreateSubpage ? (pid) => void onCreateSubpage(pid) : undefined
              }
            />
          )}

        {/* Restrained collapsible backlinks footer (DESIGN.md §3.3) */}
        {resolveShowLinkedReferences(display.showLinkedReferences, globalShowLinkedReferences) &&
          backlinks.length > 0 && (
          <section className="doc-backlinks" aria-label={t.document.linkedReferencesAria}>
            <button
              type="button"
              className="doc-backlinks-toggle"
              onClick={() => setBacklinksOpen((o) => !o)}
            >
              {backlinksOpen ? (
                <ChevronDown size={ICON_SM} strokeWidth={ICON_STROKE} />
              ) : (
                <ChevronRight size={ICON_SM} strokeWidth={ICON_STROKE} />
              )}
              <Link2 size={ICON_SM} strokeWidth={ICON_STROKE} />
              <span>{t.document.linkedReferences}</span>
              <span className="tabular-nums">({backlinks.length})</span>
            </button>
            {backlinksOpen && (
              <div className="doc-backlinks-list">
                {backlinks.map((item) => (
                  <button
                    key={`${item.source_id}-${item.context_line}`}
                    type="button"
                    className="doc-backlink-row"
                    onClick={(e) => onSelectPage(item.source_id, e.altKey)}
                  >
                    <div className="doc-backlink-title">
                      {item.source_title || item.source_rel_path}
                    </div>
                    {item.context_line && (
                      <div className="doc-backlink-context">{item.context_line}</div>
                    )}
                  </button>
                ))}
              </div>
            )}
          </section>
        )}
      </div>

      {/* Subtle floating chapter word counter that fades during continuous typing */}
      {metadataVisibility.chars && (
        <div
          className={`doc-floating-count tabular-nums ${
            calmTyping ? "doc-floating-count--faded" : ""
          }`}
        >
          {t.common.chars(formatCount(record.char_count))}
        </div>
      )}
      </div>

      {!isPeek && display.showOutline && (
        <FloatingOutline
          markdown={
            hideMarkdownTitle
              ? splitLeadingHeading(detail.body_markdown).body
              : detail.body_markdown
          }
          scrollRef={scrollRef}
        />
      )}
    </div>
  );
}
