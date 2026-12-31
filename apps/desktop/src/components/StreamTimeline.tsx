import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  EditorCanvas,
  ImageLightbox,
  MarkdownPreview,
  type EditorCanvasHandle,
  type MentionPageItem,
} from "@quiet/editor-canvas";
import type { FlushRegistry } from "../state/updateHandoff";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  ArrowUpRight,
  Calendar,
  ChevronDown,
  ChevronUp,
  Maximize2,
  Shuffle,
  SlidersHorizontal,
  Trash2,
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
import { runAfterPointerUp } from "../utils/deferBlur";
import type { DocumentRecord, MonthBucket, ReviewMode } from "../types";
import {
  badgeColorForTag,
  formatCount,
  formatMonthLabel,
  formatTimestamp,
} from "../utils/format";
import { resolveDesktopAssetUrl } from "./DocumentView";
import { CardGrid, type CardItem } from "./CardGrid";
import { ViewModeToggle } from "./ViewModeToggle";
import { ActivityHeatmap, HeatmapToggle, useHeatmapOpen } from "./ActivityHeatmap";
import { loadViewMode, saveViewMode, type ListViewMode } from "../utils/viewMode";
import { ICON_SM, ICON_STROKE } from "../ui/icons";
import { useFeedName } from "../settings/feedName";
import {
  formatWithPattern,
  parseWithPattern,
  useDateFormat,
} from "../settings/dateFormat";
import {
  METADATA_FIELD_OPTIONS,
  useMetadataVisibility,
  type MetadataVisibility,
} from "../settings/metadataVisibility";
import { useHideMarkdownTitle } from "../settings/markdownTitle";
import { useI18n } from "../i18n";

const STREAM_SCOPE = { kind: "stream" } as const;

interface StreamTimelineProps {
  items: DocumentRecord[];
  total: number;
  hasMore: boolean;
  months: MonthBucket[];
  focusId?: string;
  selectedStreamId?: string | null;
  captureTrigger: number;
  onLoadMore: () => void;
  onAddEntry: (content: string, tags: string[], title?: string) => Promise<void>;
  onSaveEntry?: (id: string, bodyMarkdown: string) => Promise<void>;
  onUpdateTimestamp?: (id: string, nextCreatedMs: number) => Promise<void>;
  onChangeMetadataVisibility?: (next: MetadataVisibility) => void;
  onViewModeChange?: (mode: ListViewMode) => void;
  onOpenInternalLink?: (href: string, currentRelPath: string, openInPeek: boolean) => void;
  onSelectEntry?: (record: DocumentRecord) => void;
  onPromoteEntry?: (record: DocumentRecord) => void;
  onDeleteEntry?: (record: DocumentRecord) => void;
  deletingIds?: ReadonlySet<string>;
  /** Opens the note as its own full detail page (`openInPeek` with ⌥). */
  onOpenEntry?: (record: DocumentRecord, openInPeek: boolean) => void;
  flushRegistry?: FlushRegistry;
  initialScrollTop?: number | null;
  initialInlineDraft?: { expanded: boolean; title: string; body: string } | null;
  onRestoredStreamState?: () => void;
  mentionPages?: MentionPageItem[];
  availableTags?: string[];
}

