import { useEffect, useMemo, useState, type RefObject } from "react";
import { useT } from "../i18n";

export interface OutlineHeading {
  /** Zero-based index among all headings in the rendered editor document. */
  index: number;
  level: number;
  text: string;
}

/** Strips inline Markdown decoration so heading labels read cleanly in the outline. */
function cleanHeadingText(raw: string): string {
  return raw
    .replace(/!\[([^\]]*)\]\((?:<[^>]+>|[^)]+)\)/g, "$1")
    .replace(/\[([^\]]+)\]\((?:<[^>]+>|[^)]+)\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/~~([^~]+)~~/g, "$1")
    .replace(/==([^=]+)==/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/\s+#+\s*$/, "")
    .trim();
}

/**
 * Extracts ATX headings (`#` .. `######`) from Markdown body while ignoring
 * fenced code blocks.
 */
export function extractOutlineHeadings(markdown: string): OutlineHeading[] {
  const headings: OutlineHeading[] = [];
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  let activeFence: { ch: string; len: number } | null = null;

  for (const line of lines) {
    const trimmed = line.trim();
    if (activeFence) {
      const m = new RegExp(`^${activeFence.ch}{${activeFence.len},}\\s*$`).exec(trimmed);
      if (m) activeFence = null;
      continue;
    }
    const fenceStart = /^(`{3,}|~{3,})/.exec(trimmed);
    if (fenceStart) {
      activeFence = { ch: fenceStart[1][0], len: fenceStart[1].length };
      continue;
    }
    const hm = /^(#{1,6})\s+(.+)$/.exec(trimmed);
    if (!hm) continue;
    const text = cleanHeadingText(hm[2]);
    if (!text) continue;
    headings.push({
      index: headings.length,
      level: hm[1].length,
      text,
    });
  }

  return headings;
}

interface FloatingOutlineProps {
  markdown: string;
  scrollRef: RefObject<HTMLElement | null>;
}

/**
 * Calm Notion-style floating indented Table of Contents rail pinned to the right
 * side of the document pane. Enabled per page from the page `⋯` menu.
 */
export function FloatingOutline({ markdown, scrollRef }: FloatingOutlineProps) {
  const t = useT();
  const headings = useMemo(() => extractOutlineHeadings(markdown), [markdown]);
  const [activeIndex, setActiveIndex] = useState(0);

  const minLevel = useMemo(
    () => headings.reduce((min, h) => Math.min(min, h.level), 6),
    [headings]
  );

  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller || headings.length === 0) return;

    let rafId: number | null = null;
    const updateActive = () => {
      rafId = null;
      const domHeadings = scroller.querySelectorAll<HTMLElement>(
        ".quiet-prosemirror h1, .quiet-prosemirror h2, .quiet-prosemirror h3, .quiet-prosemirror h4, .quiet-prosemirror h5, .quiet-prosemirror h6"
      );
      if (domHeadings.length === 0) return;
      const scrollerTop = scroller.getBoundingClientRect().top;
      let current = 0;
      domHeadings.forEach((el, idx) => {
        if (el.getBoundingClientRect().top - scrollerTop <= 96) {
          current = idx;
        }
      });
      setActiveIndex(current);
    };

    const onScroll = () => {
      if (rafId === null) {
        rafId = window.requestAnimationFrame(updateActive);
      }
    };

    updateActive();
    scroller.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      scroller.removeEventListener("scroll", onScroll);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, [headings, scrollRef]);

  if (headings.length === 0) return null;

  const jumpTo = (index: number) => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    const domHeadings = scroller.querySelectorAll<HTMLElement>(
      ".quiet-prosemirror h1, .quiet-prosemirror h2, .quiet-prosemirror h3, .quiet-prosemirror h4, .quiet-prosemirror h5, .quiet-prosemirror h6"
    );
    const target = domHeadings[index];
    if (target) {
      target.scrollIntoView({ behavior: "smooth", block: "start" });
      setActiveIndex(index);
    }
  };

  return (
    <aside className="floating-outline" aria-label={t.document.tableOfContentsAria}>
      <div className="floating-outline-header">{t.document.outline}</div>
      <nav className="floating-outline-list">
        {headings.map((h) => {
          const depth = Math.min(3, Math.max(0, h.level - minLevel));
          const isActive = h.index === activeIndex;
          return (
            <button
              key={`${h.index}-${h.text}`}
              type="button"
              className={`floating-outline-item ${
                isActive ? "floating-outline-item--active" : ""
              }`}
              style={{ paddingLeft: `${8 + depth * 12}px` }}
              onClick={() => jumpTo(h.index)}
              title={h.text}
            >
              <span className="floating-outline-text">{h.text}</span>
            </button>
          );
        })}
      </nav>
    </aside>
  );
}
