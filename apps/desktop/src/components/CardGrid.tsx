import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { MarkdownPreview } from "@quiet/editor-canvas";
import { useElementWidth } from "../state/useElementWidth";
import { CARD_GAP, cardWidthFor, computeLanes, estimateCardHeight } from "../utils/masonry";
import { badgeColorForTag } from "../utils/format";
import { resolveDesktopAssetUrl } from "./DocumentView";

export interface CardItem {
  id: string;
  title: string;
  excerpt: string;
  previewMarkdown?: string;
  hideLeadingHeading?: boolean;
  tags: string[];
  /** Preview image URLs (canonical `assets/...` or `http(s)://`). */
  images?: string[];
  /** Left footer text (date) and right footer text (size). */
  metaLeft: string;
  metaRight: string;
}

interface CardGridProps {
  items: CardItem[];
  /** The scroll container that hosts the grid (shared with the surrounding view). */
  scrollRef: RefObject<HTMLElement | null>;
  /** Plain click / Enter opens the side peek; ⌘-click / ⌘Enter opens the full page. */
  onOpen: (id: string, fullPage: boolean) => void;
  /** Called when the last rendered card is close to the end of `items`. */
  onEndReached?: () => void;
  ariaLabel: string;
  empty?: ReactNode;
  deletingIds?: ReadonlySet<string>;
}

/**
 * Virtualized masonry card grid (Google Keep / Notion gallery style). Cards are
 * absolutely positioned with transforms in the shortest lane; only cards near
 * the viewport are mounted, so 10k notes scroll at full frame rate.
 */
export function CardGrid({ items, scrollRef, onOpen, onEndReached, ariaLabel, empty, deletingIds }: CardGridProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const width = useElementWidth(hostRef);
  const lanes = computeLanes(width);
  const cardWidth = cardWidthFor(width, lanes);
  const [scrollMargin, setScrollMargin] = useState(0);

  // Offset of the grid inside the scroll container (header + capture bar +
  // optional heatmap above it). Read when the width changes and when the
  // scroll content resizes (e.g. a panel opens above), never during scroll.
  useLayoutEffect(() => {
    const host = hostRef.current;
    const scroller = scrollRef.current;
    if (!host || !scroller) return;
    const measure = () => {
      const top =
        host.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
      setScrollMargin((prev) => (Math.abs(prev - top) < 1 ? prev : Math.round(top)));
    };
    measure();
    const content = scroller.firstElementChild;
    if (!content || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(content);
    return () => observer.disconnect();
  }, [scrollRef, width]);

  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (i) => {
      const it = items[i];
      return it
        ? estimateCardHeight(
            {
              title: it.title,
              excerpt: it.excerpt,
              hasTags: it.tags.length > 0,
              hasImages: Boolean(it.images && it.images.length > 0),
            },
            cardWidth || 240
          )
        : 160;
    },
    lanes,
    gap: CARD_GAP,
    overscan: 6,
    scrollMargin,
    getItemKey: (i) => items[i]?.id ?? i,
  });

  // Card heights depend on width: re-measure when the column width changes.
  useEffect(() => {
    virtualizer.measure();
  }, [cardWidth, virtualizer]);

  const virtualItems = virtualizer.getVirtualItems();
  const lastIndex = virtualItems[virtualItems.length - 1]?.index ?? -1;
  useEffect(() => {
    if (onEndReached && lastIndex >= 0 && lastIndex >= items.length - lanes * 6) onEndReached();
  }, [items.length, lanes, lastIndex, onEndReached]);

  if (items.length === 0) {
    return <div ref={hostRef}>{empty}</div>;
  }

  return (
    <div
      ref={hostRef}
      className="card-grid"
      role="list"
      aria-label={ariaLabel}
      style={{ height: `${virtualizer.getTotalSize()}px` }}
    >
      {width > 0 &&
        virtualItems.map((v) => {
          const item = items[v.index];
          if (!item) return null;
          const isDeleting = Boolean(deletingIds?.has(item.id));
          return (
            <article
              key={v.key}
              ref={virtualizer.measureElement}
              data-index={v.index}
              role="listitem"
              tabIndex={0}
              className={`note-card ${isDeleting ? "note-card--deleting" : ""}`}
              style={{
                width: `${cardWidth}px`,
                transform: `translate3d(${v.lane * (cardWidth + CARD_GAP)}px, ${
                  v.start - scrollMargin
                }px, 0)`,
              }}
              onClick={(e) => onOpen(item.id, e.metaKey || e.ctrlKey)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  onOpen(item.id, e.metaKey || e.ctrlKey);
                }
              }}
            >
              {item.images && item.images.length > 0 && (
                <div className="note-card-media">
                  <img
                    src={resolveDesktopAssetUrl(item.images[0])}
                    alt=""
                    className="note-card-media-img"
                    loading="lazy"
                    decoding="async"
                  />
                  {item.images.length > 1 && (
                    <span className="note-card-media-count tabular-nums">
                      +{item.images.length - 1}
                    </span>
                  )}
                </div>
              )}
              {item.title && <h3 className="note-card-title">{item.title}</h3>}
              {(item.previewMarkdown || item.excerpt) && (
                <div
                  className="note-card-body"
                  ref={(el) => {
                    if (!el) return;
                    el.classList.toggle(
                      "note-card-body--overflow",
                      el.scrollHeight > el.clientHeight + 2
                    );
                  }}
                >
                  <MarkdownPreview
                    markdown={item.previewMarkdown || item.excerpt}
                    hideLeadingHeading={item.hideLeadingHeading ?? Boolean(item.title)}
                    compact
                  />
                </div>
              )}
              {item.tags.length > 0 && (
                <div className="note-card-tags">
                  {item.tags.map((tag) => (
                    <span key={tag} className="quiet-badge" data-color={badgeColorForTag(tag)}>
                      {tag}
                    </span>
                  ))}
                </div>
              )}
              <footer className="note-card-meta tabular-nums">
                <span>{item.metaLeft}</span>
                <span>{item.metaRight}</span>
              </footer>
            </article>
          );
        })}
    </div>
  );
}
