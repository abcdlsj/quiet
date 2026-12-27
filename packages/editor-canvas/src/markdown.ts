import type { JSONContent } from "@tiptap/core";
import yaml from "js-yaml";
import { isInternalMarkdownHref, noteLinkId } from "./links";
import { formatMentionDateToken, parseMentionDateToken } from "./reminders";
import type { AssetUrlResolver } from "./types";

const defaultResolveAssetUrl: AssetUrlResolver = (src) => src;

export interface LeadingHeadingSplit {
  /** Leading ATX level-1 heading line (e.g. `"# Title"`), or `null` if absent. */
  heading: string | null;
  /** Remaining Markdown body with blank lines right after the leading H1 removed. */
  body: string;
}

/**
 * Splits an optional leading ATX level-1 heading (`# ...`) from a Markdown body.
 * Leading blank lines before the `# ` line are ignored; `##` (H2+) and `#tag`
 * without whitespace are never treated as a document title heading.
 */
export function splitLeadingHeading(markdown: string): LeadingHeadingSplit {
  const normalized = markdown.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  let i = 0;
  while (i < lines.length && lines[i].trim() === "") {
    i += 1;
  }
  if (i >= lines.length) {
    return { heading: null, body: normalized };
  }
  const firstLine = lines[i].trim();
  if (!/^#\s+.+$/.test(firstLine)) {
    return { heading: null, body: normalized };
  }
  i += 1;
  while (i < lines.length && lines[i].trim() === "") {
    i += 1;
  }
  return {
    heading: firstLine,
    body: lines.slice(i).join("\n"),
  };
}

/**
 * Reattaches a previously split leading ATX H1 heading to an edited body so
 * saving never removes the document's original `# Title` from disk.
 */
export function joinLeadingHeading(heading: string | null, body: string): string {
  if (!heading) return body;
  const trimmedBody = body.replace(/^\n+/, "");
  if (!trimmedBody.trim()) {
    return `${heading}\n`;
  }
  const normalizedBody = trimmedBody.endsWith("\n") ? trimmedBody : `${trimmedBody}\n`;
  return `${heading}\n\n${normalizedBody}`;
}

/**
 * Parses clean human/Agent Markdown into Tiptap v3 ProseMirror JSONContent.
 * Preserves headings, lists, task lists, blockquotes, fenced code, GFM tables,
 * images (with canonical asset src), inline marks, and ```view blocks.
 */
export function markdownToTiptap(
  markdown: string,
  resolveAssetUrl: AssetUrlResolver = defaultResolveAssetUrl
): JSONContent {
  const normalized = markdown.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  const blocks = parseBlocks(lines, resolveAssetUrl);

  return {
    type: "doc",
    content: blocks.length > 0 ? blocks : [{ type: "paragraph" }],
  };
}

