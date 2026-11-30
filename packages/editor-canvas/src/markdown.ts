import type { JSONContent } from "@tiptap/core";
import yaml from "js-yaml";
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

    // Standalone image block `![alt](src)`
    const imgMatch = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(trimmed);
    if (imgMatch) {
      const alt = imgMatch[1];
      const canonicalSrc = imgMatch[2].trim();
      nodes.push({
        type: "image",
        attrs: {
          src: resolveAssetUrl(canonicalSrc),
          canonicalSrc,
          alt,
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
        /^!\[([^\]]*)\]\(([^)]+)\)$/.test(curTrimmed) ||
        matchAttachmentBlockLine(curTrimmed) !== null ||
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

/**
 * Parses inline Markdown syntax (bold, italic, strike, code, highlight, link)
 * into flat Tiptap text nodes with marks.
 */
function parseInline(text: string): JSONContent[] {
  const result: JSONContent[] = [];
  const tokenRegex =
    /(`[^`]+`|\[[^\]]+\]\((?:<[^>]+>|[^)]+)\)|\*\*[^*]+\*\*|~~[^~]+~~|==[^=]+==|\*[^*]+\*)/g;

  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      result.push({ type: "text", text: text.slice(lastIndex, match.index) });
    }

    const token = match[0];
    if (token.startsWith("`")) {
      result.push({
        type: "text",
        text: token.slice(1, -1),
        marks: [{ type: "code" }],
      });
    } else if (token.startsWith("[")) {
      const linkMatch = /^\[([^\]]+)\]\((?:<([^>]+)>|([^)]+))\)$/.exec(token);
      if (linkMatch) {
        const href = linkMatch[2] ?? linkMatch[3] ?? "";
        result.push({
          type: "text",
          text: linkMatch[1],
          marks: [{ type: "link", attrs: { href } }],
        });
      } else {
        result.push({ type: "text", text: token });
      }
    } else if (token.startsWith("**")) {
      result.push({
        type: "text",
        text: token.slice(2, -2),
        marks: [{ type: "bold" }],
      });
    } else if (token.startsWith("~~")) {
      result.push({
        type: "text",
        text: token.slice(2, -2),
        marks: [{ type: "strike" }],
      });
    } else if (token.startsWith("==")) {
      result.push({
        type: "text",
        text: token.slice(2, -2),
        marks: [{ type: "highlight" }],
      });
    } else if (token.startsWith("*")) {
      result.push({
        type: "text",
        text: token.slice(1, -1),
        marks: [{ type: "italic" }],
      });
    }

    lastIndex = tokenRegex.lastIndex;
  }

  if (lastIndex < text.length) {
    result.push({ type: "text", text: text.slice(lastIndex) });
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
    case "horizontalRule": {
      return "---";
    }
    case "image": {
      const alt = String(node.attrs?.alt ?? "");
      const src = String(
        node.attrs?.canonicalSrc || normalizeCanonicalAssetSrc(String(node.attrs?.src ?? ""))
      );
      return `![${alt}](${src})`;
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

function serializeInline(nodes?: JSONContent[]): string {
  if (!nodes || nodes.length === 0) return "";
  let out = "";

  for (const node of nodes) {
    if (node.type === "hardBreak") {
      out += "\n";
      continue;
    }
    if (node.type === "image") {
      const alt = String(node.attrs?.alt ?? "");
      const src = String(
        node.attrs?.canonicalSrc || normalizeCanonicalAssetSrc(String(node.attrs?.src ?? ""))
      );
      out += `![${alt}](${src})`;
      continue;
    }
    if (node.type !== "text") {
      out += serializeInline(node.content);
      continue;
    }

    let text = node.text ?? "";
    const marks = node.marks ?? [];

    const hasCode = marks.some((m) => m.type === "code");
    if (hasCode) {
      text = `\`${text}\``;
    } else {
      for (const mark of marks) {
        switch (mark.type) {
          case "bold":
            text = `**${text}**`;
            break;
          case "italic":
            text = `*${text}*`;
            break;
          case "strike":
            text = `~~${text}~~`;
            break;
          case "highlight":
            text = `==${text}==`;
            break;
          case "link": {
            const href = String(mark.attrs?.href ?? "");
            const wrapped = /[()]/.test(href) ? `<${href}>` : href;
            text = `[${text}](${wrapped})`;
            break;
          }
        }
      }
    }

    out += text;
  }

  return out;
}

export function normalizeCanonicalAssetSrc(src: string): string {
  if (src.startsWith("quiet-asset://localhost/")) {
    const rest = src.slice("quiet-asset://localhost/".length);
    return rest.startsWith("assets/") ? rest : `assets/${rest}`;
  }
  if (src.startsWith("asset://localhost/")) {
    const rest = src.slice("asset://localhost/".length);
    return rest.startsWith("assets/") ? rest : `assets/${rest}`;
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
