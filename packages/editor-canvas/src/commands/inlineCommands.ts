import type { Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import {
  Calendar,
  ChevronRightSquare,
  Bell,
  Clock,
  Code2,
  FilePlus2,
  Heading1,
  Heading2,
  Heading3,
  Image,
  Info,
  Link2,
  List,
  ListOrdered,
  ListTodo,
  Minus,
  Paperclip,
  Sigma,
  Table,
  TableProperties,
  TextQuote,
  Workflow,
  type QuietIcon,
} from "../icons";
import { DEFAULT_DATE_FORMAT, formatWithPattern } from "../dateFormat";
import type { CreatedSubpageResult, MentionPageItem } from "../types";
import { defaultReminderAttrs } from "../reminders";

export type InlineTriggerKind = "/" | "@" | "#";

export interface InlineTriggerMatch {
  trigger: InlineTriggerKind;
  query: string;
  /** Absolute ProseMirror document position of the trigger character. */
  from: number;
  /** Absolute ProseMirror document position of the caret. */
  to: number;
}

/**
 * Detects an active `/`, `@`, or `#` inline trigger immediately preceding the caret
 * inside the current textblock.
 *
 * Rules:
 * - Trigger must be at index 0 of the block OR preceded by whitespace.
 * - `#` disallows whitespace in the query so ATX headings (`# Title`) and `##` never trigger.
 * - `/` allows up to 1 space (e.g. `/new page`), max 24 chars, no nested `/`.
 * - `@` allows spaces for multi-word page titles, max 32 chars, no nested `@`.
 */
export function detectInlineTrigger(
  textBeforeCaret: string,
  blockContentStartPos: number
): InlineTriggerMatch | null {
  if (!textBeforeCaret) return null;

  for (let i = textBeforeCaret.length - 1; i >= 0; i -= 1) {
    const ch = textBeforeCaret[i];
    if (ch !== "/" && ch !== "@" && ch !== "#") continue;

    // Must be at start of textblock or preceded by whitespace.
    if (i > 0 && !/\s/.test(textBeforeCaret[i - 1])) {
      continue;
    }

    const query = textBeforeCaret.slice(i + 1);
    if (query.includes("\n") || query.includes("\0")) continue;

    if (ch === "#") {
      if (/\s/.test(query) || query.startsWith("#") || query.length > 32) {
        continue;
      }
      return {
        trigger: "#",
        query,
        from: blockContentStartPos + i,
        to: blockContentStartPos + textBeforeCaret.length,
      };
    }

    if (ch === "/") {
      const spaceCount = (query.match(/\s/g) ?? []).length;
      if (spaceCount > 1 || query.includes("/") || query.length > 24) {
        continue;
      }
      return {
        trigger: "/",
        query,
        from: blockContentStartPos + i,
        to: blockContentStartPos + textBeforeCaret.length,
      };
    }

    // ch === "@"
    if (query.includes("@") || query.length > 32 || /\s{2,}/.test(query)) {
      continue;
    }
    return {
      trigger: "@",
      query,
      from: blockContentStartPos + i,
      to: blockContentStartPos + textBeforeCaret.length,
    };
  }

  return null;
}

export function formatLocalDate(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function formatLocalDateTime(now = new Date()): string {
  const hh = String(now.getHours()).padStart(2, "0");
  const mm = String(now.getMinutes()).padStart(2, "0");
  return `${formatLocalDate(now)} ${hh}:${mm}`;
}

export type SlashCommandGroup = "Actions" | "Blocks" | "Media & Views";

export interface SlashCommandContext {
  editor: Editor;
  range: { from: number; to: number };
  dateFormat: string;
  onCreateSubpage?: (title?: string) => Promise<CreatedSubpageResult | null> | CreatedSubpageResult | null;
  onOpenLinkPagePicker?: (range: { from: number; to: number }) => void;
  onPickImage?: () => void;
  onPickFile?: () => void;
  hasMentionPages: boolean;
}

export interface SlashCommandItem {
  id: string;
  group: SlashCommandGroup;
  label: string;
  hint: string;
  keywords: string[];
  Icon: QuietIcon;
  isAvailable?: (ctx: Pick<SlashCommandContext, "onCreateSubpage" | "onPickImage" | "onPickFile" | "hasMentionPages">) => boolean;
  run: (ctx: SlashCommandContext) => void | Promise<void>;
}

const DEFAULT_VIEW_YAML = `id: view-${Math.floor(1000 + Math.random() * 9000)}
title: Table View
mode: inline
layout: table
columns:
  - key: item
    label: Item
    type: text
  - key: status
    label: Status
    type: badge
rows:
  - item: First item
    status:
      text: In Progress
      color: blue`;

export function buildViewYamlTemplate(): string {
  const suffix = Math.random().toString(36).slice(2, 6);
  return DEFAULT_VIEW_YAML.replace(/^id: view-\d+/, `id: view-${suffix}`);
}

export const SLASH_COMMANDS: readonly SlashCommandItem[] = [
  // ── Actions ──
  {
    id: "page",
    group: "Actions",
    label: "New Subpage",
    hint: "/page",
    keywords: ["page", "new page", "subpage", "child", "子页面", "新建页面", "页面", "ziyemian", "xinjianyemian"],
    Icon: FilePlus2,
    isAvailable: (ctx) => Boolean(ctx.onCreateSubpage),
    run: async ({ editor, range, onCreateSubpage }) => {
      editor.chain().focus().deleteRange(range).run();
      if (!onCreateSubpage) return;
      const created = await onCreateSubpage();
      if (!created || editor.isDestroyed) return;
      const label = created.title || "Untitled";
      editor
        .chain()
        .focus()
        .insertContent([
          {
            type: "text",
            text: label,
            marks: [{ type: "link", attrs: { href: created.relPath } }],
          },
          { type: "text", text: " " },
        ])
        .run();
    },
  },
  {
    id: "link",
    group: "Actions",
    label: "Link to Page",
    hint: "/link",
    keywords: ["link", "mention", "ref", "page", "链接", "引用页面", "yinyong", "lianjie"],
    Icon: Link2,
    isAvailable: (ctx) => ctx.hasMentionPages,
    run: ({ range, onOpenLinkPagePicker }) => {
      onOpenLinkPagePicker?.(range);
    },
  },
  {
    id: "today",
    group: "Actions",
    label: "Today's Date",
    hint: "/today",
    keywords: ["today", "date", "今天", "日期", "jintian", "riqi"],
    Icon: Calendar,
    run: ({ editor, range }) => {
      editor
        .chain()
        .focus()
        .deleteRange(range)
        .insertContent([
          {
            type: "mentionDate",
            attrs: { date: formatLocalDate(), time: null, reminder: false },
          },
          { type: "text", text: " " },
        ])
        .run();
    },
  },
  {
    id: "now",
    group: "Actions",
    label: "Current Time",
    hint: "/now",
    keywords: ["now", "time", "timestamp", "现在", "时间", "xianzai", "shijian"],
    Icon: Clock,
    run: ({ editor, range, dateFormat }) => {
      const formatted = formatWithPattern(Date.now(), dateFormat || DEFAULT_DATE_FORMAT);
      editor.chain().focus().deleteRange(range).insertContent(`${formatted} `).run();
    },
  },
  {
    id: "remind",
    group: "Actions",
    label: "Reminder",
    hint: "/remind",
    keywords: ["remind", "reminder", "alarm", "timer", "提醒", "闹钟", "tixing"],
    Icon: Bell,
    run: ({ editor, range }) => {
      editor
        .chain()
        .focus()
        .deleteRange(range)
        .insertContent([
          {
            type: "mentionDate",
            attrs: defaultReminderAttrs(),
          },
          { type: "text", text: " " },
        ])
        .run();
    },
  },

  // ── Blocks ──
  {
    id: "h1",
    group: "Blocks",
    label: "Heading 1",
    hint: "/h1",
    keywords: ["h1", "heading 1", "title", "一级标题", "标题", "biaoti"],
    Icon: Heading1,
    run: ({ editor, range }) => {
      editor.chain().focus().deleteRange(range).setHeading({ level: 1 }).run();
    },
  },
  {
    id: "h2",
    group: "Blocks",
    label: "Heading 2",
    hint: "/h2",
    keywords: ["h2", "heading 2", "subtitle", "二级标题", "标题", "biaoti"],
    Icon: Heading2,
    run: ({ editor, range }) => {
      editor.chain().focus().deleteRange(range).setHeading({ level: 2 }).run();
    },
  },
  {
    id: "h3",
    group: "Blocks",
    label: "Heading 3",
    hint: "/h3",
    keywords: ["h3", "heading 3", "三级标题", "标题", "biaoti"],
    Icon: Heading3,
    run: ({ editor, range }) => {
      editor.chain().focus().deleteRange(range).setHeading({ level: 3 }).run();
    },
  },
  {
    id: "todo",
    group: "Blocks",
    label: "To-do List",
    hint: "/todo",
    keywords: ["todo", "task", "checkbox", "check", "待办", "任务", "daiban", "renwu"],
    Icon: ListTodo,
    run: ({ editor, range }) => {
      editor.chain().focus().deleteRange(range).toggleTaskList().run();
    },
  },
  {
    id: "bullet",
    group: "Blocks",
    label: "Bulleted List",
    hint: "/bullet",
    keywords: ["bullet", "list", "ul", "无序列表", "列表", "liebiao"],
    Icon: List,
    run: ({ editor, range }) => {
      editor.chain().focus().deleteRange(range).toggleBulletList().run();
    },
  },
  {
    id: "number",
    group: "Blocks",
    label: "Numbered List",
    hint: "/number",
    keywords: ["number", "ordered", "ol", "list", "有序列表", "编号", "bianhao"],
    Icon: ListOrdered,
    run: ({ editor, range }) => {
      editor.chain().focus().deleteRange(range).toggleOrderedList().run();
    },
  },
  {
    id: "toggle",
    group: "Blocks",
    label: "Toggle List",
    hint: "/toggle",
    keywords: ["toggle", "collapse", "details", "fold", "折叠", "开关", "zhedie"],
    Icon: ChevronRightSquare,
    run: ({ editor, range }) => {
      editor
        .chain()
        .focus()
        .deleteRange(range)
        .insertContent({
          type: "toggleBlock",
          attrs: { open: true },
          content: [
            { type: "toggleSummary" },
            { type: "toggleContent", content: [{ type: "paragraph" }] },
          ],
        })
        .command(({ tr, dispatch }) => {
          // Place caret inside the newly created toggleSummary.
          if (dispatch) {
            const target = Math.max(1, Math.min(range.from + 1, tr.doc.content.size));
            tr.setSelection(TextSelection.near(tr.doc.resolve(target)));
          }
          return true;
        })
        .run();
    },
  },
  {
    id: "quote",
    group: "Blocks",
    label: "Quote",
    hint: "/quote",
    keywords: ["quote", "blockquote", "引用", "yinyong"],
    Icon: TextQuote,
    run: ({ editor, range }) => {
      editor.chain().focus().deleteRange(range).toggleBlockquote().run();
    },
  },
  {
    id: "callout",
    group: "Blocks",
    label: "Callout",
    hint: "/callout",
    keywords: ["callout", "note", "tip", "alert", "warning", "提示", "高亮块", "tishi"],
    Icon: Info,
    run: ({ editor, range }) => {
      editor
        .chain()
        .focus()
        .deleteRange(range)
        .insertContent({
          type: "callout",
          attrs: { kind: "note", marker: "NOTE" },
          content: [{ type: "paragraph" }],
        })
        .run();
    },
  },
  {
    id: "code",
    group: "Blocks",
    label: "Code Block",
    hint: "/code",
    keywords: ["code", "snippet", "fence", "代码", "代码块", "daima"],
    Icon: Code2,
    run: ({ editor, range }) => {
      editor.chain().focus().deleteRange(range).toggleCodeBlock().run();
    },
  },
  {
    id: "table",
    group: "Blocks",
    label: "Table",
    hint: "/table",
    keywords: ["table", "grid", "表格", "biaoge"],
    Icon: Table,
    run: ({ editor, range }) => {
      editor
        .chain()
        .focus()
        .deleteRange(range)
        .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
        .run();
    },
  },
  {
    id: "divider",
    group: "Blocks",
    label: "Divider",
    hint: "/divider",
    keywords: ["divider", "hr", "line", "rule", "分割线", "fengexian"],
    Icon: Minus,
    run: ({ editor, range }) => {
      editor.chain().focus().deleteRange(range).setHorizontalRule().run();
    },
  },

  // ── Media & Views ──
  {
    id: "image",
    group: "Media & Views",
    label: "Image",
    hint: "/image",
    keywords: ["image", "photo", "picture", "img", "图片", "tupian"],
    Icon: Image,
    isAvailable: (ctx) => Boolean(ctx.onPickImage),
    run: ({ editor, range, onPickImage }) => {
      editor.chain().focus().deleteRange(range).run();
      onPickImage?.();
    },
  },
  {
    id: "file",
    group: "Media & Views",
    label: "File Attachment",
    hint: "/file",
    keywords: ["file", "attachment", "pdf", "upload", "文件", "附件", "wenjian", "fujian"],
    Icon: Paperclip,
    isAvailable: (ctx) => Boolean(ctx.onPickFile),
    run: ({ editor, range, onPickFile }) => {
      editor.chain().focus().deleteRange(range).run();
      onPickFile?.();
    },
  },
  {
    id: "mermaid",
    group: "Media & Views",
    label: "Mermaid Diagram",
    hint: "/mermaid",
    keywords: ["mermaid", "diagram", "flowchart", "chart", "sequence", "图表", "流程图", "tubiao"],
    Icon: Workflow,
    run: ({ editor, range }) => {
      editor
        .chain()
        .focus()
        .deleteRange(range)
        .insertContent({
          type: "mermaidBlock",
          attrs: {
            code: "flowchart LR\n  A[Start] --> B[Process] --> C[Done]",
          },
        })
        .run();
    },
  },
  {
    id: "math",
    group: "Blocks",
    label: "Math Equation",
    hint: "/math",
    keywords: ["math", "latex", "katex", "equation", "formula", "公式", "数学", "gongshi"],
    Icon: Sigma,
    run: ({ editor, range }) => {
      editor
        .chain()
        .focus()
        .deleteRange(range)
        .insertContent({
          type: "mathBlock",
          attrs: {
            latex: "E = mc^2",
          },
        })
        .run();
    },
  },
  {
    id: "view",
    group: "Media & Views",
    label: "Database View",
    hint: "/view",
    keywords: ["view", "database", "table", "query", "视图", "数据库", "shitu"],
    Icon: TableProperties,
    run: ({ editor, range }) => {
      editor
        .chain()
        .focus()
        .deleteRange(range)
        .insertContent({
          type: "viewBlock",
          attrs: { rawYaml: buildViewYamlTemplate() },
        })
        .run();
    },
  },
];

export function filterSlashCommands(
  query: string,
  availability: Pick<SlashCommandContext, "onCreateSubpage" | "onPickImage" | "onPickFile" | "hasMentionPages">
): SlashCommandItem[] {
  const q = query.trim().toLowerCase();
  return SLASH_COMMANDS.filter((item) => {
    if (item.isAvailable && !item.isAvailable(availability)) return false;
    if (!q) return true;
    if (item.label.toLowerCase().includes(q)) return true;
    if (item.id.toLowerCase().includes(q)) return true;
    if (item.hint.toLowerCase().includes(q)) return true;
    return item.keywords.some((kw) => kw.toLowerCase().includes(q));
  });
}

export function filterMentionPages(pages: readonly MentionPageItem[], query: string): MentionPageItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return pages.slice(0, 12);
  return pages
    .filter(
      (p) =>
        p.title.toLowerCase().includes(q) ||
        (p.parentTitle ? p.parentTitle.toLowerCase().includes(q) : false) ||
        p.relPath.toLowerCase().includes(q)
    )
    .slice(0, 12);
}

export interface TagSuggestionItem {
  tag: string;
  isNew: boolean;
}

export function filterTagSuggestions(
  availableTags: readonly string[],
  query: string
): TagSuggestionItem[] {
  const q = query.trim().replace(/^#/, "");
  const qLower = q.toLowerCase();
  const matched = availableTags
    .filter((t) => (!qLower ? true : t.toLowerCase().includes(qLower)))
    .slice(0, 10)
    .map((tag) => ({ tag, isNew: false }));

  if (q && !availableTags.some((t) => t.toLowerCase() === qLower)) {
    matched.push({ tag: q, isNew: true });
  }
  return matched;
}
