import { useMemo, useState, type ReactNode } from "react";
import { ChevronDown, ChevronRight, FileText, Link2, Maximize2, Minimize2 } from "lucide-react";
import type { DocumentDetail } from "../types";
import { badgeColorForTag, formatCount, formatDate } from "../utils/format";

interface DocumentViewProps {
  detail: DocumentDetail | null;
  loading: boolean;
  onSelectPage: (id: string) => void;
}

/**
 * M1 read-only structured page view.
 *
 * Intentionally isolated behind this component boundary so Milestone M2 can
 * mount `@quiet/editor-canvas` (Tiptap v3 WYSIWYG + `view` table renderer)
 * without restructuring the desktop shell.
 */
export function DocumentView({
  detail,
  loading,
  onSelectPage,
}: DocumentViewProps) {
  const [wide, setWide] = useState(false);
  const [backlinksOpen, setBacklinksOpen] = useState(false);

  const blocks = useMemo(() => {
    if (!detail) return [];
    return parseMarkdownBlocks(detail.body_markdown);
  }, [detail]);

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

  return (
    <div className="canvas-scroll">
      <div className={`doc-measure ${wide ? "doc-measure--wide" : ""}`}>
        <div className="doc-topbar">
          <span className="doc-breadcrumb">{record.rel_path}</span>
          <button
            type="button"
            className="pill-btn"
            onClick={() => setWide((w) => !w)}
            title={wide ? "Switch to standard width (680px)" : "Switch to wide width (960px)"}
          >
            {wide ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
            <span>{wide ? "Standard" : "Wide"}</span>
          </button>
        </div>

        <header className="doc-header">
          <h1 className="doc-title">{record.title}</h1>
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

        <div className="doc-prose">
          {blocks.map((block, idx) => renderBlock(block, idx))}
        </div>

        {/* Automatic borderless child chapters list for parent pages (DESIGN.md §7.2) */}
        {children.length > 0 && (
          <section className="doc-children" aria-label="Subpages">
            <div className="doc-section-header">
              <span>Subpages</span>
              <span className="tabular-nums">
                {children.length} {children.length === 1 ? "page" : "pages"} ·{" "}
                {formatCount(totalSubChars)} chars
              </span>
            </div>
            <div className="doc-children-list">
              {children.map((child) => (
                <button
                  key={child.id}
                  type="button"
                  className="doc-child-row"
                  onClick={() => onSelectPage(child.id)}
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
                    onClick={() => onSelectPage(item.source_id)}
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
    </div>
  );
}

type MarkdownBlock =
  | { type: "heading"; level: 1 | 2 | 3; text: string }
  | { type: "paragraph"; text: string }
  | { type: "quote"; text: string }
  | { type: "list"; items: string[] }
  | { type: "code"; lang: string; code: string }
  | { type: "image"; alt: string; src: string }
  | { type: "hr" };

function parseMarkdownBlocks(markdown: string): MarkdownBlock[] {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    if (trimmed.startsWith("```")) {
      const lang = trimmed.slice(3).trim();
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i += 1;
      }
      i += 1;
      blocks.push({ type: "code", lang, code: codeLines.join("\n") });
      continue;
    }

    if (trimmed === "---" || trimmed === "***") {
      blocks.push({ type: "hr" });
      i += 1;
      continue;
    }

    const headingMatch = /^(#{1,3})\s+(.*)$/.exec(trimmed);
    if (headingMatch) {
      blocks.push({
        type: "heading",
        level: headingMatch[1].length as 1 | 2 | 3,
        text: headingMatch[2],
      });
      i += 1;
      continue;
    }

    const imageMatch = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(trimmed);
    if (imageMatch) {
      blocks.push({
        type: "image",
        alt: imageMatch[1],
        src: normalizeAssetUrl(imageMatch[2]),
      });
      i += 1;
      continue;
    }

    if (trimmed.startsWith(">")) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i += 1;
      }
      blocks.push({ type: "quote", text: quoteLines.join("\n") });
      continue;
    }

    if (/^[-*+]\s+/.test(trimmed) || /^\d+\.\s+/.test(trimmed)) {
      const listItems: string[] = [];
      while (
        i < lines.length &&
        (/^[-*+]\s+/.test(lines[i].trim()) || /^\d+\.\s+/.test(lines[i].trim()))
      ) {
        listItems.push(
          lines[i]
            .trim()
            .replace(/^[-*+]\s+/, "")
            .replace(/^\d+\.\s+/, "")
        );
        i += 1;
      }
      blocks.push({ type: "list", items: listItems });
      continue;
    }

    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].trim().startsWith("```") &&
      !lines[i].trim().startsWith("#") &&
      !lines[i].trim().startsWith(">") &&
      !/^[-*+]\s+/.test(lines[i].trim())
    ) {
      paraLines.push(lines[i]);
      i += 1;
    }
    blocks.push({ type: "paragraph", text: paraLines.join("\n") });
  }

  return blocks;
}

function normalizeAssetUrl(raw: string): string {
  if (
    raw.startsWith("quiet-asset://") ||
    raw.startsWith("asset://") ||
    raw.startsWith("http://") ||
    raw.startsWith("https://")
  ) {
    return raw;
  }
  const idx = raw.indexOf("assets/");
  if (idx >= 0) {
    return `quiet-asset://localhost/${raw.slice(idx + "assets/".length)}`;
  }
  return raw;
}

function renderInline(text: string): ReactNode[] {
  const tokens: ReactNode[] = [];
  const regex = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g;
  let last = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > last) {
      tokens.push(text.slice(last, match.index));
    }
    const seg = match[0];
    if (seg.startsWith("**")) {
      tokens.push(<strong key={key++}>{seg.slice(2, -2)}</strong>);
    } else if (seg.startsWith("`")) {
      tokens.push(<code key={key++}>{seg.slice(1, -1)}</code>);
    } else if (seg.startsWith("*")) {
      tokens.push(<em key={key++}>{seg.slice(1, -1)}</em>);
    }
    last = regex.lastIndex;
  }

  if (last < text.length) {
    tokens.push(text.slice(last));
  }
  return tokens;
}

function renderBlock(block: MarkdownBlock, key: number): ReactNode {
  switch (block.type) {
    case "heading":
      if (block.level === 1) return <h1 key={key}>{renderInline(block.text)}</h1>;
      if (block.level === 2) return <h2 key={key}>{renderInline(block.text)}</h2>;
      return <h3 key={key}>{renderInline(block.text)}</h3>;
    case "paragraph":
      return <p key={key}>{renderInline(block.text)}</p>;
    case "quote":
      return <blockquote key={key}>{renderInline(block.text)}</blockquote>;
    case "list":
      return (
        <ul key={key}>
          {block.items.map((item, idx) => (
            <li key={idx}>{renderInline(item)}</li>
          ))}
        </ul>
      );
    case "code":
      return (
        <pre key={key} className="doc-code-block" data-lang={block.lang || undefined}>
          <code>{block.code}</code>
        </pre>
      );
    case "image":
      return (
        <figure key={key} className="doc-image-figure">
          <img src={block.src} alt={block.alt} loading="lazy" />
          {block.alt && <figcaption>{block.alt}</figcaption>}
        </figure>
      );
    case "hr":
      return <hr key={key} />;
  }
}