function parseBlocks(
  lines: string[],
  resolveAssetUrl: AssetUrlResolver
): JSONContent[] {
  const nodes: JSONContent[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code block or declarative ```view block
    const fenceMatch = /^(`{3,})(.*)$/.exec(trimmed);
    if (fenceMatch) {
      const fence = fenceMatch[1];
      const info = fenceMatch[2].trim();
      const bodyLines: string[] = [];
      i += 1;
      while (i < lines.length && lines[i].trim() !== fence) {
        bodyLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;

      if (info.toLowerCase() === "view") {
        nodes.push({
          type: "viewBlock",
          attrs: {
            rawYaml: bodyLines.join("\n"),
          },
        });
      } else if (info.toLowerCase() === "mermaid") {
        nodes.push({
          type: "mermaidBlock",
          attrs: {
            code: bodyLines.join("\n"),
          },
        });
      } else {
        const codeText = bodyLines.join("\n");
        nodes.push({
          type: "codeBlock",
          attrs: info ? { language: info } : {},
          content: codeText ? [{ type: "text", text: codeText }] : [],
        });
      }
      continue;
    }

    // Display math block (`$$ ... $$` single-line or multi-line fenced `$$`)
    if (trimmed.startsWith("$$")) {
      const singleLine = /^\$\$(.+?)\$\$\s*$/.exec(trimmed);
      if (singleLine && !singleLine[1].includes("$$")) {
        nodes.push({
          type: "mathBlock",
          attrs: { latex: singleLine[1].trim() },
        });
        i += 1;
        continue;
      }
      if (trimmed === "$$") {
        const mathLines: string[] = [];
        i += 1;
        while (i < lines.length && lines[i].trim() !== "$$") {
          mathLines.push(lines[i]);
          i += 1;
        }
        if (i < lines.length) i += 1;
        nodes.push({
          type: "mathBlock",
          attrs: { latex: mathLines.join("\n") },
        });
        continue;
      }
    }

    // Collapsible toggle block (`<details><summary>...</summary>...</details>`)
    const detailsOpenMatch = /^<details(?:\s+open(?:="[^"]*")?)?\s*>(.*)$/i.exec(trimmed);
    if (detailsOpenMatch) {
      const hasOpenAttr = /^<details\s+open/i.test(trimmed);
      const innerRawLines: string[] = [];
      const afterOpen = detailsOpenMatch[1];
      let depth = 1;

      const closeIdxSameLine = afterOpen.toLowerCase().indexOf("</details>");
      if (closeIdxSameLine !== -1) {
        innerRawLines.push(afterOpen.slice(0, closeIdxSameLine));
        i += 1;
      } else {
        if (afterOpen.trim()) {
          innerRawLines.push(afterOpen);
        }
        i += 1;
        while (i < lines.length && depth > 0) {
          const curLine = lines[i];
          const curLow = curLine.trim().toLowerCase();
          if (/^<details(?:\s|>)/i.test(curLow) && !curLow.includes("</details>")) {
            depth += 1;
            innerRawLines.push(curLine);
          } else if (curLow === "</details>") {
            depth -= 1;
            if (depth > 0) {
              innerRawLines.push(curLine);
            }
          } else if (curLow.endsWith("</details>") && depth === 1) {
            const beforeClose = curLine.slice(0, curLine.toLowerCase().lastIndexOf("</details>"));
            if (beforeClose.trim()) {
              innerRawLines.push(beforeClose);
            }
            depth = 0;
          } else {
            innerRawLines.push(curLine);
          }
          i += 1;
        }
      }

      let summaryText = "";
      const bodyLines: string[] = [];
      let foundSummary = false;
      for (const rawLine of innerRawLines) {
        if (!foundSummary) {
          const sumMatch = /^\s*<summary>([\s\S]*?)<\/summary>(.*)$/i.exec(rawLine);
          if (sumMatch) {
            summaryText = sumMatch[1].trim();
            foundSummary = true;
            if (sumMatch[2].trim()) {
              bodyLines.push(sumMatch[2].trim());
            }
            continue;
          }
        }
        bodyLines.push(rawLine);
      }

      const summaryInline = summaryText ? parseInline(summaryText) : [];
      const innerBlocks = parseBlocks(bodyLines, resolveAssetUrl);
      nodes.push({
        type: "toggleBlock",
        attrs: { open: hasOpenAttr },
        content: [
          {
            type: "toggleSummary",
            content: summaryInline.length > 0 ? summaryInline : undefined,
          },
          {
            type: "toggleContent",
            content: innerBlocks.length > 0 ? innerBlocks : [{ type: "paragraph" }],
          },
        ],
      });
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      nodes.push({ type: "horizontalRule" });
      i += 1;
      continue;
    }

    // Heading (# .. ######)
    const headingMatch = /^(#{1,6})\s+(.*)$/.exec(trimmed);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const content = parseInline(headingMatch[2]);
      nodes.push({
        type: "heading",
        attrs: { level },
        content: content.length > 0 ? content : undefined,
      });
      i += 1;
      continue;
    }

    // Standalone image block `![alt](src)` / `![alt](src "right 50%")`
    const imgMatch = matchImageBlockLine(trimmed);
    if (imgMatch) {
      const { alt, src: canonicalSrc, title } = imgMatch;
      const layout = parseImageLayout(title);
      nodes.push({
        type: "image",
        attrs: {
          src: resolveAssetUrl(canonicalSrc),
          canonicalSrc,
          alt,
          ...(layout
            ? { align: layout.align, width: layout.width }
            : title
              ? { title }
              : {}),
        },
      });
      i += 1;
      continue;
    }

    // Standalone workspace attachment block `[name](assets/... "optional size")`
    const attachmentMatch = matchAttachmentBlockLine(trimmed);
    if (attachmentMatch) {
      nodes.push({
        type: "attachment",
        attrs: attachmentMatch,
      });
      i += 1;
      continue;
    }

    // GFM Table: header line with `|` followed by separator `| --- |`
    if (
      line.includes("|") &&
      i + 1 < lines.length &&
      isTableSeparatorLine(lines[i + 1])
    ) {
      const headerCells = splitTableRow(line);
      i += 2;
      const dataRows: string[][] = [];
      while (
        i < lines.length &&
        lines[i].trim() &&
        lines[i].includes("|") &&
        !lines[i].trim().startsWith("```")
      ) {
        dataRows.push(splitTableRow(lines[i]));
        i += 1;
      }

      const tableRows: JSONContent[] = [
        {
          type: "tableRow",
          content: headerCells.map((cell) => ({
            type: "tableHeader",
            content: [
              {
                type: "paragraph",
                content: cell ? parseInline(cell) : undefined,
              },
            ],
          })),
        },
        ...dataRows.map((row) => {
          const normalizedRow = headerCells.map((_, idx) => row[idx] ?? "");
          return {
            type: "tableRow",
            content: normalizedRow.map((cell) => ({
              type: "tableCell",
              content: [
                {
                  type: "paragraph",
                  content: cell ? parseInline(cell) : undefined,
                },
              ],
            })),
          };
        }),
      ];

      nodes.push({ type: "table", content: tableRows });
      continue;
    }

    // Blockquote
    if (trimmed.startsWith(">")) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i += 1;
      }
      // GitHub alert (`> [!NOTE]` alone on the first quote line) -> callout.
      const marker = matchCalloutMarker(quoteLines[0]);
      if (marker) {
        const inner = parseBlocks(quoteLines.slice(1), resolveAssetUrl);
        nodes.push({
          type: "callout",
          attrs: { kind: marker.kind, marker: marker.marker },
          content: inner.length > 0 ? inner : [{ type: "paragraph" }],
        });
        continue;
      }
      const inner = parseBlocks(quoteLines, resolveAssetUrl);
      nodes.push({
        type: "blockquote",
        content: inner.length > 0 ? inner : [{ type: "paragraph" }],
      });
      continue;
    }

    // Task list / Bullet list / Ordered list (with nested indentation)
    if (isListLine(line)) {
      const { node, nextIndex } = parseList(lines, i, resolveAssetUrl);
      nodes.push(node);
      i = nextIndex;
      continue;
    }

    // Paragraph (consume consecutive plain lines)
    const paraLines: string[] = [];
    while (i < lines.length) {
      const cur = lines[i];
      const curTrimmed = cur.trim();
      if (
        !curTrimmed ||
        /^(`{3,})/.test(curTrimmed) ||
        /^(-{3,}|\*{3,}|_{3,})$/.test(curTrimmed) ||
        /^(#{1,6})\s+/.test(curTrimmed) ||
        matchImageBlockLine(curTrimmed) !== null ||
        matchAttachmentBlockLine(curTrimmed) !== null ||
        /^<details(?:\s|>)/i.test(curTrimmed) ||
        curTrimmed.startsWith(">") ||
        isListLine(cur) ||
        (cur.includes("|") &&
          i + 1 < lines.length &&
          isTableSeparatorLine(lines[i + 1]))
      ) {
        break;
      }
      paraLines.push(cur);
      i += 1;
    }

    const inlineNodes: JSONContent[] = [];
    paraLines.forEach((pLine, idx) => {
      if (idx > 0) {
        inlineNodes.push({ type: "hardBreak" });
      }
      inlineNodes.push(...parseInline(pLine));
    });

    nodes.push({
      type: "paragraph",
      content: inlineNodes.length > 0 ? inlineNodes : undefined,
    });
  }

  return nodes;
}

/**
 * Matches a standalone image line. An optional CommonMark title
 * (`![alt](src "title")`) is split off; without one the whole destination is
 * kept verbatim so legacy paths containing spaces still round-trip.
 */
function matchImageBlockLine(
  trimmed: string
): { alt: string; src: string; title: string | null } | null {
  const titled = /^!\[([^\]]*)\]\((\S+)\s+"([^"]*)"\s*\)$/.exec(trimmed);
  if (titled) return { alt: titled[1], src: titled[2], title: titled[3] };
  const plain = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(trimmed);
  if (!plain) return null;
  return { alt: plain[1], src: plain[2].trim(), title: null };
}

export type ImageAlign = "center" | "left" | "right";
export const IMAGE_WIDTHS = [33, 50, 100] as const;

export interface ImageLayout {
  align: ImageAlign;
  /** Percent of the text column, or `null` for the image's natural size. */
  width: number | null;
}

/**
 * Reads Quiet's image layout from a Markdown image title such as
 * `"right 50%"` or `"center 33%"`. Any other title is an ordinary title and
 * returns `null`, so user titles are never swallowed.
 */
export function parseImageLayout(title: string | null | undefined): ImageLayout | null {
  const tokens = (title ?? "").trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0 || tokens.length > 2) return null;
  let align: ImageAlign | null = null;
  let width: number | null = null;
  for (const token of tokens) {
    if ((token === "left" || token === "right" || token === "center") && !align) {
      align = token;
      continue;
    }
    const pct = /^(\d{1,3})%$/.exec(token);
    if (pct && width === null) {
      const n = Number(pct[1]);
      if (n < 10 || n > 100) return null;
      width = n;
      continue;
    }
    return null;
  }
  return normalizeImageLayout({ align: align ?? "center", width });
}

/** Floated images always carry a width; a full-width image cannot float. */
export function normalizeImageLayout(layout: ImageLayout): ImageLayout {
  let { align, width } = layout;
  if (width !== null) width = Math.round(Math.min(100, Math.max(10, width)));
  if (align !== "center" && (width === null || width >= 100)) {
    width = width === null ? 50 : 100;
    if (width === 100) align = "center";
  }
  return { align, width };
}

function serializeImage(attrs: Record<string, unknown> | undefined): string {
  const alt = String(attrs?.alt ?? "");
  const src = String(
    attrs?.canonicalSrc || normalizeCanonicalAssetSrc(String(attrs?.src ?? ""))
  );
  const rawAlign = attrs?.align;
  const align: ImageAlign =
    rawAlign === "left" || rawAlign === "right" ? rawAlign : "center";
  const rawWidth = Number(attrs?.width);
  const width = Number.isFinite(rawWidth) && rawWidth > 0 ? rawWidth : null;
  const layout = normalizeImageLayout({ align, width });
  let title = "";
  if (layout.align !== "center" || layout.width !== null) {
    title = layout.width === null ? layout.align : `${layout.align} ${layout.width}%`;
  } else if (attrs?.title) {
    title = String(attrs.title).replace(/["\r\n]/g, "").trim();
  }
  // A title needs a whitespace-free destination to stay unambiguous.
  if (title && !/\s/.test(src)) return `![${alt}](${src} "${title}")`;
  return `![${alt}](${src})`;
}

/** Matches a standalone workspace attachment line `[file.pdf](assets/xx/hash.pdf "1.2 MB")`. */
function matchAttachmentBlockLine(
  trimmed: string
): { src: string; name: string; size: string; ext: string } | null {
  const m = /^\[([^\]]+)\]\((assets\/[^)\s]+)(?:\s+"([^"]*)")?\)$/.exec(trimmed);
  if (!m) return null;
  const name = m[1].trim();
  const src = m[2].trim();
  const size = (m[3] ?? "").trim();
  const extMatch = /\.([A-Za-z0-9]{1,8})$/.exec(name) ?? /\.([A-Za-z0-9]{1,8})$/.exec(src);
  const ext = extMatch ? extMatch[1].toLowerCase() : "";
  return { src, name, size, ext };
}

/** GitHub alert types, in GitHub's documented order. */
export const CALLOUT_KINDS = ["note", "tip", "important", "warning", "caution"] as const;
export type CalloutKind = (typeof CALLOUT_KINDS)[number];

/**
 * Matches a GitHub alert marker line (`[!NOTE]`, case-insensitive, nothing else
 * on the line). `marker` keeps the spelling as written so a lower-case
 * `[!note]` round-trips byte for byte.
 */
export function matchCalloutMarker(
  line: string | undefined
): { kind: CalloutKind; marker: string } | null {
  const match = /^\[!([A-Za-z]+)\]$/.exec((line ?? "").trim());
  if (!match) return null;
  const kind = match[1].toLowerCase() as CalloutKind;
  return CALLOUT_KINDS.includes(kind) ? { kind, marker: match[1] } : null;
}

function calloutMarkerFor(attrs: Record<string, unknown> | undefined): string {
  const kind = String(attrs?.kind ?? "note").toLowerCase();
  const safeKind = (CALLOUT_KINDS as readonly string[]).includes(kind) ? kind : "note";
  const marker = String(attrs?.marker ?? "");
  return marker.toLowerCase() === safeKind ? marker : safeKind.toUpperCase();
}

type ListKind = "taskList" | "bulletList" | "orderedList";

interface ParsedListLine {
  indent: number;
  kind: ListKind;
  checked?: boolean;
  content: string;
}

function matchListLine(line: string): ParsedListLine | null {
  const indentMatch = /^(\s*)/.exec(line);
  const indent = indentMatch ? indentMatch[1].replace(/\t/g, "  ").length : 0;
  const rest = line.slice(indentMatch ? indentMatch[1].length : 0);

  const taskMatch = /^[-*+]\s+\[([ xX])\]\s+(.*)$/.exec(rest);
  if (taskMatch) {
    return {
      indent,
      kind: "taskList",
      checked: taskMatch[1].toLowerCase() === "x",
      content: taskMatch[2],
    };
  }

  const bulletMatch = /^[-*+]\s+(.*)$/.exec(rest);
  if (bulletMatch) {
    return { indent, kind: "bulletList", content: bulletMatch[1] };
  }

  const orderedMatch = /^\d+\.\s+(.*)$/.exec(rest);
  if (orderedMatch) {
    return { indent, kind: "orderedList", content: orderedMatch[1] };
  }

  return null;
}

function isListLine(line: string): boolean {
  return matchListLine(line) !== null;
}

function parseList(
  lines: string[],
  startIndex: number,
  resolveAssetUrl: AssetUrlResolver
): { node: JSONContent; nextIndex: number } {
  const first = matchListLine(lines[startIndex])!;
  const baseIndent = first.indent;
  const listKind = first.kind;
  const items: JSONContent[] = [];
  let i = startIndex;

  while (i < lines.length) {
    const matched = matchListLine(lines[i]);
    if (!matched || matched.indent < baseIndent || (matched.indent === baseIndent && matched.kind !== listKind)) {
      break;
    }

    if (matched.indent > baseIndent) {
      // Attach indented sub-list to previous item
      const sub = parseList(lines, i, resolveAssetUrl);
      const lastItem = items[items.length - 1];
      if (lastItem) {
        lastItem.content = [...(lastItem.content ?? []), sub.node];
      }
      i = sub.nextIndex;
      continue;
    }

    const inline = parseInline(matched.content);
    const itemContent: JSONContent[] = [
      {
        type: "paragraph",
        content: inline.length > 0 ? inline : undefined,
      },
    ];

    i += 1;
    // Consume any immediately nested list lines
    while (i < lines.length) {
      const nextMatch = matchListLine(lines[i]);
      if (nextMatch && nextMatch.indent > baseIndent) {
        const sub = parseList(lines, i, resolveAssetUrl);
        itemContent.push(sub.node);
        i = sub.nextIndex;
      } else {
        break;
      }
    }

    if (listKind === "taskList") {
      items.push({
        type: "taskItem",
        attrs: { checked: Boolean(matched.checked) },
        content: itemContent,
      });
    } else {
      items.push({
        type: "listItem",
        content: itemContent,
      });
    }
  }

  return {
    node: { type: listKind, content: items },
    nextIndex: i,
  };
}

function isTableSeparatorLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes("|") && !trimmed.includes("-")) return false;
  const stripped = trimmed.replace(/^\|/, "").replace(/\|$/, "");
  const cells = stripped.split("|").map((c) => c.trim());
  return (
    cells.length >= 1 &&
    cells.every((cell) => /^:?-{3,}:?$/.test(cell))
  );
}

function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
  if (trimmed.endsWith("|") && !trimmed.endsWith("\\|")) {
    trimmed = trimmed.slice(0, -1);
  }

  const cells: string[] = [];
  let cur = "";
  let inCode = false;

  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    if (ch === "\\" && i + 1 < trimmed.length && trimmed[i + 1] === "|") {
      cur += "|";
      i += 1;
      continue;
    }
    if (ch === "`") {
      inCode = !inCode;
      cur += ch;
      continue;
    }
    if (ch === "|" && !inCode) {
      cells.push(cur.trim());
      cur = "";
      continue;
    }
    cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

type InlineMark = NonNullable<JSONContent["marks"]>[number];

const INLINE_MARK_PRIORITY = ["link", "highlight", "strike", "bold", "italic", "code"] as const;

// CommonMark §2.4 escapable ASCII punctuation characters.
const ASCII_PUNCTUATION_RE = /^[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]$/;
const ESCAPED_ASCII_PUNCTUATION_RE = /\\([!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~])/g;

function isAsciiPunctuation(ch: string): boolean {
  return ASCII_PUNCTUATION_RE.test(ch);
}

function unescapeAsciiPunctuation(text: string): string {
  return text.replace(ESCAPED_ASCII_PUNCTUATION_RE, "$1");
}

function hasMark(marks: InlineMark[], type: string): boolean {
  return marks.some((m) => m.type === type);
}

function addMark(marks: InlineMark[], mark: InlineMark): InlineMark[] {
  return hasMark(marks, mark.type) ? marks : [...marks, mark];
}

export const HIGHLIGHT_COLORS = ["amber", "green", "blue", "purple", "rose"] as const;
export type HighlightColor = (typeof HIGHLIGHT_COLORS)[number];

export function normalizeHighlightColor(value: unknown): HighlightColor | null {
  const color = String(value ?? "").trim().toLowerCase();
  return (HIGHLIGHT_COLORS as readonly string[]).includes(color)
    ? (color as HighlightColor)
    : null;
}

function sameMark(a: InlineMark, b: InlineMark): boolean {
  if (a.type !== b.type) return false;
  if (a.type === "link") {
    return (
      String(a.attrs?.href ?? "") === String(b.attrs?.href ?? "") &&
      String(a.attrs?.wikiTarget ?? "") === String(b.attrs?.wikiTarget ?? "")
    );
  }
  if (a.type === "highlight") {
    return String(a.attrs?.color ?? "") === String(b.attrs?.color ?? "");
  }
  return true;
}

function sameMarkSet(a?: InlineMark[], b?: InlineMark[]): boolean {
  const listA = a ?? [];
  const listB = b ?? [];
  if (listA.length !== listB.length) return false;
  return listA.every((markA) => listB.some((markB) => sameMark(markA, markB)));
}

function pushTextNode(out: JSONContent[], text: string, marks: InlineMark[]): void {
  if (!text) return;
  const prev = out[out.length - 1];
  if (prev && prev.type === "text" && sameMarkSet(prev.marks, marks)) {
    prev.text = `${prev.text ?? ""}${text}`;
    return;
  }
  out.push(marks.length > 0 ? { type: "text", text, marks } : { type: "text", text });
}

function countRun(text: string, start: number, ch: string): number {
  let i = start;
  while (i < text.length && text[i] === ch) {
    i += 1;
  }
  return i - start;
}

/**
 * Converts a wiki-link target (e.g. `页面名`, `Archive/Shopee`, `pages/Shopee.md`)
 * into a workspace-relative Markdown href that `isInternalMarkdownHref` and
 * `handleOpenInternalLink` recognize.
 */
export function wikiTargetToHref(target: string): string {
  const clean = target.trim().replace(/^\/+/, "");
  const withExt = /\.(md|markdown)$/i.test(clean) ? clean : `${clean}.md`;
  if (withExt.startsWith("pages/") || withExt.startsWith("thread/")) {
    return withExt;
  }
  return `pages/${withExt}`;
}

/**
 * Parses the inner text of a `[[Target]]` or `[[Target|Alias]]` wiki-link.
 * Returns `null` for empty/whitespace-only targets or disallowed bracket/newline characters.
 */
export function parseWikiLinkContent(
  rawInner: string
): { target: string; label: string; href: string } | null {
  if (!rawInner || rawInner.includes("\n") || rawInner.includes("[") || rawInner.includes("]")) {
    return null;
  }
  const pipeIndex = rawInner.indexOf("|");
  const rawTarget = pipeIndex === -1 ? rawInner : rawInner.slice(0, pipeIndex);
  const rawAlias = pipeIndex === -1 ? "" : rawInner.slice(pipeIndex + 1);
  const target = rawTarget.trim();
  if (!target) return null;
  const label = rawAlias.trim() || target;
  return {
    target,
    label,
    href: wikiTargetToHref(target),
  };
}

/**
 * Matches a wiki-link `[[Target]]` or `[[Target|Alias]]` at `start`.
 */
function parseWikiLinkAt(
  text: string,
  start: number
): { target: string; label: string; href: string; endIndex: number } | null {
  if (!text.startsWith("[[", start)) return null;
  const close = text.indexOf("]]", start + 2);
  if (close === -1) return null;
  const parsed = parseWikiLinkContent(text.slice(start + 2, close));
  if (!parsed) return null;
  return {
    ...parsed,
    endIndex: close + 2,
  };
}

/**
 * Matches a Markdown inline link `[label](href)` or `[label](<href>)` at `start`.
 * Supports nested brackets in `label`, backtick spans in `label`, and balanced
 * parentheses in `href`.
 */
function parseLinkAt(
  text: string,
  start: number
): { label: string; href: string; endIndex: number } | null {
  if (text[start] !== "[") return null;

  let i = start + 1;
  let bracketDepth = 1;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "\\" && i + 1 < text.length) {
      i += 2;
      continue;
    }
    if (ch === "`") {
      const closeTick = text.indexOf("`", i + 1);
      if (closeTick !== -1) {
        i = closeTick + 1;
        continue;
      }
    }
    if (ch === "[") {
      bracketDepth += 1;
    } else if (ch === "]") {
      bracketDepth -= 1;
      if (bracketDepth === 0) break;
    }
    i += 1;
  }

  if (bracketDepth !== 0 || i >= text.length) return null;
  const label = text.slice(start + 1, i);
  if (!label || text[i + 1] !== "(") return null;

  const destStart = i + 2;
  if (destStart >= text.length) return null;

  if (text[destStart] === "<") {
    const gt = text.indexOf(">", destStart + 1);
    if (gt <= destStart + 1 || text[gt + 1] !== ")") return null;
    const rawHref = text.slice(destStart + 1, gt);
    if (!rawHref || rawHref.includes("\n")) return null;
    return { label, href: unescapeAsciiPunctuation(rawHref), endIndex: gt + 2 };
  }

  let k = destStart;
  let parenDepth = 1;
  while (k < text.length) {
    const ch = text[k];
    if (ch === "\\" && k + 1 < text.length && isAsciiPunctuation(text[k + 1])) {
      k += 2;
      continue;
    }
    if (ch === "\n") return null;
    if (ch === "(") {
      parenDepth += 1;
    } else if (ch === ")") {
      parenDepth -= 1;
      if (parenDepth === 0) break;
    }
    k += 1;
  }

  if (parenDepth !== 0) return null;
  const rawHref = text.slice(destStart, k);
  if (!rawHref) return null;

  return { label, href: unescapeAsciiPunctuation(rawHref), endIndex: k + 1 };
}

/**
 * Finds the closing index of an inline delimiter (`***`, `**`, `*`, `~~`, `==`)
 * starting at `from`, skipping over code spans and complete inline links so
 * delimiters inside code or URLs never prematurely close an outer mark.
 */
function findClosingDelimiter(
  text: string,
  from: number,
  delim: "***" | "**" | "*" | "~~" | "==",
  requireBalancedSingle = false
): number {
  let i = from;
  let singleStarParity = 0;
  let doubleStarParity = 0;

  while (i < text.length) {
    const ch = text[i];

    if (ch === "\\" && i + 1 < text.length && isAsciiPunctuation(text[i + 1])) {
      i += 2;
      continue;
    }

    if (ch === "`") {
      const closeTick = text.indexOf("`", i + 1);
      if (closeTick !== -1) {
        i = closeTick + 1;
        continue;
      }
    }

    if (ch === "[") {
      const link = parseLinkAt(text, i);
      if (link) {
        i = link.endIndex;
        continue;
      }
      const wiki = parseWikiLinkAt(text, i);
      if (wiki) {
        i = wiki.endIndex;
        continue;
      }
    }

    if (delim === "~~" || delim === "==") {
      if (text.startsWith(delim, i) && i > from && !/\s/.test(text[i - 1])) {
        return i;
      }
      i += 1;
      continue;
    }

    if (ch === "*") {
      const runLen = countRun(text, i, "*");

      if (delim === "***") {
        if (runLen === 3 && i > from && !/\s/.test(text[i - 1])) {
          return i;
        }
        i += runLen;
        continue;
      }

      if (delim === "**") {
        if (runLen === 1) {
          const prevNonWs = i > from && !/\s/.test(text[i - 1]);
          const nextNonWs = i + 1 < text.length && !/\s/.test(text[i + 1]);
          if (singleStarParity === 0 && nextNonWs) {
            singleStarParity = 1;
          } else if (singleStarParity === 1 && prevNonWs) {
            singleStarParity = 0;
          }
          i += 1;
          continue;
        }
        if (runLen === 2) {
          if (
            i > from &&
            !/\s/.test(text[i - 1]) &&
            (!requireBalancedSingle || singleStarParity === 0)
          ) {
            return i;
          }
          i += 2;
          continue;
        }
        if (runLen === 3 && i > from && !/\s/.test(text[i - 1])) {
          if (singleStarParity === 1) {
            return i + 1;
          }
          return i;
        }
        i += runLen;
        continue;
      }

      // delim === "*"
      if (runLen === 1) {
        if (i > from && !/\s/.test(text[i - 1])) {
          return i;
        }
        i += 1;
        continue;
      }
      if (runLen === 2) {
        doubleStarParity ^= 1;
        i += 2;
        continue;
      }
      if (runLen === 3 && i > from && !/\s/.test(text[i - 1])) {
        if (doubleStarParity === 1) {
          return i + 2;
        }
        return i;
      }
      i += runLen;
      continue;
    }

    i += 1;
  }

  return -1;
}

/** A copy from Quiet is one complete Markdown link, never arbitrary Markdown or a URL. */
export function parseNoteLink(text: string): { href: string; label: string } | null {
  if (!text.startsWith("[") || !text.endsWith(")") || !text.includes("#quiet=")) return null;
  const link = parseLinkAt(text, 0);
  if (!link || link.endIndex !== text.length || !noteLinkId(link.href) || /[\r\n]/.test(link.label)) {
    return null;
  }
  return { href: link.href, label: unescapeAsciiPunctuation(link.label) };
}

/**
 * Parses inline Markdown syntax (bold, italic, strike, code, highlight, link),
 * including arbitrary nested combinations such as `[**bold link**](url)` or
 * `**[bold link](url)**`, into Tiptap text nodes with combined marks.
 */
function parseInline(text: string, activeMarks: InlineMark[] = []): JSONContent[] {
  const result: JSONContent[] = [];
  let i = 0;

  while (i < text.length) {
    const ch = text[i];

    // CommonMark backslash escape for ASCII punctuation (e.g. `\<`, `\.`, `\+`, `\*`)
    if (ch === "\\" && i + 1 < text.length && isAsciiPunctuation(text[i + 1])) {
      pushTextNode(result, text[i + 1], activeMarks);
      i += 2;
      continue;
    }

    // Inline code span (atomic: never recursively parse inside backticks)
    if (ch === "`") {
      const closeTick = text.indexOf("`", i + 1);
      if (closeTick > i + 1) {
        pushTextNode(result, text.slice(i + 1, closeTick), addMark(activeMarks, { type: "code" }));
        i = closeTick + 1;
        continue;
      }
      pushTextNode(result, "`", activeMarks);
      i += 1;
      continue;
    }

    // Inline date/reminder token `@(YYYY-MM-DD [HH:mm] [!])`
    if (ch === "@" && text.startsWith("@(", i)) {
      const closeParen = text.indexOf(")", i + 2);
      if (closeParen !== -1) {
        const candidate = text.slice(i, closeParen + 1);
        const parsedDate = parseMentionDateToken(candidate);
        if (parsedDate) {
          result.push({
            type: "mentionDate",
            attrs: parsedDate,
          });
          i = closeParen + 1;
          continue;
        }
      }
    }

    // Inline link `[label](href)` or wiki-link `[[Target]]` / `[[Target|Alias]]`
    if (ch === "[" && !hasMark(activeMarks, "link")) {
      const link = parseLinkAt(text, i);
      if (link) {
        const inner = parseInline(
          link.label,
          addMark(activeMarks, { type: "link", attrs: { href: link.href } })
        );
        for (const node of inner) {
          if (node.type === "text") {
            pushTextNode(result, node.text ?? "", node.marks ?? []);
          } else {
            result.push(node);
          }
        }
        i = link.endIndex;
        continue;
      }

      const wiki = parseWikiLinkAt(text, i);
      if (wiki) {
        pushTextNode(
          result,
          wiki.label,
          addMark(activeMarks, {
            type: "link",
            attrs: { href: wiki.href, wikiTarget: wiki.target },
          })
        );
        i = wiki.endIndex;
        continue;
      }
    }

    // Strikethrough `~~...~~`
    if (
      ch === "~" &&
      text.startsWith("~~", i) &&
      !hasMark(activeMarks, "strike") &&
      i + 2 < text.length &&
      !/\s/.test(text[i + 2])
    ) {
      const close = findClosingDelimiter(text, i + 2, "~~");
      if (close !== -1) {
        const inner = parseInline(text.slice(i + 2, close), addMark(activeMarks, { type: "strike" }));
        for (const node of inner) {
          if (node.type === "text") {
            pushTextNode(result, node.text ?? "", node.marks ?? []);
          } else {
            result.push(node);
          }
        }
        i = close + 2;
        continue;
      }
    }

    // Multi-color HTML highlight `<mark data-color="...">...</mark>` or `<mark>...</mark>`
    if (ch === "<" && !hasMark(activeMarks, "highlight")) {
      const openMark = /^<mark(?:\s+data-color=["']([a-zA-Z]+)["'])?\s*>/i.exec(text.slice(i));
      if (openMark) {
        const contentStart = i + openMark[0].length;
        const closeMarkIdx = text.toLowerCase().indexOf("</mark>", contentStart);
        if (closeMarkIdx !== -1) {
          const color = normalizeHighlightColor(openMark[1]);
          const highlightMark: InlineMark = color
            ? { type: "highlight", attrs: { color } }
            : { type: "highlight" };
          const inner = parseInline(
            text.slice(contentStart, closeMarkIdx),
            addMark(activeMarks, highlightMark)
          );
          for (const node of inner) {
            if (node.type === "text") {
              pushTextNode(result, node.text ?? "", node.marks ?? []);
            } else {
              result.push(node);
            }
          }
          i = closeMarkIdx + "</mark>".length;
          continue;
        }
      }
    }

    // Inline LaTeX math `$...$` (Pandoc-strict: no space after opening `$`,
    // no space before closing `$`, closing `$` not followed by a digit so
    // currency like `$10 and $20` stays plain text).
    if (
      ch === "$" &&
      text[i + 1] !== "$" &&
      i + 1 < text.length &&
      !/\s/.test(text[i + 1])
    ) {
      let close = -1;
      for (let j = i + 1; j < text.length; j += 1) {
        if (text[j] === "\\") {
          j += 1;
          continue;
        }
        if (text[j] === "$" && text[j + 1] !== "$") {
          if (j > i + 1 && !/\s/.test(text[j - 1]) && !/[0-9]/.test(text[j + 1] ?? "")) {
            close = j;
          }
          break;
        }
      }
      if (close !== -1) {
        const latex = text.slice(i + 1, close);
        result.push({
          type: "mathInline",
          attrs: { latex },
        });
        i = close + 1;
        continue;
      }
    }

    // Highlight `==...==`
    if (
      ch === "=" &&
      text.startsWith("==", i) &&
      !hasMark(activeMarks, "highlight") &&
      i + 2 < text.length &&
      !/\s/.test(text[i + 2])
    ) {
      const close = findClosingDelimiter(text, i + 2, "==");
      if (close !== -1) {
        const inner = parseInline(
          text.slice(i + 2, close),
          addMark(activeMarks, { type: "highlight" })
        );
        for (const node of inner) {
          if (node.type === "text") {
            pushTextNode(result, node.text ?? "", node.marks ?? []);
          } else {
            result.push(node);
          }
        }
        i = close + 2;
        continue;
      }
    }

    // Emphasis / Strong (`***`, `**`, `*`)
    if (ch === "*") {
      const runLen = countRun(text, i, "*");
      const canOpen = i + runLen < text.length && !/\s/.test(text[i + runLen]);

      if (runLen === 3 && canOpen) {
        if (!hasMark(activeMarks, "bold") && !hasMark(activeMarks, "italic")) {
          const closeTriple = findClosingDelimiter(text, i + 3, "***");
          if (closeTriple !== -1) {
            const nextMarks = addMark(addMark(activeMarks, { type: "bold" }), { type: "italic" });
            const inner = parseInline(text.slice(i + 3, closeTriple), nextMarks);
            for (const node of inner) {
              if (node.type === "text") {
                pushTextNode(result, node.text ?? "", node.marks ?? []);
              } else {
                result.push(node);
              }
            }
            i = closeTriple + 3;
            continue;
          }
        }
        if (!hasMark(activeMarks, "bold")) {
          const closeBold = findClosingDelimiter(text, i + 2, "**", true);
          if (closeBold !== -1) {
            const inner = parseInline(
              text.slice(i + 2, closeBold),
              addMark(activeMarks, { type: "bold" })
            );
            for (const node of inner) {
              if (node.type === "text") {
                pushTextNode(result, node.text ?? "", node.marks ?? []);
              } else {
                result.push(node);
              }
            }
            i = closeBold + 2;
            continue;
          }
        }
        if (!hasMark(activeMarks, "italic")) {
          const closeItalic = findClosingDelimiter(text, i + 1, "*");
          if (closeItalic !== -1) {
            const inner = parseInline(
              text.slice(i + 1, closeItalic),
              addMark(activeMarks, { type: "italic" })
            );
            for (const node of inner) {
              if (node.type === "text") {
                pushTextNode(result, node.text ?? "", node.marks ?? []);
              } else {
                result.push(node);
              }
            }
            i = closeItalic + 1;
            continue;
          }
        }
        pushTextNode(result, text.slice(i, i + runLen), activeMarks);
        i += runLen;
        continue;
      }

      if (runLen === 2 && canOpen) {
        if (!hasMark(activeMarks, "bold")) {
          const closeBold = findClosingDelimiter(text, i + 2, "**");
          if (closeBold !== -1) {
            const inner = parseInline(
              text.slice(i + 2, closeBold),
              addMark(activeMarks, { type: "bold" })
            );
            for (const node of inner) {
              if (node.type === "text") {
                pushTextNode(result, node.text ?? "", node.marks ?? []);
              } else {
                result.push(node);
              }
            }
            i = closeBold + 2;
            continue;
          }
        }
        pushTextNode(result, "**", activeMarks);
        i += 2;
        continue;
      }

      if (runLen === 1 && canOpen) {
        if (!hasMark(activeMarks, "italic")) {
          const closeItalic = findClosingDelimiter(text, i + 1, "*");
          if (closeItalic !== -1) {
            const inner = parseInline(
              text.slice(i + 1, closeItalic),
              addMark(activeMarks, { type: "italic" })
            );
            for (const node of inner) {
              if (node.type === "text") {
                pushTextNode(result, node.text ?? "", node.marks ?? []);
              } else {
                result.push(node);
              }
            }
            i = closeItalic + 1;
            continue;
          }
        }
        pushTextNode(result, "*", activeMarks);
        i += 1;
        continue;
      }

      pushTextNode(result, text.slice(i, i + runLen), activeMarks);
      i += runLen;
      continue;
    }

    pushTextNode(result, ch, activeMarks);
    i += 1;
  }

  return result;
}

/**
 * Serializes a Tiptap v3 ProseMirror `JSONContent` document back into clean,
 * minimal human-readable Markdown with zero HTML tag pollution (`DESIGN.md` §8.1).
 */
export function tiptapToMarkdown(doc: JSONContent): string {
  const blocks = doc.content ?? [];
  const parts: string[] = [];

  for (const node of blocks) {
    const serialized = serializeBlock(node, 0);
    if (serialized !== null) {
      parts.push(serialized);
    }
  }

  const joined = parts.join("\n\n").replace(/\n{3,}/g, "\n\n").trimEnd();
  return joined ? `${joined}\n` : "";
}

function serializeBlock(node: JSONContent, indentLevel: number): string | null {
  switch (node.type) {
    case "heading": {
      const level = Math.min(6, Math.max(1, Number(node.attrs?.level ?? 1)));
      const text = serializeInline(node.content);
      return `${"#".repeat(level)} ${text}`.trimEnd();
    }
    case "paragraph": {
      const text = serializeInline(node.content);
      return text;
    }
    case "blockquote": {
      const inner = (node.content ?? [])
        .map((child) => serializeBlock(child, 0))
        .filter((s): s is string => s !== null)
        .join("\n\n");
      return inner
        .split("\n")
        .map((l) => (l ? `> ${l}` : ">"))
        .join("\n");
    }
    case "callout": {
      const inner = (node.content ?? [])
        .map((child) => serializeBlock(child, 0))
        .filter((s): s is string => s !== null)
        .join("\n\n");
      const lines = [`[!${calloutMarkerFor(node.attrs)}]`];
      // An empty callout is a lone marker line (the placeholder paragraph has no text).
      if (inner) lines.push(...inner.split("\n"));
      return lines.map((l) => (l ? `> ${l}` : ">")).join("\n");
    }
    case "toggleBlock": {
      const children = node.content ?? [];
      const summaryNode = children.find((c) => c.type === "toggleSummary");
      const contentNode = children.find((c) => c.type === "toggleContent");
      const summaryText = serializeInline(summaryNode?.content).trim();
      const bodyMd = (contentNode?.content ?? [])
        .map((child) => serializeBlock(child, 0))
        .filter((s): s is string => s !== null)
        .join("\n\n")
        .trim();
      if (!bodyMd) {
        return `<details>\n<summary>${summaryText}</summary>\n</details>`;
      }
      return `<details>\n<summary>${summaryText}</summary>\n\n${bodyMd}\n\n</details>`;
    }
    case "codeBlock": {
      const lang = String(node.attrs?.language ?? "").trim();
      const text = (node.content ?? [])
        .map((c) => c.text ?? "")
        .join("");
      return `\`\`\`${lang}\n${text}\n\`\`\``;
    }
    case "viewBlock": {
      const rawYaml = String(node.attrs?.rawYaml ?? "").trimEnd();
      return `\`\`\`view\n${rawYaml}\n\`\`\``;
    }
    case "mermaidBlock": {
      const code = String(node.attrs?.code ?? "").trimEnd();
      return `\`\`\`mermaid\n${code}\n\`\`\``;
    }
    case "mathBlock": {
      const latex = String(node.attrs?.latex ?? "").trimEnd();
      return `$$\n${latex}\n$$`;
    }
    case "horizontalRule": {
      return "---";
    }
    case "image": {
      return serializeImage(node.attrs);
    }
    case "attachment": {
      const src = normalizeCanonicalAssetSrc(String(node.attrs?.src ?? ""));
      const rawName = String(node.attrs?.name ?? "").trim() || src.split("/").pop() || "attachment";
      const safeName = rawName.replace(/[[\]\r\n]/g, "");
      const size = String(node.attrs?.size ?? "")
        .replace(/["\r\n]/g, "")
        .trim();
      return size ? `[${safeName}](${src} "${size}")` : `[${safeName}](${src})`;
    }
    case "bulletList": {
      return serializeList(node.content ?? [], "bullet", indentLevel);
    }
    case "orderedList": {
      return serializeList(node.content ?? [], "ordered", indentLevel);
    }
    case "taskList": {
      return serializeList(node.content ?? [], "task", indentLevel);
    }
    case "table": {
      return serializeTable(node);
    }
    default:
      return node.content ? serializeInline(node.content) : null;
  }
}

function serializeList(
  items: JSONContent[],
  kind: "bullet" | "ordered" | "task",
  indentLevel: number
): string {
  const indent = "  ".repeat(indentLevel);
  const lines: string[] = [];

  items.forEach((item, idx) => {
    const prefix =
      kind === "ordered"
        ? `${idx + 1}. `
        : kind === "task"
          ? `- [${item.attrs?.checked ? "x" : " "}] `
          : "- ";

    const children = item.content ?? [];
    let firstWritten = false;

    for (const child of children) {
      if (
        child.type === "bulletList" ||
        child.type === "orderedList" ||
        child.type === "taskList"
      ) {
        const nested = serializeBlock(child, indentLevel + 1);
        if (nested) lines.push(nested);
      } else {
        const text = serializeBlock(child, indentLevel) ?? "";
        if (!firstWritten) {
          lines.push(`${indent}${prefix}${text}`);
          firstWritten = true;
        } else if (text) {
          lines.push(`${indent}  ${text}`);
        }
      }
    }

    if (!firstWritten) {
      lines.push(`${indent}${prefix}`.trimEnd());
    }
  });

  return lines.join("\n");
}

function serializeTable(node: JSONContent): string {
  const rows = node.content ?? [];
  if (rows.length === 0) return "";

  const matrix = rows.map((row) =>
    (row.content ?? []).map((cell) => {
      const cellText = (cell.content ?? [])
        .map((p) => serializeInline(p.content))
        .join(" ")
        .trim();
      return escapeCellPipe(cellText);
    })
  );

  const colCount = Math.max(...matrix.map((r) => r.length), 1);
  const padRow = (r: string[]) =>
    Array.from({ length: colCount }, (_, i) => r[i] ?? "");

  const header = padRow(matrix[0]);
  const sep = Array.from({ length: colCount }, () => "---");
  const body = matrix.slice(1).map(padRow);

  const formatRow = (cols: string[]) => `| ${cols.join(" | ")} |`;
  return [formatRow(header), formatRow(sep), ...body.map(formatRow)].join("\n");
}

function escapeCellPipe(text: string): string {
  let out = "";
  let inCode = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "`") {
      inCode = !inCode;
      out += ch;
    } else if (ch === "|" && !inCode) {
      out += "\\|";
    } else {
      out += ch;
    }
  }
  return out;
}

function wrapWithMark(text: string, mark: InlineMark): string {
  switch (mark.type) {
    case "code":
      return `\`${text}\``;
    case "bold":
      return `**${text}**`;
    case "italic":
      return `*${text}*`;
    case "strike":
      return `~~${text}~~`;
    case "highlight": {
      const color = normalizeHighlightColor(mark.attrs?.color);
      return color ? `<mark data-color="${color}">${text}</mark>` : `==${text}==`;
    }
    case "link": {
      const href = String(mark.attrs?.href ?? "");
      const wikiTarget =
        typeof mark.attrs?.wikiTarget === "string" ? mark.attrs.wikiTarget.trim() : "";
      if (wikiTarget && isInternalMarkdownHref(href)) {
        return text === wikiTarget ? `[[${wikiTarget}]]` : `[[${wikiTarget}|${text}]]`;
      }
      const wrapped = /[()]/.test(href) ? `<${href}>` : href;
      return `[${text}](${wrapped})`;
    }
    default:
      return text;
  }
}

function serializeInline(nodes?: JSONContent[], insideNote = false): string {
  if (!nodes || nodes.length === 0) return "";
  let out = "";
  let i = 0;

  while (i < nodes.length) {
    const node = nodes[i];
    if (node.type === "hardBreak") {
      out += "\n";
      i += 1;
      continue;
    }
    if (node.type === "mentionDate") {
      out += formatMentionDateToken({
        date: String(node.attrs?.date ?? ""),
        time: node.attrs?.time ? String(node.attrs.time) : null,
        reminder: Boolean(node.attrs?.reminder),
        dismissed: Boolean(node.attrs?.dismissed),
      });
      i += 1;
      continue;
    }
    if (node.type === "mathInline") {
      const latex = String(node.attrs?.latex ?? "");
      out += `$${latex}$`;
      i += 1;
      continue;
    }
    if (node.type === "image") {
      out += serializeImage(node.attrs);
      i += 1;
      continue;
    }
    if (node.type !== "text") {
      out += serializeInline(node.content);
      i += 1;
      continue;
    }

    const marks = (node.marks ?? []).filter((m) =>
      (INLINE_MARK_PRIORITY as readonly string[]).includes(m.type)
    );
    if (marks.length === 0) {
      const text = node.text ?? "";
      out += insideNote ? text.replace(/[\\[\]*_\x60~$<>@=|&!]/g, "\\$&") : text;
      i += 1;
      continue;
    }

    // `code` and wiki-links are atomic in Markdown and must stay innermost so
    // formatting marks never get emitted inside backticks or `[[...]]`.
    const isAtomicMark = (m: InlineMark) =>
      m.type === "code" ||
      (m.type === "link" &&
        typeof m.attrs?.wikiTarget === "string" &&
        m.attrs.wikiTarget.trim().length > 0 &&
        isInternalMarkdownHref(String(m.attrs?.href ?? "")));
    const candidates = marks.some((m) => !isAtomicMark(m))
      ? marks.filter((m) => !isAtomicMark(m))
      : marks;

    let chosenMark = candidates[0];
    let chosenRunLen = 0;
    let chosenPriority = Number.POSITIVE_INFINITY;

    for (const candidate of candidates) {
      let runLen = 1;
      while (i + runLen < nodes.length) {
        const next = nodes[i + runLen];
        if (next.type !== "text" || !(next.marks ?? []).some((m) => sameMark(m, candidate))) {
          break;
        }
        runLen += 1;
      }
      const priority = INLINE_MARK_PRIORITY.indexOf(
        candidate.type as (typeof INLINE_MARK_PRIORITY)[number]
      );
      if (runLen > chosenRunLen || (runLen === chosenRunLen && priority < chosenPriority)) {
        chosenMark = candidate;
        chosenRunLen = runLen;
        chosenPriority = priority;
      }
    }

    const strippedSlice: JSONContent[] = nodes.slice(i, i + chosenRunLen).map((n) => ({
      ...n,
      marks: (n.marks ?? []).filter((m) => !sameMark(m, chosenMark)),
    }));

    const isNote = chosenMark.type === "link" && !!noteLinkId(String(chosenMark.attrs?.href ?? ""));
    out += wrapWithMark(serializeInline(strippedSlice, insideNote || isNote), chosenMark);
    i += chosenRunLen;
  }

  return out;
}

export function normalizeCanonicalAssetSrc(src: string): string {
  const prefixes = [
    "quiet-asset://localhost/",
    "http://quiet-asset.localhost/",
    "https://quiet-asset.localhost/",
    "asset://localhost/",
  ];
  for (const prefix of prefixes) {
    if (src.startsWith(prefix)) {
      const rest = src.slice(prefix.length);
      return rest.startsWith("assets/") ? rest : `assets/${rest}`;
    }
  }
  return src;
}

/**
 * Extracts `id -> raw fenced block` for all ` ```view ` blocks in a Markdown document.
 */
export function extractViewBlocks(markdown: string): Map<string, string> {
  const map = new Map<string, string>();
  const regex = /```view[^\n]*\n([\s\S]*?)```/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(markdown)) !== null) {
    try {
      const parsed = yaml.load(match[1]) as Record<string, unknown> | null;
      const id = typeof parsed?.id === "string" ? parsed.id.trim() : "";
      if (id) {
        map.set(id, match[0]);
      }
    } catch {
      // Skip malformed view blocks
    }
  }
  return map;
}

/**
 * Strips ` ```view ` blocks to compare whether non-view human prose changed.
 */
export function stripViewBlocks(markdown: string): string {
  return markdown.replace(/```view[^\n]*\n[\s\S]*?```/g, "").trim();
}

/**
 * Safely merges externally updated/appended ` ```view ` blocks (e.g., from
 * `quiet upsert-view`) into a document with unsaved local prose edits without
 * clobbering the user's in-progress typing.
 *
 * Returns merged Markdown if only `view` blocks changed externally relative to
 * `baseMarkdown`, or `null` if external non-view prose also diverged.
 */
export function mergeExternalViewUpdates(
  baseMarkdown: string,
  localMarkdown: string,
  externalMarkdown: string
): string | null {
  if (stripViewBlocks(baseMarkdown) !== stripViewBlocks(externalMarkdown)) {
    return null;
  }

  const externalViews = extractViewBlocks(externalMarkdown);
  if (externalViews.size === 0) {
    return null;
  }

  let merged = localMarkdown;
  const seenIds = new Set<string>();

  merged = merged.replace(/```view[^\n]*\n([\s\S]*?)```/g, (full, body: string) => {
    try {
      const parsed = yaml.load(body) as Record<string, unknown> | null;
      const id = typeof parsed?.id === "string" ? parsed.id.trim() : "";
      if (id && externalViews.has(id)) {
        seenIds.add(id);
        return externalViews.get(id)!;
      }
    } catch {
      // Keep original block if YAML cannot be parsed
    }
    return full;
  });

  for (const [id, block] of externalViews.entries()) {
    if (!seenIds.has(id)) {
      merged = `${merged.trimEnd()}\n\n${block}\n`;
    }
  }

  return merged;
}
