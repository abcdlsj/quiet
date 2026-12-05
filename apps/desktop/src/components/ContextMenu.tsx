import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { api } from "../api";
import { usePresence } from "../state/usePresence";
import {
  buildContextMenuItems,
  clampMenuPosition,
  inspectContextTarget,
  type ContextMenuAction,
  type ContextMenuEntry,
  type ContextMenuItem,
  type ContextTarget,
} from "../utils/contextMenu";
import { useLocale } from "../i18n";
import { openLink } from "../utils/links";
import { readNativeClipboardImage, spliceMarkdownImages } from "../utils/clipboardImage";

/** Must match the `quiet-context-menu-out` animation duration in app.css. */
const CONTEXT_MENU_EXIT_MS = 100;

interface OpenMenu {
  x: number;
  y: number;
  items: ContextMenuItem[];
  ctx: ContextTarget;
}

/** Inserts text at the caret of `editable` the way a real paste would. */
function insertPastedText(editable: HTMLElement, text: string) {
  editable.focus({ preventScroll: true });
  if (editable.isContentEditable) {
    // ProseMirror handles paste events itself (Markdown-aware, undoable).
    const data = new DataTransfer();
    data.setData("text/plain", text);
    const evt = new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true });
    const handled = !editable.dispatchEvent(evt) || evt.defaultPrevented;
    if (handled) return;
  }
  document.execCommand("insertText", false, text);
}

async function runAction(
  action: ContextMenuAction,
  ctx: ContextTarget,
  onOpenInternalLink?: (href: string) => void
) {
  const { editable, link } = ctx;
  switch (action) {
    case "openLink":
      if (link?.url) openLink(link.url);
      return;
    case "openInternalLink":
      if (link?.internal) onOpenInternalLink?.(link.href);
      return;
    case "copyLink":
      if (link) await api.writeClipboardText(link.href);
      return;
    case "cut":
    case "copy":
      // Runs inside the click gesture with focus and selection untouched
      // (the menu never takes focus), so the editor's own copy/cut handlers fire.
      editable?.focus({ preventScroll: true });
      document.execCommand(action);
      return;
    case "paste": {
      if (!editable) return;
      const text = await api.readClipboardText();
      if (text) {
        insertPastedText(editable, text);
        return;
      }
      if (editable.isContentEditable) {
        editable.focus({ preventScroll: true });
        const data = new DataTransfer();
        const evt = new ClipboardEvent("paste", {
          clipboardData: data,
          bubbles: true,
          cancelable: true,
        });
        editable.dispatchEvent(evt);
        return;
      }
      if (editable instanceof HTMLTextAreaElement) {
        const relPath = await readNativeClipboardImage();
        if (relPath) {
          const start = editable.selectionStart ?? editable.value.length;
          const end = editable.selectionEnd ?? start;
          const { nextValue, nextCaret } = spliceMarkdownImages(editable.value, start, end, [
            relPath,
          ]);
          const setter = Object.getOwnPropertyDescriptor(
            HTMLTextAreaElement.prototype,
            "value"
          )?.set;
          setter?.call(editable, nextValue);
          editable.dispatchEvent(new Event("input", { bubbles: true }));
          editable.setSelectionRange(nextCaret, nextCaret);
        }
      }
      return;
    }
    case "selectAll":
      if (editable instanceof HTMLInputElement || editable instanceof HTMLTextAreaElement) {
        editable.select();
      } else if (editable) {
        editable.focus({ preventScroll: true });
        document.execCommand("selectAll");
      }
      return;
  }
}

/**
 * App-wide replacement for the webview context menu. The native menu is
 * suppressed everywhere; editable text gets Cut / Copy / Paste / Select All
 * (plus Open Link / Copy Link over editor links), anything else gets nothing.
 *
 * The menu never takes focus, so the editor keeps its selection; arrow keys,
 * Enter and Escape are handled at the document level while it is open.
 */
