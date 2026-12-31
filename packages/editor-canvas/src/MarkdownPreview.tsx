import { Fragment, useMemo, type ReactNode } from "react";
import type { JSONContent } from "@tiptap/core";
import {
  Bell,
  BellCheck,
  BellOff,
  Calendar,
  ChevronRight,
  Paperclip,
} from "./icons";
import { CALLOUT_META } from "./extensions/CalloutExtension";
import { useEditorDateFormat } from "./dateFormat";
import {
  hasLinkModifier,
  isInternalMarkdownHref,
  isOpenableUrl,
  toOpenableUrl,
} from "./links";
import {
  CALLOUT_KINDS,
  markdownToTiptap,
  splitLeadingHeading,
  type CalloutKind,
} from "./markdown";
import {
  computeMentionDateFireMs,
  formatMentionDateLabel,
  type MentionDateAttrs,
} from "./reminders";

export interface MarkdownPreviewProps {
  markdown: string;
  /** Strip an optional leading `# Heading` line when the title is rendered above. */
  hideLeadingHeading?: boolean;
  /** Compact density for card grid previews. */
  compact?: boolean;
  /** Optional override for mention-date display pattern (falls back to context). */
  dateFormat?: string;
  /** Open external links when Cmd/Ctrl-clicked (or plain-clicked when `directLinks` is true). */
  onOpenLink?: (url: string) => void;
  /** Open internal `.md` / Quiet note links. */
  onOpenInternalLink?: (href: string, inPeek: boolean) => void;
  className?: string;
}

interface RenderContext {
  dateFormat: string;
  nowMs: number;
  inCheckedTask: boolean;
  onOpenLink?: (url: string) => void;
  onOpenInternalLink?: (href: string, inPeek: boolean) => void;
}

function normalizeCalloutKind(value: unknown): CalloutKind {
  const kind = String(value ?? "").toLowerCase();
  return (CALLOUT_KINDS as readonly string[]).includes(kind) ? (kind as CalloutKind) : "note";
}

function renderTextWithMarks(
  node: JSONContent,
  key: string,
  ctx: RenderContext
): ReactNode {
  let content: ReactNode = node.text ?? "";
  const marks = node.marks ?? [];

  for (let i = 0; i < marks.length; i += 1) {
    const mark = marks[i];
    const mKey = `${key}-m${i}`;
    switch (mark.type) {
      case "bold":
        content = <strong key={mKey}>{content}</strong>;
        break;
      case "italic":
        content = <em key={mKey}>{content}</em>;
        break;
      case "strike":
        content = <s key={mKey}>{content}</s>;
        break;
      case "code":
        content = <code key={mKey}>{content}</code>;
        break;
      case "highlight": {
        const color = mark.attrs?.color ? String(mark.attrs.color) : undefined;
        content = (
          <mark key={mKey} data-color={color}>
            {content}
          </mark>
        );
        break;
      }
      case "link": {
        const href = String(mark.attrs?.href ?? "");
        const openable = Boolean(href) && (isInternalMarkdownHref(href) || isOpenableUrl(href));
        content = (
          <a
            key={mKey}
            href={href || undefined}
            rel="noopener noreferrer"
            onClick={(e) => {
              if (!openable) {
                e.preventDefault();
                return;
              }
              if (hasLinkModifier(e)) {
                e.preventDefault();
                e.stopPropagation();
                if (isInternalMarkdownHref(href)) {
                  ctx.onOpenInternalLink?.(href, e.altKey);
                } else {
                  const url = toOpenableUrl(href);
                  if (url) ctx.onOpenLink?.(url);
                }
                return;
              }
              // Plain click lets the host container handle click-to-edit / open card
              // without navigating the WebView away.
              e.preventDefault();
            }}
          >
            {content}
          </a>
        );
        break;
      }
      default:
        break;
    }
  }

  return <Fragment key={key}>{content}</Fragment>;
}

