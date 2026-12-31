import { useMemo, useState, type RefObject } from "react";
import { FileText, Plus } from "@quiet/editor-canvas/icons";
import type { PageTreeNode } from "../types";
import { ICON, ICON_SM, ICON_STROKE } from "../ui/icons";
import { formatCount } from "../utils/format";
import { loadViewMode, saveViewMode, type ListViewMode } from "../utils/viewMode";
import { CardGrid, type CardItem } from "./CardGrid";
import { ViewModeToggle } from "./ViewModeToggle";
import { ActivityHeatmap, HeatmapToggle, useHeatmapOpen } from "./ActivityHeatmap";
import { useT } from "../i18n";

interface SubpagesSectionProps {
  pageId: string;
  children: PageTreeNode[];
  scrollRef: RefObject<HTMLElement | null>;
  onSelectPage: (id: string, openInPeek?: boolean) => void;
  onCreateSubpage?: (parentId: string) => void;
}

/**
 * The page's own collection header and its child pages (DESIGN.md §7.2: a
 * borderless chapter list), switchable to a card grid; the choice is persisted
 * per page, and pages never toggled inherit the last page-list choice.
 */
export function SubpagesSection({
  pageId,
  children,
  scrollRef,
  onSelectPage,
  onCreateSubpage,
}: SubpagesSectionProps) {
  const t = useT();
  const scope = `subpages:${pageId}`;
  const [modeState, setModeState] = useState<{ scope: string; mode: ListViewMode }>(() => ({
    scope,
    mode: loadViewMode(scope, "subpages"),
  }));
  // Re-read the saved mode when the section is reused for a different page.
  const mode = modeState.scope === scope ? modeState.mode : loadViewMode(scope, "subpages");
  const changeMode = (next: ListViewMode) => {
    setModeState({ scope, mode: next });
    saveViewMode(scope, next, undefined, "subpages");
  };

  const [heatmapOpen, toggleHeatmap] = useHeatmapOpen(`page:${pageId}`);
  const heatmapScope = useMemo(() => ({ kind: "page_subtree" as const, root_id: pageId }), [pageId]);

  const totalSubChars = children.reduce((sum, c) => sum + c.total_char_count, 0);
  const cards = useMemo<CardItem[]>(
    () =>
      children.map((c) => ({
        id: c.id,
        title: c.title,
        excerpt: c.excerpt,
        previewMarkdown: c.preview_markdown,
        hideLeadingHeading: Boolean(c.title),
        tags: [],
        images: c.images,
        metaLeft:
          c.children.length > 0
            ? t.common.subpagesCount(c.children.length)
            : "",
        metaRight: t.common.chars(formatCount(c.total_char_count)),
      })),
    [children, t]
  );

  return (
    <section
      className={`doc-children ${mode === "grid" ? "doc-children--grid" : ""}`}
      aria-label={t.document.subpages}
    >
      <div className="doc-section-header">
        <span>{t.document.subpages}</span>
        <div className="doc-section-right">
          {children.length > 0 && (
            <span className="tabular-nums">
              {t.common.pagesCount(children.length)} ·{" "}
              {t.common.chars(formatCount(totalSubChars))}
            </span>
          )}
          {children.length > 0 && (
            <HeatmapToggle open={heatmapOpen} onToggle={toggleHeatmap} size="sm" />
          )}
          {children.length > 0 && <ViewModeToggle mode={mode} onChange={changeMode} />}
          {onCreateSubpage && (
            <button
              type="button"
              className="icon-btn icon-btn--sm"
              onClick={() => onCreateSubpage(pageId)}
              title={t.document.addSubpage}
              aria-label={t.document.addSubpage}
            >
              <Plus size={ICON_SM} strokeWidth={ICON_STROKE} />
            </button>
          )}
        </div>
      </div>
      {children.length > 0 && heatmapOpen && (
        <ActivityHeatmap scope={heatmapScope} refreshKey={children} noun="pages" />
      )}
      {children.length > 0 &&
        (mode === "grid" ? (
          <CardGrid
            items={cards}
            scrollRef={scrollRef}
            ariaLabel={t.document.subpages}
            onOpen={(id, fullPage) => onSelectPage(id, !fullPage)}
          />
        ) : (
          <div className="doc-children-list">
            {children.map((child) => (
              <button
                key={child.id}
                type="button"
                className="doc-child-row"
                onClick={(e) => onSelectPage(child.id, e.altKey)}
              >
                <span className="doc-child-left">
                  <FileText size={ICON} strokeWidth={ICON_STROKE} />
                  <span className="doc-child-title">{child.title}</span>
                </span>
                <span className="doc-child-chars tabular-nums">
                  {formatCount(child.total_char_count)}
                </span>
              </button>
            ))}
          </div>
        ))}
    </section>
  );
}
