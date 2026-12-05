import { isInternalMarkdownHref, isMacPlatform, toOpenableUrl } from "@quiet/editor-canvas";
import type { Locale } from "../settings/language";

/**
 * What a right-click landed on, and the menu Quiet shows for it. The webview's
 * own menu (Reload, Inspect Element, ...) is always suppressed; this decides
 * whether a replacement appears at all.
 */

export type ContextMenuAction =
  | "openLink"
  | "openInternalLink"
  | "copyLink"
  | "cut"
  | "copy"
  | "paste"
  | "selectAll";

export interface ContextMenuEntry {
  action: ContextMenuAction;
  label: string;
  shortcut?: string;
  disabled?: boolean;
}

export type ContextMenuItem = ContextMenuEntry | "separator";

export interface ContextTarget {
  /** Editable element under the pointer (input, textarea, or contenteditable host). */
  editable: HTMLElement | null;
  /** Link under the pointer inside editor content. */
  link: { href: string; url: string | null; internal: boolean } | null;
  /** A non-empty selection exists inside `editable`. */
  hasSelection: boolean;
}

const TEXT_INPUT_TYPES = new Set(["text", "search", "url", "email", "tel", "password", ""]);

function editableInputOf(el: Element): HTMLInputElement | HTMLTextAreaElement | null {
  const field = el.closest("input, textarea");
  if (field instanceof HTMLTextAreaElement) {
    return field.readOnly || field.disabled ? null : field;
  }
  if (field instanceof HTMLInputElement) {
    const type = (field.getAttribute("type") ?? "").toLowerCase();
    return TEXT_INPUT_TYPES.has(type) && !field.readOnly && !field.disabled ? field : null;
  }
  return null;
}

function contentEditableHostOf(el: Element): HTMLElement | null {
  if (!(el instanceof HTMLElement) || !el.isContentEditable) return null;
  let host: HTMLElement = el;
  while (host.parentElement?.isContentEditable) host = host.parentElement;
  return host;
}

export function inspectContextTarget(
  target: EventTarget | null,
  selection: Selection | null = typeof window === "undefined" ? null : window.getSelection()
): ContextTarget {
  const el = target instanceof Element ? target : target instanceof Node ? target.parentElement : null;
  if (!el) return { editable: null, link: null, hasSelection: false };

  const input = editableInputOf(el);
  const editable = input ?? contentEditableHostOf(el);

  let hasSelection = false;
  if (input) {
    hasSelection = (input.selectionStart ?? 0) !== (input.selectionEnd ?? 0);
  } else if (editable && selection && !selection.isCollapsed && selection.rangeCount > 0) {
    hasSelection = editable.contains(selection.getRangeAt(0).commonAncestorContainer);
  }

  const anchor = el.closest(".quiet-prosemirror a[href]");
  const href = anchor?.getAttribute("href") ?? "";
  const url = href ? toOpenableUrl(href) : null;
  const link = href ? { href, url, internal: !url && isInternalMarkdownHref(href) } : null;

  return { editable, link, hasSelection };
}

function shortcut(key: string, mac: boolean): string {
  return mac ? `⌘${key}` : `Ctrl+${key}`;
}

/** Menu for a right-click target; empty means "show nothing". */
export function buildContextMenuItems(
  ctx: ContextTarget,
  mac: boolean = isMacPlatform(),
  locale: Locale = "en"
): ContextMenuItem[] {
  const zh = locale === "zh";
  const items: ContextMenuItem[] = [];
  if (ctx.link) {
    if (ctx.link.url) items.push({ action: "openLink", label: zh ? "打开链接" : "Open Link" });
    else if (ctx.link.internal)
      items.push({ action: "openInternalLink", label: zh ? "打开页面" : "Open Page" });
    items.push({ action: "copyLink", label: zh ? "复制链接" : "Copy Link" });
  }
  if (ctx.editable) {
    if (items.length > 0) items.push("separator");
    items.push(
      { action: "cut", label: zh ? "剪切" : "Cut", shortcut: shortcut("X", mac), disabled: !ctx.hasSelection },
      { action: "copy", label: zh ? "复制" : "Copy", shortcut: shortcut("C", mac), disabled: !ctx.hasSelection },
      { action: "paste", label: zh ? "粘贴" : "Paste", shortcut: shortcut("V", mac) },
      "separator",
      { action: "selectAll", label: zh ? "全选" : "Select All", shortcut: shortcut("A", mac) }
    );
  }
  return items;
}

/** Keeps a `width`x`height` menu opened at (x, y) inside the viewport (flips up/left at edges). */
export function clampMenuPosition(
  x: number,
  y: number,
  width: number,
  height: number,
  viewportWidth: number,
  viewportHeight: number,
  margin = 8
): { left: number; top: number } {
  let left = x;
  let top = y;
  if (left + width > viewportWidth - margin) left = Math.max(margin, x - width);
  if (top + height > viewportHeight - margin) top = Math.max(margin, y - height);
  left = Math.min(left, Math.max(margin, viewportWidth - width - margin));
  top = Math.min(top, Math.max(margin, viewportHeight - height - margin));
  return { left: Math.max(margin, left), top: Math.max(margin, top) };
}
