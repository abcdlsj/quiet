import { useCallback, useEffect, useRef, useState } from "react";
import { EditorCanvas } from "@quiet/editor-canvas";
import {
  ChevronDown,
  ChevronRight,
  Columns2,
  FileText,
  Link2,
  Maximize2,
  Minimize2,
  Plus,
  X,
} from "lucide-react";
import { api } from "../api";
import type { DocumentDetail } from "../types";
import { badgeColorForTag, formatCount, formatDate } from "../utils/format";

interface DocumentViewProps {
  detail: DocumentDetail | null;
  loading: boolean;
  readOnly?: boolean;
  isSplitPane?: boolean;
  onSelectPage: (id: string, openInSplit?: boolean) => void;
  onSaveDocument?: (id: string, bodyMarkdown: string, title?: string) => Promise<void>;
  onCreateSubpage?: (parentId: string) => Promise<void>;
  onCloseSplit?: () => void;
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
 * Supports editable primary canvas and read-only right-side Split Reference Pane (`DESIGN.md` §7.2).
 */
export function DocumentView({
  detail,
  loading,
  readOnly = false,
  isSplitPane = false,
  onSelectPage,
  onSaveDocument,
  onCreateSubpage,
  onCloseSplit,
}: DocumentViewProps) {
  const [wide, setWide] = useState(false);
  const [backlinksOpen, setBacklinksOpen] = useState(false);
  const [calmTyping, setCalmTyping] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");
  const calmTimerRef = useRef<number | null>(null);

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
          <div className="doc-loading">Loading page...</div>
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
      <div className={`doc-measure ${wide && !isSplitPane ? "doc-measure--wide" : ""}`}>
        <div className="doc-topbar">
          <span className="doc-breadcrumb">
            {isSplitPane && (
              <span className="split-pill">
                <Columns2 size={11} />
                Reference
              </span>
            )}
            {record.rel_path}
          </span>

          <div className="doc-topbar-actions">
            {!isSplitPane && (
              <button
                type="button"
                className="pill-btn"
                onClick={() => setWide((w) => !w)}
                title={
                  wide ? "Switch to standard width (680px)" : "Switch to wide width (960px)"
                }
              >
                {wide ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
                <span>{wide ? "Standard" : "Wide"}</span>
              </button>
            )}
            {isSplitPane && onCloseSplit && (
              <button
                type="button"
                className="pill-btn"
                onClick={onCloseSplit}
                title="Close split reference pane (⌘⇧\)"
              >
                <X size={13} />
                <span>Close</span>
              </button>
            )}
          </div>
        </div>

        <header className="doc-header">
          {readOnly ? (
            <h1 className="doc-title">{record.title}</h1>
          ) : (
            <input
              type="text"
              className="doc-title-input"
              value={titleDraft}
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

          <div className="doc-meta tabular-nums">
            <span>Updated {formatDate(record.updated_ms)}</span>
            <span>·</span>
            <span>{formatCount(record.char_count)} chars</span>
            {record.tags.length > 0 && (
              <span className="doc-meta-tags">
                {record.tags.map((tag) => (
                  <span
                    key={tag}
                    className="quiet-badge"
                    data-color={badgeColorForTag(tag)}
                  >
                    {tag}
                  </span>
                ))}
              </span>
            )}
          </div>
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
        {(children.length > 0 || (!readOnly && onCreateSubpage)) && (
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
                    className="icon-btn"
                    onClick={() => void onCreateSubpage(record.id)}
                    title="Add subpage"
                    aria-label="Add subpage"
                  >
                    <Plus size={13} />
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
                      <FileText size={14} strokeWidth={1.65} />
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
              {backlinksOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              <Link2 size={13} />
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
