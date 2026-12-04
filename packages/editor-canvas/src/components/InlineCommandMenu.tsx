import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Editor } from "@tiptap/core";
import { Bell, Calendar, FileText, Hash } from "lucide-react";
import {
  detectInlineTrigger,
  filterMentionPages,
  filterSlashCommands,
  filterTagSuggestions,
  type InlineTriggerMatch,
  type SlashCommandGroup,
  type SlashCommandItem,
  type TagSuggestionItem,
} from "../commands/inlineCommands";
import {
  buildDateShortcuts,
  isDateFocusedQuery,
  type DateShortcutItem,
} from "../reminders";
import type { CreatedSubpageResult, MentionPageItem } from "../types";

function formatParentHint(parentTitle?: string): string | null {
  if (!parentTitle) return null;
  const trimmed = parentTitle.trim();
  if (!trimmed) return null;
  const chars = Array.from(trimmed);
  if (chars.length <= 12) return trimmed;
  return `${chars.slice(0, 11).join("")}…`;
}

type AtMenuEntry =
  | { kind: "date"; item: DateShortcutItem }
  | { kind: "page"; item: MentionPageItem };

export interface InlineCommandMenuProps {
  editor: Editor | null;
  isComposing: () => boolean;
  mentionPages: readonly MentionPageItem[];
  availableTags: readonly string[];
  onCreateSubpage?: (title?: string) => Promise<CreatedSubpageResult | null> | CreatedSubpageResult | null;
  onPickImage?: () => void;
  onPickFile?: () => void;
}

interface MenuPosition {
  top: number;
  left: number;
  placeAbove: boolean;
}

const MENU_MAX_HEIGHT = 320;
const MENU_WIDTH = 272;

function computeMenuPosition(editor: Editor, pos: number): MenuPosition | null {
  try {
    const coords = editor.view.coordsAtPos(pos);
    const viewportH = typeof window !== "undefined" ? window.innerHeight : 800;
    const viewportW = typeof window !== "undefined" ? window.innerWidth : 1200;
    const spaceBelow = viewportH - coords.bottom;
    const placeAbove = spaceBelow < Math.min(MENU_MAX_HEIGHT, 240) && coords.top > spaceBelow;
    const top = placeAbove ? Math.max(8, coords.top - 6) : coords.bottom + 6;
    const left = Math.max(8, Math.min(coords.left, viewportW - MENU_WIDTH - 12));
    return { top, left, placeAbove };
  } catch {
    return null;
  }
}