export function ContextMenu({
  onOpenInternalLink,
}: {
  onOpenInternalLink?: (href: string) => void;
} = {}) {
  const locale = useLocale();
  const [menu, setMenu] = useState<OpenMenu | null>(null);
  const [active, setActiveState] = useState(-1);
  // Mirrors `active` so fast key repeats see the latest value before a re-render.
  const activeRef = useRef(-1);
  const setActive = useCallback((index: number) => {
    activeRef.current = index;
    setActiveState(index);
  }, []);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const presence = usePresence(menu !== null, CONTEXT_MENU_EXIT_MS);

  // Keep the last menu rendered while the exit animation plays.
  const lastMenuRef = useRef<OpenMenu | null>(null);
  if (menu) lastMenuRef.current = menu;
  const shown = menu ?? lastMenuRef.current;
  const mounted = menu !== null || presence !== "unmounted";

  const close = useCallback(() => setMenu(null), []);

  useEffect(() => {
    const onContextMenu = (evt: MouseEvent) => {
      evt.preventDefault();
      const ctx = inspectContextTarget(evt.target);
      const items = buildContextMenuItems(ctx, undefined, locale);
      setActive(-1);
      setPosition(null);
      setMenu(items.length > 0 ? { x: evt.clientX, y: evt.clientY, items, ctx } : null);
    };
    document.addEventListener("contextmenu", onContextMenu);
    return () => document.removeEventListener("contextmenu", onContextMenu);
  }, [locale, setActive]);

  const entries = (shown?.items ?? []).filter((i): i is ContextMenuEntry => i !== "separator");
  const enabledIndexes = entries.flatMap((e, idx) => (e.disabled ? [] : [idx]));

  const activate = useCallback(
    (entry: ContextMenuEntry | undefined) => {
      if (!entry || entry.disabled || !menu) return;
      const { ctx } = menu;
      close();
      void runAction(entry.action, ctx, onOpenInternalLink).catch((err) => {
        console.warn(`Context menu ${entry.action} failed:`, err);
      });
    },
    [close, menu, onOpenInternalLink]
  );

  // Dismiss on outside press, scroll, resize, or window blur; keyboard navigation.
  useEffect(() => {
    if (!menu) return;
    const onPointerDown = (evt: PointerEvent) => {
      if (!menuRef.current?.contains(evt.target as Node)) close();
    };
    const onKeyDown = (evt: KeyboardEvent) => {
      const step = (dir: 1 | -1) => {
        if (enabledIndexes.length === 0) return;
        const pos = enabledIndexes.indexOf(activeRef.current);
        const next =
          pos < 0
            ? dir === 1
              ? 0
              : enabledIndexes.length - 1
            : (pos + dir + enabledIndexes.length) % enabledIndexes.length;
        setActive(enabledIndexes[next]);
      };
      if (evt.key === "Escape") close();
      else if (evt.key === "ArrowDown") step(1);
      else if (evt.key === "ArrowUp") step(-1);
      else if (evt.key === "Enter" && activeRef.current >= 0) activate(entries[activeRef.current]);
      else {
        close();
        return;
      }
      evt.preventDefault();
      evt.stopPropagation();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    window.addEventListener("blur", close);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("blur", close);
    };
  }, [activate, close, enabledIndexes, entries, menu, setActive]);

  // Measure once mounted, then clamp into the viewport before paint.
  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el || !menu) return;
    const { width, height } = el.getBoundingClientRect();
    setPosition(
      clampMenuPosition(menu.x, menu.y, width, height, window.innerWidth, window.innerHeight)
    );
  }, [menu]);

  if (!shown || !mounted) return null;

  let entryIndex = -1;
  return (
    <div
      ref={menuRef}
      className="context-menu"
      role="menu"
      data-state={menu ? "open" : "closing"}
      style={{
        left: position?.left ?? shown.x,
        top: position?.top ?? shown.y,
        visibility: position ? "visible" : "hidden",
      }}
      // Keep focus and the text selection in the editor.
      onMouseDown={(e) => e.preventDefault()}
      onContextMenu={(e) => e.preventDefault()}
    >
      {shown.items.map((item, idx) => {
        if (item === "separator") {
          return <div key={`sep-${idx}`} className="context-menu-separator" role="separator" />;
        }
        entryIndex += 1;
        const index = entryIndex;
        return (
          <button
            key={item.action}
            type="button"
            role="menuitem"
            tabIndex={-1}
            className={`context-menu-item ${index === active ? "context-menu-item--active" : ""}`}
            disabled={item.disabled}
            aria-disabled={item.disabled}
            onMouseEnter={() => setActive(item.disabled ? -1 : index)}
            onClick={() => activate(item)}
          >
            <span>{item.label}</span>
            {item.shortcut && <kbd className="context-menu-shortcut">{item.shortcut}</kbd>}
          </button>
        );
      })}
    </div>
  );
}