export function StreamTimeline({
  items,
  total,
  hasMore,
  months,
  focusId,
  selectedStreamId,
  captureTrigger,
  onLoadMore,
  onAddEntry,
  onSaveEntry,
  onUpdateTimestamp,
  onChangeMetadataVisibility,
  onViewModeChange,
  onOpenInternalLink,
  onSelectEntry,
  onPromoteEntry,
  onDeleteEntry,
  deletingIds,
  onOpenEntry,
  flushRegistry,
  initialScrollTop,
  initialInlineDraft,
  onRestoredStreamState,
  mentionPages,
  availableTags,
}: StreamTimelineProps) {
  const feedName = useFeedName();
  const { t, locale } = useI18n();
  const dateFormat = useDateFormat();
  const metadataVisibility = useMetadataVisibility();
  const hideMarkdownTitle = useHideMarkdownTitle();
  const [metaMenuOpen, setMetaMenuOpen] = useState(false);
  const metaMenuRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inlineEditHandleRef = useRef<EditorCanvasHandle | null>(null);
  const inlineCaptureHandleRef = useRef<EditorCanvasHandle | null>(null);

  // Quick capture bar stays collapsed to 1 line and NEVER steals focus on startup (DESIGN.md §7.1).
  const [captureExpanded, setCaptureExpanded] = useState(
    () => Boolean(initialInlineDraft?.expanded)
  );
  const captureExpandedRef = useRef(captureExpanded);
  captureExpandedRef.current = captureExpanded;
  const [captureSessionId, setCaptureSessionId] = useState(0);
  const [initialInlineMarkdown, setInitialInlineMarkdown] = useState(
    () => initialInlineDraft?.body ?? ""
  );
  const [draft, setDraft] = useState(() => initialInlineDraft?.body ?? "");
  const draftRef = useRef(draft);
  const [captureComposing, setCaptureComposing] = useState(false);
  const [titleDraft, setTitleDraft] = useState(() => initialInlineDraft?.title ?? "");
  const titleDraftRef = useRef(titleDraft);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!initialInlineDraft) return;
    if (initialInlineDraft.expanded) setCaptureExpanded(true);
    if (initialInlineDraft.body) {
      draftRef.current = initialInlineDraft.body;
      setInitialInlineMarkdown(initialInlineDraft.body);
      setDraft(initialInlineDraft.body);
      setCaptureComposing(false);
      setCaptureSessionId((n) => n + 1);
    }
    if (initialInlineDraft.title) {
      titleDraftRef.current = initialInlineDraft.title;
      setTitleDraft(initialInlineDraft.title);
    }
  }, [initialInlineDraft]);

  useEffect(() => {
    if (!flushRegistry) return;
    return flushRegistry.register({
      id: "stream-timeline",
      getBlockingReason: () => {
        if (inlineEditHandleRef.current?.isComposing() || inlineCaptureHandleRef.current?.isComposing()) {
          return "IME composition in progress";
        }
        if (
          inlineEditHandleRef.current?.hasPendingUploads() ||
          inlineCaptureHandleRef.current?.hasPendingUploads()
        ) {
          return "Uploading attachment";
        }
        return null;
      },
      flushBeforeRestart: async () => {
        await inlineEditHandleRef.current?.flushSave();
      },
      captureState: () => {
        const hasDraft = Boolean(draftRef.current.trim() || titleDraftRef.current.trim());
        return {
          streamScrollTop: scrollRef.current?.scrollTop ?? 0,
          ...(hasDraft || captureExpandedRef.current
            ? {
                inlineCaptureDraft: {
                  expanded: captureExpandedRef.current,
                  title: titleDraftRef.current,
                  body: draftRef.current,
                },
              }
            : {}),
        };
      },
    });
  }, [flushRegistry]);

  useEffect(() => {
    if (initialScrollTop == null && !initialInlineDraft) return;
    const raf = window.requestAnimationFrame(() => {
      if (typeof initialScrollTop === "number" && scrollRef.current) {
        scrollRef.current.scrollTop = initialScrollTop;
      }
      onRestoredStreamState?.();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [initialInlineDraft, initialScrollTop, onRestoredStreamState]);

  // Review mode (Random Walk / On This Day)
  const [reviewMode, setReviewMode] = useState<ReviewMode | null>(null);
  const [reviewItems, setReviewItems] = useState<DocumentRecord[]>([]);

  // On-demand expanded full body cache & in-place WYSIWYG edit target (DESIGN.md §7.1)
  const [expandedBodies, setExpandedBodies] = useState<Record<string, string>>({});
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTime, setEditingTime] = useState<{
    id: string;
    draft: string;
    invalid?: boolean;
  } | null>(null);
  const [loadingIds, setLoadingIds] = useState<Record<string, boolean>>({});
  const [lightbox, setLightbox] = useState<{ src: string; alt: string } | null>(null);
  const [activeMonth, setActiveMonth] = useState<string>("");
  const [highlightedId, setHighlightedId] = useState<string | null>(null);

  const displayedItems = reviewMode ? reviewItems : items;
  const [viewMode, setViewMode] = useState<ListViewMode>(() => loadViewMode("stream"));
  const isGrid = viewMode === "grid";
  const [heatmapOpen, toggleHeatmap] = useHeatmapOpen("stream");
  const changeViewMode = (mode: ListViewMode) => {
    setViewMode(mode);
    saveViewMode("stream", mode);
    onViewModeChange?.(mode);
  };

  const cardItems = useMemo<CardItem[]>(
    () =>
      isGrid
        ? displayedItems.map((r) => ({
            id: r.id,
            title: r.title,
            excerpt: r.excerpt,
            previewMarkdown: r.preview_markdown,
            hideLeadingHeading: hideMarkdownTitle && Boolean(r.title),
            tags: metadataVisibility.tags ? r.tags : [],
            images: r.images,
            metaLeft: metadataVisibility.created ? formatTimestamp(r.created_ms, dateFormat) : "",
            metaRight: metadataVisibility.chars
          ? t.common.chars(formatCount(r.char_count))
          : "",
          }))
        : [],
    [dateFormat, displayedItems, hideMarkdownTitle, isGrid, metadataVisibility]
  );
  const recordsById = useMemo(
    () => new Map(displayedItems.map((r) => [r.id, r])),
    [displayedItems]
  );

  // Close the Threads metadata popover on outside click or Escape.
  useEffect(() => {
    if (!metaMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!metaMenuRef.current?.contains(e.target as Node)) {
        setMetaMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setMetaMenuOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [metaMenuOpen]);

  const virtualizer = useVirtualizer({
    count: isGrid ? 0 : displayedItems.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 136,
    overscan: 8,
    getItemKey: (index) => displayedItems[index]?.id ?? index,
  });

  // Expand inline quick capture when user presses `N` on Stream view.
  useEffect(() => {
    if (captureTrigger === 0) return;
    setCaptureExpanded(true);
  }, [captureTrigger]);

  // Focus & scroll to a specific stream entry when selected from Cmd+K search.
  useEffect(() => {
    if (!focusId || reviewMode) return;
    const idx = items.findIndex((item) => item.id === focusId);
    if (idx >= 0) {
      virtualizer.scrollToIndex(idx, { align: "start", behavior: "smooth" });
      setHighlightedId(focusId);
      const timer = window.setTimeout(() => setHighlightedId(null), 1800);
      return () => window.clearTimeout(timer);
    }
  }, [focusId, items, reviewMode, virtualizer]);

  // Trigger transparent pagination when scrolling near the end of loaded items.
  const virtualRows = virtualizer.getVirtualItems();
  useEffect(() => {
    if (reviewMode || !hasMore || virtualRows.length === 0) return;
    const last = virtualRows[virtualRows.length - 1];
    if (last && last.index >= items.length - 25) {
      onLoadMore();
    }
  }, [hasMore, items.length, onLoadMore, reviewMode, virtualRows]);

  // Track visible month for the right-edge timeline ruler.
  useEffect(() => {
    if (reviewMode || virtualRows.length === 0) return;
    const firstVisible = displayedItems[virtualRows[0].index];
    if (firstVisible) {
      const d = new Date(firstVisible.created_ms);
      const ym = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
      setActiveMonth(ym);
    }
  }, [displayedItems, reviewMode, virtualRows]);

  const ensureBodyLoaded = useCallback(
    async (record: DocumentRecord): Promise<string> => {
      if (expandedBodies[record.id] !== undefined) {
        return expandedBodies[record.id];
      }
      setLoadingIds((prev) => ({ ...prev, [record.id]: true }));
      try {
        const detail = await api.readDocument(record.id);
        setExpandedBodies((prev) => ({
          ...prev,
          [record.id]: detail.body_markdown,
        }));
        return detail.body_markdown;
      } finally {
        setLoadingIds((prev) => ({ ...prev, [record.id]: false }));
      }
    },
    [expandedBodies]
  );

  const handleToggleExpand = useCallback(
    async (record: DocumentRecord) => {
      if (expandedBodies[record.id] !== undefined) {
        if (editingId === record.id) setEditingId(null);
        setExpandedBodies((prev) => {
          const next = { ...prev };
          delete next[record.id];
          return next;
        });
        return;
      }
      await ensureBodyLoaded(record);
    },
    [editingId, ensureBodyLoaded, expandedBodies]
  );

  // Seamless click-to-edit in place for stream entries (DESIGN.md §7.1)
  const handleEnterInlineEdit = useCallback(
    async (record: DocumentRecord) => {
      onSelectEntry?.(record);
      if (!onSaveEntry || editingId === record.id) return;
      await ensureBodyLoaded(record);
      setEditingId(record.id);
    },
    [editingId, ensureBodyLoaded, onSaveEntry, onSelectEntry]
  );

  const handleInlineSubmit = async (overrideMarkdown?: string) => {
    if (submitting) return;
    if (overrideMarkdown === undefined) {
      // Allow blur-triggered IME compositionend microtask to commit into ProseMirror first.
      await Promise.resolve();
    }
    const liveMd =
      overrideMarkdown ?? inlineCaptureHandleRef.current?.getMarkdown() ?? draftRef.current;
    const trimmed = liveMd.trim();
    if (!trimmed) return;
    setSubmitting(true);
    try {
      const cleanTitle = titleDraftRef.current.trim() || undefined;
      await onAddEntry(trimmed, [], cleanTitle);
      draftRef.current = "";
      titleDraftRef.current = "";
      setInitialInlineMarkdown("");
      setDraft("");
      setTitleDraft("");
      setCaptureComposing(false);
      setCaptureSessionId((n) => n + 1);
      setCaptureExpanded(false);
      scrollRef.current?.scrollTo({ top: 0, behavior: "smooth" });
    } finally {
      setSubmitting(false);
    }
  };

  const openReview = async (mode: ReviewMode) => {
    setReviewMode(mode);
    const recs = await api.getStreamReview(mode, 12);
    setReviewItems(recs);
    scrollRef.current?.scrollTo({ top: 0 });
  };

  const jumpToMonth = (bucket: MonthBucket) => {
    if (reviewMode) {
      setReviewMode(null);
    }
    const targetIndex = Math.min(bucket.first_offset, Math.max(0, items.length - 1));
    virtualizer.scrollToIndex(targetIndex, { align: "start" });
  };

  return (
    <div className="stream-shell">
      <div ref={scrollRef} className="canvas-scroll">
        <div className={`stream-measure view-enter ${isGrid ? "stream-measure--grid" : ""}`}>
          {/* Stream header with restrained review buttons */}
          <header className="stream-header">
            <div className="stream-header-row">
              <h1 className="stream-heading">{feedName}</h1>

              <div className="stream-header-actions">
                <HeatmapToggle open={heatmapOpen} onToggle={toggleHeatmap} />
                <ViewModeToggle mode={viewMode} onChange={changeViewMode} />
                {onChangeMetadataVisibility && (
                  <div ref={metaMenuRef} className="stream-metadata-wrap">
                    <button
                      type="button"
                      className={`icon-btn ${metaMenuOpen ? "icon-btn--active" : ""}`}
                      aria-label="Metadata settings"
                      aria-haspopup="menu"
                      aria-expanded={metaMenuOpen}
                      title="Metadata settings"
                      onClick={() => setMetaMenuOpen((o) => !o)}
                    >
                      <SlidersHorizontal size={ICON_SM} strokeWidth={ICON_STROKE} />
                    </button>
                    {metaMenuOpen && (
                      <div
                        className="page-options-popover stream-metadata-popover"
                        role="menu"
                        aria-label={t.stream.visibleMetadata}
                      >
                        <div className="stream-metadata-title">{t.stream.visibleMetadata}</div>
                        {METADATA_FIELD_OPTIONS.map(({ key }) => {
                          const checked = metadataVisibility[key];
                          const label = t.metadata[key];
                          return (
                            <div key={key} className="page-options-toggle-row">
                              <span className="page-options-toggle-label">{label}</span>
                              <button
                                type="button"
                                role="switch"
                                aria-label={label}
                                aria-checked={checked}
                                className={`page-options-switch ${
                                  checked ? "page-options-switch--on" : ""
                                }`}
                                onClick={() =>
                                  onChangeMetadataVisibility({
                                    ...metadataVisibility,
                                    [key]: !checked,
                                  })
                                }
                              >
                                <span className="page-options-switch-thumb" />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
                {reviewMode ? (
                  <>
                    <button
                      type="button"
                      className="pill-btn"
                      onClick={() => void openReview(reviewMode)}
                    >
                      <Shuffle size={ICON_SM} strokeWidth={ICON_STROKE} />
                      <span>{t.stream.shuffle}</span>
                    </button>
                    <button
                      type="button"
                      className="pill-btn"
                      onClick={() => setReviewMode(null)}
                    >
                      <X size={ICON_SM} strokeWidth={ICON_STROKE} />
                      <span>{t.stream.backToTimeline}</span>
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      className="pill-btn"
                      onClick={() => void openReview("random_walk")}
                      title={t.stream.randomWalkTitle}
                    >
                      <Shuffle size={ICON_SM} strokeWidth={ICON_STROKE} />
                      <span>{t.stream.randomWalk}</span>
                    </button>
                    <button
                      type="button"
                      className="pill-btn"
                      onClick={() => void openReview("on_this_day")}
                      title={t.stream.onThisDay}
                    >
                      <Calendar size={ICON_SM} strokeWidth={ICON_STROKE} />
                      <span>{t.stream.onThisDay}</span>
                    </button>
                  </>
                )}
              </div>
            </div>
            <p className="stream-subtitle tabular-nums">
              {reviewMode === "random_walk"
                ? t.stream.subtitleRandomWalk
                : reviewMode === "on_this_day"
                  ? t.stream.subtitleOnThisDay
                  : t.stream.subtitleDefault(formatCount(total))}
            </p>
          </header>

          {heatmapOpen && !reviewMode && (
            <ActivityHeatmap scope={STREAM_SCOPE} refreshKey={items} noun="notes" />
          )}

          {/* Restrained single-line Quick Capture bar (expands on click or N) */}
          {!reviewMode && (
            <div
              className={`inline-capture ${
                captureExpanded ? "inline-capture--expanded" : ""
              }`}
            >
              {captureExpanded ? (
                <>
                  <div className="inline-capture-editor">
                    <EditorCanvas
                      documentId={`inline-capture-${captureSessionId}`}
                      markdown={initialInlineMarkdown}
                      compact
                      autoFocus
                      dateFormat={dateFormat}
                      locale={locale}
                      placeholder={t.stream.writeThought}
                      onChange={(nextMd) => {
                        draftRef.current = nextMd;
                        setDraft(nextMd);
                      }}
                      onCompositionChange={setCaptureComposing}
                      onHandleReady={(h) => {
                        inlineCaptureHandleRef.current = h;
                      }}
                      onUploadImage={uploadWorkspaceAsset}
                      onReadClipboardImage={readNativeClipboardImage}
                      onReadClipboardFiles={readNativeClipboardFiles}
                      onOpenAttachment={openWorkspaceAttachment}
                      resolveAssetUrl={resolveDesktopAssetUrl}
                      onOpenLink={openLink}
                      mentionPages={mentionPages}
                      availableTags={availableTags}
                      onSubmitShortcut={(latestMd) => {
                        draftRef.current = latestMd;
                        setDraft(latestMd);
                        void handleInlineSubmit(latestMd);
                      }}
                      onEscape={() => setCaptureExpanded(false)}
                    />
                  </div>
                  <div className="inline-capture-bar">
                    <input
                      type="text"
                      className="inline-capture-title-input"
                      value={titleDraft}
                      onChange={(e) => {
                        titleDraftRef.current = e.target.value;
                        setTitleDraft(e.target.value);
                      }}
                      onKeyDown={(e) => {
                        if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                          e.preventDefault();
                          void handleInlineSubmit();
                        } else if (e.key === "Escape") {
                          e.preventDefault();
                          setCaptureExpanded(false);
                        }
                      }}
                      placeholder={t.stream.titleOptional}
                      aria-label={t.stream.titleOptional}
                    />
                    <div className="inline-capture-buttons">
                      <button
                        type="button"
                        className="btn-ghost"
                        onClick={() => setCaptureExpanded(false)}
                      >
                        {t.common.cancel}
                      </button>
                      <button
                        type="button"
                        className="btn-primary"
                        disabled={(!draft.trim() && !captureComposing) || submitting}
                        onClick={() => void handleInlineSubmit()}
                      >
                        {submitting ? (
                          t.common.saving
                        ) : (
                          <>
                            <span>{t.stream.capture}</span>
                            <kbd className="btn-kbd" aria-hidden="true">⌘↵</kbd>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                </>
              ) : (
                <button
                  type="button"
                  className="inline-capture-trigger"
                  onClick={() => {
                    setCaptureExpanded(true);
                  }}
                >
                  <span>{t.stream.writeThought}</span>
                  <span className="inline-capture-shortcut">N</span>
                </button>
              )}
            </div>
          )}

          {/* Virtualized list or masonry card grid */}
          {isGrid && displayedItems.length > 0 ? (
            <CardGrid
              items={cardItems}
              scrollRef={scrollRef}
              ariaLabel={feedName}
              onOpen={(id, fullPage) => {
                const rec = recordsById.get(id);
                if (rec) {
                  onSelectEntry?.(rec);
                  onOpenEntry?.(rec, !fullPage);
                }
              }}
              onEndReached={reviewMode ? undefined : onLoadMore}
              deletingIds={deletingIds}
            />
          ) : displayedItems.length === 0 ? (
            <div className="stream-empty">
              {t.stream.emptyPrefix}
              <kbd>N</kbd>
              {t.stream.emptyMiddle}
              <code>quiet add &quot;First note&quot;</code>
              {t.stream.emptySuffix}
            </div>
          ) : (
            <div
              className="virtual-list"
              style={{ height: `${virtualizer.getTotalSize()}px` }}
            >
              {virtualRows.map((vRow) => {
                const record = displayedItems[vRow.index];
                if (!record) return null;
                const expandedBody = expandedBodies[record.id];
                const isExpanded = expandedBody !== undefined;
                const isEditing = editingId === record.id && isExpanded;
                const isLoading = Boolean(loadingIds[record.id]);
                const isHighlighted = highlightedId === record.id;
                const isSelected = selectedStreamId === record.id;
                const isDeleting = Boolean(deletingIds?.has(record.id));

                return (
                  <article
                    key={record.id}
                    data-index={vRow.index}
                    ref={virtualizer.measureElement}
                    className={[
                      "stream-entry",
                      isHighlighted ? "stream-entry--highlight" : "",
                      isSelected ? "stream-entry--selected" : "",
                      isDeleting ? "stream-entry--deleting" : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                    style={{
                      transform: `translateY(${vRow.start}px)`,
                    }}
                    onClick={() => onSelectEntry?.(record)}
                  >
                    <div className="stream-entry-meta">
                      {!metadataVisibility.created ? null : editingTime?.id === record.id &&
                      onUpdateTimestamp ? (
                        <input
                          type="text"
                          className="stream-entry-time-input tabular-nums"
                          aria-label={t.stream.editCreatedTimeAria(dateFormat)}
                          aria-invalid={editingTime.invalid || undefined}
                          placeholder={dateFormat}
                          title={t.stream.formatTitle(dateFormat)}
                          size={Math.max(dateFormat.length + 1, 10)}
                          value={editingTime.draft}
                          autoFocus
                          onFocus={(e) => e.currentTarget.select()}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) =>
                            setEditingTime({
                              id: record.id,
                              draft: e.target.value,
                              invalid: false,
                            })
                          }
                          onBlur={() => {
                            const draftSnapshot = editingTime.draft;
                            runAfterPointerUp(() => {
                              const nextMs = parseWithPattern(
                                draftSnapshot,
                                dateFormat,
                                record.created_ms
                              );
                              setEditingTime(null);
                              if (nextMs !== null && nextMs !== record.created_ms) {
                                void onUpdateTimestamp(record.id, nextMs);
                              }
                            });
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              const nextMs = parseWithPattern(
                                editingTime.draft,
                                dateFormat,
                                record.created_ms
                              );
                              if (nextMs === null) {
                                setEditingTime({
                                  id: record.id,
                                  draft: editingTime.draft,
                                  invalid: true,
                                });
                                return;
                              }
                              setEditingTime(null);
                              if (nextMs !== record.created_ms) {
                                void onUpdateTimestamp(record.id, nextMs);
                              }
                            } else if (e.key === "Escape") {
                              e.preventDefault();
                              setEditingTime(null);
                            }
                          }}
                        />
                      ) : onUpdateTimestamp ? (
                        <button
                          type="button"
                          className="stream-entry-time stream-entry-time--editable tabular-nums"
                          title={t.stream.clickToEditTime(dateFormat)}
                          onClick={(e) => {
                            e.stopPropagation();
                            setEditingTime({
                              id: record.id,
                              draft: formatWithPattern(record.created_ms, dateFormat),
                            });
                          }}
                        >
                          {formatTimestamp(record.created_ms, dateFormat)}
                        </button>
                      ) : (
                        <time className="stream-entry-time tabular-nums">
                          {formatTimestamp(record.created_ms, dateFormat)}
                        </time>
                      )}
                      {metadataVisibility.tags && record.tags.length > 0 && (
                        <div className="stream-entry-tags">
                          {record.tags.map((tag) => (
                            <span
                              key={tag}
                              className="quiet-badge"
                              data-color={badgeColorForTag(tag)}
                            >
                              {tag}
                            </span>
                          ))}
                        </div>
                      )}
                      {metadataVisibility.chars && (
                        <span className="stream-entry-chars tabular-nums">
                          {t.common.chars(formatCount(record.char_count))}
                        </span>
                      )}
                      <span className="stream-entry-actions">
                        {onOpenEntry && (
                          <button
                            type="button"
                            className="stream-entry-action"
                            onClick={(e) => {
                              e.stopPropagation();
                              onOpenEntry(record, e.altKey);
                            }}
                            title={t.stream.openAsPage}
                            aria-label={t.stream.openAsPage}
                          >
                            <Maximize2 size={ICON_SM} strokeWidth={ICON_STROKE} />
                          </button>
                        )}
                        {onPromoteEntry && (
                          <button
                            type="button"
                            className="stream-entry-action"
                            onClick={(e) => {
                              e.stopPropagation();
                              onPromoteEntry(record);
                            }}
                            title={t.stream.promoteToPageTreeTitle}
                            aria-label={t.stream.promoteToPageTree}
                          >
                            <ArrowUpRight size={ICON_SM} strokeWidth={ICON_STROKE} />
                          </button>
                        )}
                        {onDeleteEntry && (
                          <button
                            type="button"
                            className="stream-entry-action stream-entry-action--danger"
                            onClick={(e) => {
                              e.stopPropagation();
                              onDeleteEntry(record);
                            }}
                            title={t.stream.deleteEntry}
                            aria-label={t.stream.deleteEntry}
                          >
                            <Trash2 size={ICON_SM} strokeWidth={ICON_STROKE} />
                          </button>
                        )}
                      </span>
                    </div>

                    {record.title && (
                      <h2 className="stream-entry-title">{record.title}</h2>
                    )}

                    {isEditing ? (
                      <div className="stream-inline-editor">
                        <EditorCanvas
                          documentId={record.id}
                          markdown={expandedBody}
                          hideLeadingHeading={hideMarkdownTitle && Boolean(record.title)}
                          autoFocus
                          saveDebounceMs={350}
                          onSave={async (nextMd) => {
                            setExpandedBodies((prev) => ({
                              ...prev,
                              [record.id]: nextMd,
                            }));
                            await onSaveEntry?.(record.id, nextMd);
                          }}
                          onUploadImage={uploadWorkspaceAsset}
                          onReadClipboardImage={readNativeClipboardImage}
                          onReadClipboardFiles={readNativeClipboardFiles}
                          onOpenAttachment={openWorkspaceAttachment}
                          resolveAssetUrl={resolveDesktopAssetUrl}
                          onBlur={() => runAfterPointerUp(() => setEditingId(null))}
                          onOpenLink={openLink}
                          onOpenInternalLink={
                            onOpenInternalLink
                              ? (href, inPeek) => onOpenInternalLink(href, record.rel_path, inPeek)
                              : undefined
                          }
                          mentionPages={mentionPages}
                          availableTags={availableTags}
                          dateFormat={dateFormat}
                          locale={locale}
                          onHandleReady={(h) => {
                            inlineEditHandleRef.current = h;
                          }}
                        />
                      </div>
                    ) : isExpanded ? (
                      <div
                        className="stream-entry-expanded"
                        onClick={(e) => {
                          if (!onSaveEntry) return;
                          if ((e.target as HTMLElement).closest("img, a, button, .quiet-attachment-card")) return;
                          e.stopPropagation();
                          void handleEnterInlineEdit(record);
                        }}
                      >
                        <EditorCanvas
                          documentId={record.id}
                          markdown={expandedBody}
                          hideLeadingHeading={hideMarkdownTitle && Boolean(record.title)}
                          readOnly
                          onOpenAttachment={openWorkspaceAttachment}
                          resolveAssetUrl={resolveDesktopAssetUrl}
                          onOpenLink={openLink}
                          onOpenInternalLink={
                            onOpenInternalLink
                              ? (href, inPeek) => onOpenInternalLink(href, record.rel_path, inPeek)
                              : undefined
                          }
                          mentionPages={mentionPages}
                          availableTags={availableTags}
                          dateFormat={dateFormat}
                          locale={locale}
                          onHandleReady={(h) => {
                            inlineEditHandleRef.current = h;
                          }}
                        />
                      </div>
                    ) : (
                      <>
                        {(record.preview_markdown || record.excerpt) && (
                          <div
                            className={`stream-entry-body ${
                              record.is_truncated ? "stream-entry-body--faded" : ""
                            }`}
                            onClick={(e) => {
                              if (!onSaveEntry) return;
                              e.stopPropagation();
                              void handleEnterInlineEdit(record);
                            }}
                          >
                            <MarkdownPreview
                              markdown={record.preview_markdown || record.excerpt}
                              hideLeadingHeading={hideMarkdownTitle && Boolean(record.title)}
                              dateFormat={dateFormat}
                              onOpenLink={openLink}
                              onOpenInternalLink={
                                onOpenInternalLink
                                  ? (href, inPeek) =>
                                      onOpenInternalLink(href, record.rel_path, inPeek)
                                  : undefined
                              }
                            />
                          </div>
                        )}
                        {record.images && record.images.length > 0 && (
                          <div
                            className="stream-entry-media"
                            data-count={Math.min(record.images.length, 4)}
                          >
                            {record.images.slice(0, 4).map((src, imgIdx) => {
                              const resolved = resolveDesktopAssetUrl(src);
                              const overflow =
                                imgIdx === 3 && record.images!.length > 4
                                  ? record.images!.length - 4
                                  : 0;
                              return (
                                <button
                                  key={src}
                                  type="button"
                                  className="stream-entry-media-btn"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setLightbox({ src: resolved, alt: record.title || "" });
                                  }}
                                  aria-label={t.stream.viewImage}
                                >
                                  <img
                                    src={resolved}
                                    alt=""
                                    className="stream-entry-media-img"
                                    loading="lazy"
                                    decoding="async"
                                  />
                                  {overflow > 0 && (
                                    <span className="stream-entry-media-more tabular-nums">
                                      +{overflow}
                                    </span>
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </>
                    )}

                    {(record.is_truncated || isExpanded) && !isEditing && (
                      <button
                        type="button"
                        className="stream-expand-btn"
                        disabled={isLoading}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleToggleExpand(record);
                        }}
                      >
                        {isLoading ? (
                          <span>{t.common.loading}</span>
                        ) : isExpanded ? (
                          <>
                            <ChevronUp size={ICON_SM} strokeWidth={ICON_STROKE} />
                            <span>{t.stream.collapse}</span>
                          </>
                        ) : (
                          <>
                            <ChevronDown size={ICON_SM} strokeWidth={ICON_STROKE} />
                            <span>{t.stream.readFullEntry}</span>
                          </>
                        )}
                      </button>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Right-edge hover-reveal Year-Month Scrubber Ruler (DESIGN.md §7.2) */}
      {!reviewMode && !isGrid && months.length > 1 && (
        <nav className="month-ruler" aria-label={t.stream.jumpToMonth}>
          {months.slice(0, 28).map((bucket) => {
            const isCurrent = bucket.month === activeMonth;
            return (
              <button
                key={bucket.month}
                type="button"
                className={`month-ruler-item tabular-nums ${
                  isCurrent ? "month-ruler-item--active" : ""
                }`}
                onClick={() => jumpToMonth(bucket)}
                title={t.stream.monthEntriesTitle(formatMonthLabel(bucket.month), bucket.count)}
              >
                <span className="month-ruler-label">
                  {formatMonthLabel(bucket.month)}
                </span>
                <span className="month-ruler-tick" />
              </button>
            );
          })}
        </nav>
      )}
      <ImageLightbox
        src={lightbox?.src ?? null}
        alt={lightbox?.alt ?? ""}
        onClose={() => setLightbox(null)}
        locale={locale}
      />
    </div>
  );
}
