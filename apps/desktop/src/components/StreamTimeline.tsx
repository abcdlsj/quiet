import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EditorCanvas } from "@quiet/editor-canvas";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  ArrowUpRight,
  Calendar,
  ChevronDown,
  ChevronUp,
  Maximize2,
  Shuffle,
  X,
} from "lucide-react";
import { api } from "../api";
import { openLink } from "../utils/links";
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
  onAddEntry: (content: string, tags: string[]) => Promise<void>;
  onSaveEntry?: (id: string, bodyMarkdown: string) => Promise<void>;
  onSelectEntry?: (record: DocumentRecord) => void;
  onPromoteEntry?: (record: DocumentRecord) => void;
  /** Opens the note as its own full detail page (`openInPeek` with ⌥). */
  onOpenEntry?: (record: DocumentRecord, openInPeek: boolean) => void;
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
  onSelectEntry,
  onPromoteEntry,
  onOpenEntry,
}: StreamTimelineProps) {
  const feedName = useFeedName();
  const scrollRef = useRef<HTMLDivElement>(null);
  const inlineInputRef = useRef<HTMLTextAreaElement>(null);

  // Quick capture bar stays collapsed to 1 line and NEVER steals focus on startup (DESIGN.md §7.1).
  const [captureExpanded, setCaptureExpanded] = useState(false);
  const [draft, setDraft] = useState("");
  const [submitting, setSubmitting] = useState(false);

  // Review mode (Random Walk / On This Day)
  const [reviewMode, setReviewMode] = useState<ReviewMode | null>(null);
  const [reviewItems, setReviewItems] = useState<DocumentRecord[]>([]);

  // On-demand expanded full body cache & in-place WYSIWYG edit target (DESIGN.md §7.1)
  const [expandedBodies, setExpandedBodies] = useState<Record<string, string>>({});
  const [editingId, setEditingId] = useState<string | null>(null);
  const [loadingIds, setLoadingIds] = useState<Record<string, boolean>>({});
  const [activeMonth, setActiveMonth] = useState<string>("");
  const [highlightedId, setHighlightedId] = useState<string | null>(null);

  const displayedItems = reviewMode ? reviewItems : items;
  const [viewMode, setViewMode] = useState<ListViewMode>(() => loadViewMode("stream"));
  const isGrid = viewMode === "grid";
  const [heatmapOpen, toggleHeatmap] = useHeatmapOpen("stream");
  const changeViewMode = (mode: ListViewMode) => {
    setViewMode(mode);
    saveViewMode("stream", mode);
  };

  const cardItems = useMemo<CardItem[]>(
    () =>
      isGrid
        ? displayedItems.map((r) => ({
            id: r.id,
            title: r.title,
            excerpt: r.excerpt,
            tags: r.tags,
            metaLeft: formatTimestamp(r.created_ms),
            metaRight: `${formatCount(r.char_count)} chars`,
          }))
        : [],
    [displayedItems, isGrid]
  );
  const recordsById = useMemo(
    () => new Map(displayedItems.map((r) => [r.id, r])),
    [displayedItems]
  );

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
    requestAnimationFrame(() => inlineInputRef.current?.focus());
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

  const handleUploadImage = useCallback(async (bytes: Uint8Array, ext: string) => {
    const res = await api.uploadImageAsset(bytes, ext);
    return res.rel_path;
  }, []);

  const handleInlineSubmit = async () => {
    const trimmed = draft.trim();
    if (!trimmed || submitting) return;
    setSubmitting(true);
    try {
      await onAddEntry(trimmed, []);
      setDraft("");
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
                {reviewMode ? (
                  <>
                    <button
                      type="button"
                      className="pill-btn"
                      onClick={() => void openReview(reviewMode)}
                    >
                      <Shuffle size={ICON_SM} strokeWidth={ICON_STROKE} />
                      <span>Shuffle</span>
                    </button>
                    <button
                      type="button"
                      className="pill-btn"
                      onClick={() => setReviewMode(null)}
                    >
                      <X size={ICON_SM} strokeWidth={ICON_STROKE} />
                      <span>Back to Timeline</span>
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      className="pill-btn"
                      onClick={() => void openReview("random_walk")}
                      title="Random Walk review"
                    >
                      <Shuffle size={ICON_SM} strokeWidth={ICON_STROKE} />
                      <span>Random Walk</span>
                    </button>
                    <button
                      type="button"
                      className="pill-btn"
                      onClick={() => void openReview("on_this_day")}
                      title="On This Day"
                    >
                      <Calendar size={ICON_SM} strokeWidth={ICON_STROKE} />
                      <span>On This Day</span>
                    </button>
                  </>
                )}
              </div>
            </div>
            <p className="stream-subtitle tabular-nums">
              {reviewMode === "random_walk"
                ? "Random Walk · rediscover past notes"
                : reviewMode === "on_this_day"
                  ? "On This Day · notes from this calendar date"
                  : `${formatCount(total)} entries · calm reading mode`}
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
                  <textarea
                    ref={inlineInputRef}
                    className="inline-capture-textarea"
                    rows={4}
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    placeholder="Write a thought..."
                    onKeyDown={(e) => {
                      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                        e.preventDefault();
                        void handleInlineSubmit();
                      } else if (e.key === "Escape") {
                        e.preventDefault();
                        setCaptureExpanded(false);
                      }
                    }}
                  />
                  <div className="inline-capture-bar">
                    <span className="inline-capture-hint">
                      ⌘↵ to save · Esc to fold
                    </span>
                    <div className="inline-capture-buttons">
                      <button
                        type="button"
                        className="btn-ghost"
                        onClick={() => setCaptureExpanded(false)}
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        className="btn-primary"
                        disabled={!draft.trim() || submitting}
                        onClick={() => void handleInlineSubmit()}
                      >
                        {submitting ? "Saving..." : "Capture"}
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
                    requestAnimationFrame(() => inlineInputRef.current?.focus());
                  }}
                >
                  <span>Write a thought...</span>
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
            />
          ) : displayedItems.length === 0 ? (
            <div className="stream-empty">
              No stream entries yet. Press <kbd>N</kbd> or run{" "}
              <code>quiet add &quot;First note&quot;</code> to begin.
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

                return (
                  <article
                    key={record.id}
                    data-index={vRow.index}
                    ref={virtualizer.measureElement}
                    className={[
                      "stream-entry",
                      isHighlighted ? "stream-entry--highlight" : "",
                      isSelected ? "stream-entry--selected" : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                    style={{
                      transform: `translateY(${vRow.start}px)`,
                    }}
                    onClick={() => onSelectEntry?.(record)}
                  >
                    <div className="stream-entry-meta">
                      <time className="stream-entry-time tabular-nums">
                        {formatTimestamp(record.created_ms)}
                      </time>
                      {record.tags.length > 0 && (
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
                      <span className="stream-entry-chars tabular-nums">
                        {formatCount(record.char_count)} chars
                      </span>
                      <span className="stream-entry-actions">
                        {onOpenEntry && (
                          <button
                            type="button"
                            className="stream-entry-action"
                            onClick={(e) => {
                              e.stopPropagation();
                              onOpenEntry(record, e.altKey);
                            }}
                            title="Open as page (⌥Click: side peek)"
                            aria-label="Open as page"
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
                            title="Promote to page tree (⌘⇧P)"
                            aria-label="Promote to page tree"
                          >
                            <ArrowUpRight size={ICON_SM} strokeWidth={ICON_STROKE} />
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
                          autoFocus
                          saveDebounceMs={350}
                          onSave={async (nextMd) => {
                            setExpandedBodies((prev) => ({
                              ...prev,
                              [record.id]: nextMd,
                            }));
                            await onSaveEntry?.(record.id, nextMd);
                          }}
                          onUploadImage={handleUploadImage}
                          resolveAssetUrl={resolveDesktopAssetUrl}
                          onBlur={() => setEditingId(null)}
                          onOpenLink={openLink}
                        />
                      </div>
                    ) : (
                      <div
                        className={`stream-entry-body ${
                          record.is_truncated && !isExpanded
                            ? "stream-entry-body--faded"
                            : ""
                        }`}
                        onClick={(e) => {
                          if (!onSaveEntry) return;
                          e.stopPropagation();
                          void handleEnterInlineEdit(record);
                        }}
                      >
                        {isExpanded ? expandedBody : record.excerpt}
                      </div>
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
                          <span>Loading...</span>
                        ) : isExpanded ? (
                          <>
                            <ChevronUp size={ICON_SM} strokeWidth={ICON_STROKE} />
                            <span>Collapse</span>
                          </>
                        ) : (
                          <>
                            <ChevronDown size={ICON_SM} strokeWidth={ICON_STROKE} />
                            <span>Read full entry</span>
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
        <nav className="month-ruler" aria-label="Jump to month">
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
                title={`${formatMonthLabel(bucket.month)} (${bucket.count} entries)`}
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
    </div>
  );
}
