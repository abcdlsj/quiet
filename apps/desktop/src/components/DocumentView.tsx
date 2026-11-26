import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { EditorCanvas } from "@quiet/editor-canvas";
import {
  ChevronDown,
  ChevronRight,
  FileText,
  Link2,
  Maximize2,
  Minimize2,
  Plus,
  X,
} from "lucide-react";
import { api } from "../api";
import type { DocumentDetail, PageTreeNode } from "../types";
import { ICON, ICON_SM, ICON_STROKE } from "../ui/icons";
import { formatCount, formatTimestamp } from "../utils/format";
import { findAncestorTrail } from "../utils/properties";
import { prefersReducedMotion } from "../state/motion";
import { PageProperties } from "./PageProperties";

interface DocumentViewProps {
  detail: DocumentDetail | null;
  loading: boolean;
  readOnly?: boolean;
  /** Rendered inside the side peek panel (expand / close controls, no width toggle). */
  isPeek?: boolean;
  onSelectPage: (id: string, openInPeek?: boolean) => void;
  onSaveDocument?: (id: string, bodyMarkdown: string, title?: string) => Promise<void>;
  onCreateSubpage?: (parentId: string) => Promise<void>;
  onClosePeek?: () => void;
  onExpandPeek?: () => void;
  /** Page tree used to render the ancestor breadcrumb trail. */
  pageTree?: PageTreeNode[];
  /** Navigates to the Stream & Notes timeline (breadcrumb root for stream notes). */
  onOpenStream?: () => void;
}