function renderMentionDate(
  node: JSONContent,
  key: string,
  ctx: RenderContext
): ReactNode {
  const attrs: MentionDateAttrs = {
    date: String(node.attrs?.date ?? ""),
    time: node.attrs?.time ? String(node.attrs.time) : null,
    reminder: Boolean(node.attrs?.reminder),
    dismissed: Boolean(node.attrs?.dismissed),
  };
  const isDismissed = attrs.reminder && Boolean(attrs.dismissed);
  const isDone = ctx.inCheckedTask || isDismissed;
  const fireAtMs = computeMentionDateFireMs(attrs);
  const isOverdue = attrs.reminder && !isDone && fireAtMs <= ctx.nowMs;
  const isUpcoming = attrs.reminder && !isDone && fireAtMs > ctx.nowMs;

  const stateClass = !attrs.reminder
    ? "is-plain"
    : isDone
      ? "is-done"
      : isOverdue
        ? "is-overdue"
        : isUpcoming
          ? "is-upcoming"
          : "is-plain";

  const Icon = !attrs.reminder
    ? Calendar
    : isDismissed
      ? BellOff
      : ctx.inCheckedTask
        ? BellCheck
        : Bell;

  return (
    <span key={key} className="quiet-mention-date-wrap">
      <span className={`quiet-mention-date ${stateClass}`}>
        <span className="quiet-mention-date-icon" aria-hidden="true">
          <Icon size={13} strokeWidth={1.75} />
        </span>
        {formatMentionDateLabel(attrs, ctx.dateFormat)}
      </span>
    </span>
  );
}

function renderChildren(
  nodes: JSONContent[] | undefined,
  keyPrefix: string,
  ctx: RenderContext
): ReactNode {
  if (!nodes || nodes.length === 0) return null;
  return nodes.map((child, idx) => renderNode(child, `${keyPrefix}-${idx}`, ctx));
}

function collectPlainText(nodes: JSONContent[] | undefined): string {
  if (!nodes) return "";
  let out = "";
  for (const n of nodes) {
    if (n.type === "text" && typeof n.text === "string") {
      out += n.text;
    } else if (n.content) {
      out += collectPlainText(n.content);
    }
  }
  return out;
}