export function InlineCommandMenu({
  editor,
  isComposing,
  mentionPages,
  availableTags,
  onCreateSubpage,
  onPickImage,
  onPickFile,
}: InlineCommandMenuProps) {
  const [match, setMatch] = useState<InlineTriggerMatch | null>(null);
  const [position, setPosition] = useState<MenuPosition | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  // Tracks a dismissed trigger start position so Escape stays dismissed until caret leaves.
  const dismissedFromRef = useRef<number | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const slashAvailability = useMemo(
    () => ({
      onCreateSubpage,
      onPickImage,
      onPickFile,
      hasMentionPages: mentionPages.length > 0,
    }),
    [mentionPages.length, onCreateSubpage, onPickFile, onPickImage]
  );

  const slashItems: SlashCommandItem[] = useMemo(() => {
    if (match?.trigger !== "/") return [];
    return filterSlashCommands(match.query, slashAvailability);
  }, [match, slashAvailability]);

  const pageItems: MentionPageItem[] = useMemo(() => {
    if (match?.trigger !== "@") return [];
    return filterMentionPages(mentionPages, match.query);
  }, [match, mentionPages]);

  const dateItems: DateShortcutItem[] = useMemo(() => {
    if (match?.trigger !== "@") return [];
    return buildDateShortcuts(match.query);
  }, [match]);

  const dateSectionFirst = useMemo(() => {
    if (match?.trigger !== "@") return false;
    return isDateFocusedQuery(match.query) || pageItems.length === 0;
  }, [match, pageItems.length]);

  const atEntries: AtMenuEntry[] = useMemo(() => {
    if (match?.trigger !== "@") return [];
    const datePart: AtMenuEntry[] = dateItems.map((item) => ({ kind: "date", item }));
    const pagePart: AtMenuEntry[] = pageItems.map((item) => ({ kind: "page", item }));
    return dateSectionFirst ? [...datePart, ...pagePart] : [...pagePart, ...datePart];
  }, [dateItems, dateSectionFirst, match?.trigger, pageItems]);

  // Omit parent hint when every visible page shares the exact same immediate parent.
  const hideRedundantParentHint = useMemo(() => {
    if (pageItems.length <= 1) return false;
    const first = pageItems[0]?.parentTitle?.trim();
    if (!first) return false;
    return pageItems.every((p) => p.parentTitle?.trim() === first);
  }, [pageItems]);

  const tagItems: TagSuggestionItem[] = useMemo(() => {
    if (match?.trigger !== "#") return [];
    return filterTagSuggestions(availableTags, match.query);
  }, [availableTags, match]);

  const itemCount =
    match?.trigger === "/"
      ? slashItems.length
      : match?.trigger === "@"
        ? atEntries.length
        : match?.trigger === "#"
          ? tagItems.length
          : 0;

  const isVisible = Boolean(
    editor &&
      match &&
      position &&
      (match.trigger !== "#" || tagItems.length > 0) &&
      (match.trigger !== "@" || atEntries.length > 0)
  );

  const closeMenu = useCallback((rememberDismissed = false) => {
    setMatch((prev) => {
      if (rememberDismissed && prev) {
        dismissedFromRef.current = prev.from;
      }
      return null;
    });
    setPosition(null);
    setActiveIndex(0);
  }, []);

  const executeIndex = useCallback(
    (idx: number) => {
      if (!editor || !match) return;
      const range = { from: match.from, to: match.to };

      if (match.trigger === "/") {
        const item = slashItems[idx];
        if (!item) return;
        closeMenu(false);
        void item.run({
          editor,
          range,
          onCreateSubpage,
          onPickImage,
          onPickFile,
          hasMentionPages: mentionPages.length > 0,
        });
        return;
      }

      if (match.trigger === "@") {
        const entry = atEntries[idx];
        if (!entry) return;
        closeMenu(false);
        if (entry.kind === "date") {
          editor
            .chain()
            .focus()
            .deleteRange(range)
            .insertContent([
              {
                type: "mentionDate",
                attrs: entry.item.attrs,
              },
              { type: "text", text: " " },
            ])
            .run();
          return;
        }
        const page = entry.item;
        const label = page.title || "Untitled";
        editor
          .chain()
          .focus()
          .deleteRange(range)
          .insertContent([
            {
              type: "text",
              text: label,
              marks: [{ type: "link", attrs: { href: page.relPath } }],
            },
            { type: "text", text: " " },
          ])
          .run();
        return;
      }

      if (match.trigger === "#") {
        const tagItem = tagItems[idx];
        if (!tagItem) return;
        closeMenu(false);
        editor
          .chain()
          .focus()
          .deleteRange(range)
          .insertContent(`#${tagItem.tag} `)
          .run();
      }
    },
    [
      atEntries,
      closeMenu,
      editor,
      match,
      mentionPages.length,
      onCreateSubpage,
      onPickFile,
      onPickImage,
      slashItems,
      tagItems,
    ]
  );

  // Sync trigger state on editor updates & selection changes.
  useEffect(() => {
    if (!editor || !editor.isEditable) {
      closeMenu(false);
      return;
    }

    const evaluate = () => {
      if (
        !editor.isEditable ||
        !editor.isFocused ||
        isComposing() ||
        editor.view.composing
      ) {
        closeMenu(false);
        return;
      }

      const { selection } = editor.state;
      if (!selection.empty) {
        closeMenu(false);
        return;
      }

      if (editor.isActive("codeBlock") || editor.isActive("code") || editor.isActive("viewBlock")) {
        closeMenu(false);
        return;
      }

      const { $from } = selection;
      if (!$from.parent.isTextblock) {
        closeMenu(false);
        return;
      }

      const textBefore = $from.parent.textBetween(0, $from.parentOffset, "\0", "\0");
      const blockStart = $from.start();
      const detected = detectInlineTrigger(textBefore, blockStart);

      if (!detected) {
        dismissedFromRef.current = null;
        closeMenu(false);
        return;
      }

      if (dismissedFromRef.current === detected.from) {
        setMatch(null);
        setPosition(null);
        return;
      }
      dismissedFromRef.current = null;

      const pos = computeMenuPosition(editor, detected.from);
      if (!pos) {
        closeMenu(false);
        return;
      }

      setMatch((prev) => {
        if (!prev || prev.trigger !== detected.trigger || prev.query !== detected.query) {
          setActiveIndex(0);
        }
        return detected;
      });
      setPosition(pos);
    };

    const onBlur = () => {
      // Allow mouse clicks on the portal menu (which preventDefault on mousedown) to run first.
      closeMenu(false);
    };

    editor.on("selectionUpdate", evaluate);
    editor.on("update", evaluate);
    editor.on("blur", onBlur);

    return () => {
      editor.off("selectionUpdate", evaluate);
      editor.off("update", evaluate);
      editor.off("blur", onBlur);
    };
  }, [closeMenu, editor, isComposing]);

  // Clamp activeIndex if filtered list shrinks.
  useEffect(() => {
    if (activeIndex >= itemCount && itemCount > 0) {
      setActiveIndex(itemCount - 1);
    }
  }, [activeIndex, itemCount]);

  // Keep the highlighted item scrolled into view.
  useEffect(() => {
    if (!isVisible || !menuRef.current) return;
    const activeEl = menuRef.current.querySelector<HTMLElement>('[data-active="true"]');
    activeEl?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, isVisible]);

  // Capture-phase keyboard handler on the editor DOM while the menu is open.
  useEffect(() => {
    if (!editor || !isVisible) return;
    const dom = editor.view.dom;

    const onKeyDown = (evt: KeyboardEvent) => {
      if (evt.isComposing || isComposing()) return;

      if (evt.key === "Escape") {
        evt.preventDefault();
        evt.stopImmediatePropagation();
        closeMenu(true);
        return;
      }

      if (itemCount === 0) return;

      if (evt.key === "ArrowDown") {
        evt.preventDefault();
        evt.stopImmediatePropagation();
        setActiveIndex((prev) => (prev + 1) % itemCount);
        return;
      }

      if (evt.key === "ArrowUp") {
        evt.preventDefault();
        evt.stopImmediatePropagation();
        setActiveIndex((prev) => (prev - 1 + itemCount) % itemCount);
        return;
      }

      if (evt.key === "Enter" || evt.key === "Tab") {
        evt.preventDefault();
        evt.stopImmediatePropagation();
        executeIndex(activeIndex);
      }
    };

    dom.addEventListener("keydown", onKeyDown, true);
    return () => dom.removeEventListener("keydown", onKeyDown, true);
  }, [activeIndex, closeMenu, editor, executeIndex, isComposing, isVisible, itemCount]);

  if (!isVisible || !match || !position) return null;

  const groupedSlash: { group: SlashCommandGroup; entries: { item: SlashCommandItem; flatIndex: number }[] }[] = [];
  if (match.trigger === "/") {
    const groupOrder: SlashCommandGroup[] = ["Actions", "Blocks", "Media & Views"];
    let flatIdx = 0;
    for (const group of groupOrder) {
      const itemsInGroup = slashItems.filter((i) => i.group === group);
      if (itemsInGroup.length > 0) {
        groupedSlash.push({
          group,
          entries: itemsInGroup.map((item) => ({ item, flatIndex: flatIdx++ })),
        });
      }
    }
  }

  return createPortal(
    <div
      ref={menuRef}
      className={`quiet-command-menu ${position.placeAbove ? "quiet-command-menu--above" : ""}`}
      style={{ top: `${position.top}px`, left: `${position.left}px` }}
      role="listbox"
      aria-label={
        match.trigger === "/"
          ? "Slash commands"
          : match.trigger === "@"
            ? "Link to page"
            : "Insert tag"
      }
      onMouseDown={(e) => e.preventDefault()}
    >
      {match.trigger === "/" && (
        <>
          {groupedSlash.length === 0 ? (
            <div className="quiet-command-empty">No matching commands</div>
          ) : (
            groupedSlash.map(({ group, entries }) => (
              <div key={group} className="quiet-command-group">
                <div className="quiet-command-group-label">{group}</div>
                {entries.map(({ item, flatIndex }) => {
                  const Icon = item.Icon;
                  const active = flatIndex === activeIndex;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="option"
                      aria-selected={active}
                      data-active={active ? "true" : undefined}
                      className={`quiet-command-item ${active ? "is-active" : ""}`}
                      onMouseEnter={() => setActiveIndex(flatIndex)}
                      onClick={() => executeIndex(flatIndex)}
                    >
                      <span className="quiet-command-icon">
                        <Icon size={15} strokeWidth={1.75} />
                      </span>
                      <span className="quiet-command-label">{item.label}</span>
                      <span className="quiet-command-hint">{item.hint}</span>
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </>
      )}

      {match.trigger === "@" && (() => {
        const dateOffset = dateSectionFirst ? 0 : pageItems.length;
        const pageOffset = dateSectionFirst ? dateItems.length : 0;

        const dateSection =
          dateItems.length > 0 ? (
            <div key="dates" className="quiet-command-group">
              <div className="quiet-command-group-label">Date & Reminder</div>
              {dateItems.map((item, localIdx) => {
                const flatIdx = dateOffset + localIdx;
                const active = flatIdx === activeIndex;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="option"
                    aria-selected={active}
                    data-active={active ? "true" : undefined}
                    className={`quiet-command-item ${active ? "is-active" : ""}`}
                    onMouseEnter={() => setActiveIndex(flatIdx)}
                    onClick={() => executeIndex(flatIdx)}
                  >
                    <span className="quiet-command-icon">
                      {item.attrs.reminder ? (
                        <Bell size={15} strokeWidth={1.75} />
                      ) : (
                        <Calendar size={15} strokeWidth={1.75} />
                      )}
                    </span>
                    <span className="quiet-command-label">{item.label}</span>
                    {item.hint && <span className="quiet-command-hint">{item.hint}</span>}
                  </button>
                );
              })}
            </div>
          ) : null;

        const pageSection =
          pageItems.length > 0 ? (
            <div key="pages" className="quiet-command-group">
              <div className="quiet-command-group-label">Link to page</div>
              {pageItems.map((page, localIdx) => {
                const flatIdx = pageOffset + localIdx;
                const active = flatIdx === activeIndex;
                const parentHint = hideRedundantParentHint
                  ? null
                  : formatParentHint(page.parentTitle);
                return (
                  <button
                    key={page.id}
                    type="button"
                    role="option"
                    aria-selected={active}
                    data-active={active ? "true" : undefined}
                    className={`quiet-command-item ${active ? "is-active" : ""}`}
                    onMouseEnter={() => setActiveIndex(flatIdx)}
                    onClick={() => executeIndex(flatIdx)}
                  >
                    <span className="quiet-command-icon">
                      <FileText size={15} strokeWidth={1.75} />
                    </span>
                    <span className="quiet-command-label">{page.title || "Untitled"}</span>
                    {parentHint && <span className="quiet-command-hint">{parentHint}</span>}
                  </button>
                );
              })}
            </div>
          ) : null;

        return dateSectionFirst ? (
          <>
            {dateSection}
            {pageSection}
          </>
        ) : (
          <>
            {pageSection}
            {dateSection}
          </>
        );
      })()}

      {match.trigger === "#" && (
        <div className="quiet-command-group">
          <div className="quiet-command-group-label">Tags</div>
          {tagItems.map((item, idx) => {
            const active = idx === activeIndex;
            return (
              <button
                key={`${item.tag}-${item.isNew ? "new" : "existing"}`}
                type="button"
                role="option"
                aria-selected={active}
                data-active={active ? "true" : undefined}
                className={`quiet-command-item ${active ? "is-active" : ""}`}
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => executeIndex(idx)}
              >
                <span className="quiet-command-icon">
                  <Hash size={14} strokeWidth={1.75} />
                </span>
                <span className="quiet-command-label">{item.tag}</span>
                {item.isNew && <span className="quiet-command-hint">Create</span>}
              </button>
            );
          })}
        </div>
      )}
    </div>,
    document.body
  );
}
