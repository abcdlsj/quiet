import { useCallback, useEffect, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { Calendar, ChevronDown, ChevronUp, Shuffle, X } from "lucide-react";
import { api } from "../api";
import type { DocumentRecord, MonthBucket, ReviewMode } from "../types";
import {
  badgeColorForTag,
  formatCount,
  formatMonthLabel,
  formatTimestamp,
} from "../utils/format";

interface StreamTimelineProps {
  items: DocumentRecord[];
  total: number;
  hasMore: boolean;
  months: MonthBucket[];
  focusId?: string;
  captureTrigger: number;
  onLoadMore: () => void;
  onAddEntry: (content: string, tags: string[]) => Promise<void>;
}

export function StreamTimeline({
  items,
  total,
  hasMore,
  months,
  focusId,
  captureTrigger,
  onLoadMore,
  onAddEntry,
}: StreamTimelineProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const inlineInputRef = useRef<HTMLTextAreaElement>(null);

  // Quick capture bar stays collapsed to 1 line and NEVER steals focus on startup (DESIGN.md §7.1).
  const [captureExpanded, setCaptureExpanded] = useState(false);
  const [draft, setDraft] = useState("");
  const [submitting, setSubmitting] = useState(false);

  // Review mode (Random Walk / On This Day)
  const [reviewMode, setReviewMode] = useState<ReviewMode | null>(null);
  const [reviewItems, setReviewItems] = useState<DocumentRecord[]>([]);

  // On-demand expanded full body cache (UI never touches disk during scroll)
  const [expandedBodies, setExpandedBodies] = useState<Record<string, string>>({});
  const [loadingIds, setLoadingIds] = useState<Record<string, boolean>>({});
  const [activeMonth, setActiveMonth] = useState<string>("");
  const [highlightedId, setHighlightedId] = useState<string | null>(null);

  const displayedItems = reviewMode ? reviewItems : items;

  const virtualizer = useVirtualizer({
    count: displayedItems.length,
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

  const handleToggleExpand = useCallback(
    async (record: DocumentRecord) => {
      if (expandedBodies[record.id] !== undefined) {
        setExpandedBodies((prev) => {
          const next = { ...prev };
          delete next[record.id];
          return next;
        });
        return;
      }

      setLoadingIds((prev) => ({ ...prev, [record.id]: true }));
      try {
        const detail = await api.readDocument(record.id);
        setExpandedBodies((prev) => ({
          ...prev,
          [record.id]: detail.body_markdown,
        }));
      } finally {
        setLoadingIds((prev) => ({ ...prev, [record.id]: false }));
      }
    },
    [expandedBodies]
  );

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
        <div className="stream-measure">
          {/* Stream header with restrained review buttons */}
          <header className="stream-header">
            <div>
              <h1 className="stream-heading">Stream &amp; Notes</h1>
              <p className="stream-subtitle tabular-nums">
                {reviewMode === "random_walk"
                  ? "Random Walk · rediscover past notes"
                  : reviewMode === "on_this_day"
                    ? "On This Day · notes from this calendar date"
                    : `${formatCount(total)} entries · calm reading mode`}
              </p>
            </div>

            <div className="stream-header-actions">
              {reviewMode ? (
                <>
                  <button
                    type="button"
                    className="pill-btn"
                    onClick={() => void openReview(reviewMode)}
                  >
                    <Shuffle size={13} strokeWidth={1.75} />
                    <span>Shuffle</span>
                  </button>
                  <button
                    type="button"
                    className="pill-btn"
                    onClick={() => setReviewMode(null)}
                  >
                    <X size={13} strokeWidth={1.75} />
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
                    <Shuffle size={13} strokeWidth={1.75} />
                    <span>Random Walk</span>
                  </button>
                  <button
                    type="button"
                    className="pill-btn"
                    onClick={() => void openReview("on_this_day")}
                    title="On This Day"
                  >
                    <Calendar size={13} strokeWidth={1.75} />
                    <span>On This Day</span>
                  </button>
                </>
              )}
            </div>
          </header>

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

          {/* Virtualized list */}
          {displayedItems.length === 0 ? (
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
                const isLoading = Boolean(loadingIds[record.id]);
                const isHighlighted = highlightedId === record.id;

                return (
                  <article
                    key={record.id}
                    data-index={vRow.index}
                    ref={virtualizer.measureElement}
                    className={`stream-entry ${
                      isHighlighted ? "stream-entry--highlight" : ""
                    }`}
                    style={{
                      transform: `translateY(${vRow.start}px)`,
                    }}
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
                    </div>

                    {record.title && (
                      <h2 className="stream-entry-title">{record.title}</h2>
                    )}

                    <div
                      className={`stream-entry-body ${
                        record.is_truncated && !isExpanded
                          ? "stream-entry-body--faded"
                          : ""
                      }`}
                    >
                      {isExpanded ? expandedBody : record.excerpt}
                    </div>

                    {(record.is_truncated || isExpanded) && (
                      <button
                        type="button"
                        className="stream-expand-btn"
                        disabled={isLoading}
                        onClick={() => void handleToggleExpand(record)}
                      >
                        {isLoading ? (
                          <span>Loading...</span>
                        ) : isExpanded ? (
                          <>
                            <ChevronUp size={13} strokeWidth={1.8} />
                            <span>Collapse</span>
                          </>
                        ) : (
                          <>
                            <ChevronDown size={13} strokeWidth={1.8} />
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
      {!reviewMode && months.length > 1 && (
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