function renderNode(node: JSONContent, key: string, ctx: RenderContext): ReactNode {
  switch (node.type) {
    case "doc":
      return renderChildren(node.content, key, ctx);

    case "paragraph": {
      const children = renderChildren(node.content, key, ctx);
      if (!children) return null;
      return <p key={key}>{children}</p>;
    }

    case "heading": {
      const level = Math.min(6, Math.max(1, Number(node.attrs?.level ?? 1)));
      const children = renderChildren(node.content, key, ctx);
      if (level === 1) return <h1 key={key}>{children}</h1>;
      if (level === 2) return <h2 key={key}>{children}</h2>;
      if (level === 3) return <h3 key={key}>{children}</h3>;
      if (level === 4) return <h4 key={key}>{children}</h4>;
      if (level === 5) return <h5 key={key}>{children}</h5>;
      return <h6 key={key}>{children}</h6>;
    }

    case "bulletList":
      return <ul key={key}>{renderChildren(node.content, key, ctx)}</ul>;

    case "orderedList": {
      const start =
        typeof node.attrs?.start === "number" && node.attrs.start !== 1
          ? node.attrs.start
          : undefined;
      return (
        <ol key={key} start={start}>
          {renderChildren(node.content, key, ctx)}
        </ol>
      );
    }

    case "listItem":
      return <li key={key}>{renderChildren(node.content, key, ctx)}</li>;

    case "taskList":
      return (
        <ul key={key} data-type="taskList">
          {renderChildren(node.content, key, ctx)}
        </ul>
      );

    case "taskItem": {
      const checked = Boolean(node.attrs?.checked);
      const childCtx: RenderContext = checked ? { ...ctx, inCheckedTask: true } : ctx;
      return (
        <li key={key} data-checked={checked ? "true" : "false"}>
          <label>
            <input type="checkbox" checked={checked} readOnly tabIndex={-1} aria-hidden="true" />
          </label>
          <div>{renderChildren(node.content, key, childCtx)}</div>
        </li>
      );
    }

    case "blockquote":
      return <blockquote key={key}>{renderChildren(node.content, key, ctx)}</blockquote>;

    case "callout": {
      const kind = normalizeCalloutKind(node.attrs?.kind);
      const { label, Icon } = CALLOUT_META[kind];
      return (
        <div key={key} className="quiet-callout" data-callout={kind}>
          <div className="quiet-callout-title">
            <Icon size={15} strokeWidth={1.75} aria-hidden="true" />
            <span>{label}</span>
          </div>
          <div className="quiet-callout-body">{renderChildren(node.content, key, ctx)}</div>
        </div>
      );
    }

    case "codeBlock": {
      const code = collectPlainText(node.content);
      return (
        <pre key={key}>
          <code>{code}</code>
        </pre>
      );
    }

    case "horizontalRule":
      return <hr key={key} />;

    case "table":
      return (
        <table key={key}>
          <tbody>{renderChildren(node.content, key, ctx)}</tbody>
        </table>
      );

    case "tableRow":
      return <tr key={key}>{renderChildren(node.content, key, ctx)}</tr>;

    case "tableHeader":
      return <th key={key}>{renderChildren(node.content, key, ctx)}</th>;

    case "tableCell":
      return <td key={key}>{renderChildren(node.content, key, ctx)}</td>;

    case "toggleBlock": {
      const open = Boolean(node.attrs?.open);
      const summaryNode = node.content?.find((c) => c.type === "toggleSummary");
      const contentNode = node.content?.find((c) => c.type === "toggleContent");
      return (
        <div key={key} className="quiet-toggle" data-open={open ? "true" : "false"}>
          <span className="quiet-toggle-btn" aria-hidden="true">
            <ChevronRight className="quiet-toggle-chevron" size={14} strokeWidth={2} />
          </span>
          <div className="quiet-toggle-inner">
            <div className="quiet-toggle-summary">
              {renderChildren(summaryNode?.content, `${key}-sum`, ctx)}
            </div>
            {open && contentNode && (
              <div className="quiet-toggle-content">
                {renderChildren(contentNode.content, `${key}-body`, ctx)}
              </div>
            )}
          </div>
        </div>
      );
    }

    case "attachment": {
      const name = String(node.attrs?.name ?? "Attachment");
      return (
        <div key={key} className="quiet-preview-chip">
          <Paperclip size={13} strokeWidth={1.75} aria-hidden="true" />
          <span>{name}</span>
        </div>
      );
    }

    case "mathBlock": {
      const latex = String(node.attrs?.latex ?? "").trim();
      if (!latex) return null;
      return (
        <pre key={key} className="quiet-preview-math">
          <code>{latex}</code>
        </pre>
      );
    }

    case "mermaidBlock":
      return (
        <div key={key} className="quiet-preview-chip">
          <span>Diagram</span>
        </div>
      );

    case "mathInline": {
      const latex = String(node.attrs?.latex ?? "").trim();
      return latex ? <code key={key}>{latex}</code> : null;
    }

    case "mentionDate":
      return renderMentionDate(node, key, ctx);

    case "hardBreak":
      return <br key={key} />;

    case "text":
      return renderTextWithMarks(node, key, ctx);

    case "image":
    case "viewBlock":
      // Standalone images are displayed in the card/entry media strip; view blocks are interactive.
      return null;

    default:
      return renderChildren(node.content, key, ctx);
  }
}

/**
 * Lightweight, zero-ProseMirror semantic Markdown preview that shares the exact
 * parser (`markdownToTiptap`) and CSS surface (`.quiet-prosemirror`) with `EditorCanvas`.
 */
export function MarkdownPreview({
  markdown,
  hideLeadingHeading = false,
  compact = false,
  dateFormat,
  onOpenLink,
  onOpenInternalLink,
  className,
}: MarkdownPreviewProps) {
  const ctxDateFormat = useEditorDateFormat();
  const activeDateFormat = dateFormat ?? ctxDateFormat;

  const doc = useMemo(() => {
    if (!markdown) return null;
    const effective = hideLeadingHeading ? splitLeadingHeading(markdown).body : markdown;
    if (!effective.trim()) return null;
    return markdownToTiptap(effective);
  }, [markdown, hideLeadingHeading]);

  if (!doc) return null;

  const ctx: RenderContext = {
    dateFormat: activeDateFormat,
    nowMs: Date.now(),
    inCheckedTask: false,
    onOpenLink,
    onOpenInternalLink,
  };

  const rootClass = [
    "quiet-editor-root",
    "quiet-editor-root--readonly",
    "quiet-preview-root",
    compact ? "quiet-preview-root--compact" : "",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={rootClass}>
      <div className="quiet-prosemirror">{renderNode(doc, "doc", ctx)}</div>
    </div>
  );
}