export function resolveDesktopAssetUrl(canonicalSrc: string): string {
  if (
    canonicalSrc.startsWith("quiet-asset://") ||
    canonicalSrc.startsWith("http://") ||
    canonicalSrc.startsWith("https://")
  ) {
    return canonicalSrc;
  }
  const idx = canonicalSrc.indexOf("assets/");
  if (idx >= 0) {
    return `quiet-asset://localhost/${canonicalSrc.slice(idx + "assets/".length)}`;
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
  onCreateSubpage,
  onClosePeek,
  onExpandPeek,
  pageTree,
  onOpenStream,
}: DocumentViewProps) {
  const [wide, setWide] = useState(false);
  const [backlinksOpen, setBacklinksOpen] = useState(false);
  const [calmTyping, setCalmTyping] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");
  const calmTimerRef = useRef<number | null>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const shownDocId = detail?.record.id ?? null;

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
    if (detail) {
      setTitleDraft(detail.record.title);
    }
  }, [detail]);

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

  const handleUploadImage = useCallback(async (bytes: Uint8Array, ext: string) => {
    const res = await api.uploadImageAsset(bytes, ext);
    return res.rel_path;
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
          <div className="doc-loading">Select a page from the sidebar.</div>
        </div>
      </div>
    );
  }

  const { record, children, backlinks } = detail;
  const trail = record.kind === "page" && pageTree ? findAncestorTrail(pageTree, record.id) : [];
  const totalSubChars = children.reduce((sum, c) => sum + c.total_char_count, 0);

  const commitTitleIfChanged = () => {
    if (readOnly || !onSaveDocument) return;
    const trimmed = titleDraft.trim();
    if (trimmed && trimmed !== record.title) {
      void onSaveDocument(record.id, detail.body_markdown, trimmed);
    }
  };

  return (
    <div
      className={`canvas-scroll ${calmTyping ? "canvas-scroll--calm" : ""}`}
      onMouseMove={handlePointerWake}
    >
      <div
        ref={measureRef}
        className={`doc-measure ${wide && !isPeek ? "doc-measure--wide" : ""}`}
      >
        <div className="doc-topbar">
          <nav className="doc-breadcrumb" aria-label="Breadcrumb">
            {record.kind === "stream" ? (
              <button
                type="button"
                className="doc-crumb"
                onClick={onOpenStream}
                disabled={!onOpenStream}
              >
                Stream &amp; Notes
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
            <span className="doc-crumb doc-crumb--current" aria-current="page">
              {record.title || (record.kind === "stream" ? formatTimestamp(record.created_ms) : "Untitled")}
            </span>
          </nav>

          <div className="doc-topbar-actions">
            {!isPeek && (
              <button
                type="button"
                className="pill-btn"
                onClick={() => setWide((w) => !w)}
                title={
                  wide ? "Switch to standard width (680px)" : "Switch to wide width (960px)"
                }
              >
                {wide ? (
                  <Minimize2 size={ICON_SM} strokeWidth={ICON_STROKE} />
                ) : (
                  <Maximize2 size={ICON_SM} strokeWidth={ICON_STROKE} />
                )}
                <span>{wide ? "Standard" : "Wide"}</span>
              </button>
            )}
            {isPeek && onExpandPeek && (
              <button
                type="button"
                className="icon-btn"
                onClick={onExpandPeek}
                title="Open as full page"
                aria-label="Open as full page"
              >
                <Maximize2 size={ICON_SM} strokeWidth={ICON_STROKE} />
              </button>
            )}
            {isPeek && onClosePeek && (
              <button
                type="button"
                className="icon-btn"
                onClick={onClosePeek}
                title="Close side peek (Esc)"
                aria-label="Close side peek"
              >
                <X size={ICON} strokeWidth={ICON_STROKE} />
              </button>
            )}
          </div>
        </div>

        <header className="doc-header">
          {readOnly ? (
            <h1 className="doc-title">{record.title || "Untitled"}</h1>
          ) : (
            <input
              type="text"
              className="doc-title-input"
              value={titleDraft}
              placeholder={record.kind === "stream" ? formatTimestamp(record.created_ms) : "Untitled"}
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={commitTitleIfChanged}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.currentTarget.blur();
                }
              }}
              aria-label="Page title"
            />
          )}

          <PageProperties record={record} />
        </header>

        <EditorCanvas
          documentId={record.id}
          markdown={detail.body_markdown}
          readOnly={readOnly}
          placeholder="Write here..."
          onSave={
            readOnly || !onSaveDocument
              ? undefined
              : (nextMd) => onSaveDocument(record.id, nextMd)
          }
          onUploadImage={readOnly ? undefined : handleUploadImage}
          onQueryView={handleQueryView}
          resolveAssetUrl={resolveDesktopAssetUrl}
          onTypingActivity={handleTypingActivity}
        />

        {/* Automatic borderless child chapters list for parent pages (DESIGN.md §7.2) */}
        {record.kind === "page" && (children.length > 0 || (!readOnly && onCreateSubpage)) && (
          <section className="doc-children" aria-label="Subpages">
            <div className="doc-section-header">
              <span>Subpages</span>
              <div className="doc-section-right">
                {children.length > 0 && (
                  <span className="tabular-nums">
                    {children.length} {children.length === 1 ? "page" : "pages"} ·{" "}
                    {formatCount(totalSubChars)} chars
                  </span>
                )}
                {!readOnly && onCreateSubpage && (
                  <button
                    type="button"
                    className="icon-btn icon-btn--sm"
                    onClick={() => void onCreateSubpage(record.id)}
                    title="Add subpage"
                    aria-label="Add subpage"
                  >
                    <Plus size={ICON_SM} strokeWidth={ICON_STROKE} />
                  </button>
                )}
              </div>
            </div>
            {children.length > 0 && (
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
            )}
          </section>
        )}

        {/* Restrained collapsible backlinks footer (DESIGN.md §3.3) */}
        {backlinks.length > 0 && (
          <section className="doc-backlinks" aria-label="Linked references">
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
              <span>Linked References</span>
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
      <div
        className={`doc-floating-count tabular-nums ${
          calmTyping ? "doc-floating-count--faded" : ""
        }`}
      >
        {formatCount(record.char_count)} chars
      </div>
    </div>
  );
}
