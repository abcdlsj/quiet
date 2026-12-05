import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Editor } from "@tiptap/core";
import { Bell, Calendar, Clock, FileText, Hash, Search } from "lucide-react";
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
import { useEditorDateFormat } from "../dateFormat";
import { buildDateShortcuts, type DateShortcutItem } from "../reminders";
import { getEditorMessages, type EditorLocale } from "../i18n";
import type { CreatedSubpageResult, MentionPageItem } from "../types";

function formatParentHint(parentTitle?: string): string | null {
  if (!parentTitle) return null;
  const trimmed = parentTitle.trim();
  if (!trimmed) return null;
  const chars = Array.from(trimmed);
  if (chars.length <= 12) return trimmed;
  return `${chars.slice(0, 11).join("")}…`;
}

export interface InlineCommandMenuProps {
  editor: Editor | null;
  isComposing: () => boolean;
  mentionPages: readonly MentionPageItem[];
  availableTags: readonly string[];
  onCreateSubpage?: (title?: string) => Promise<CreatedSubpageResult | null> | CreatedSubpageResult | null;
  onPickImage?: () => void;
  onPickFile?: () => void;
  locale?: EditorLocale;
}

interface MenuPosition {
  top: number;
  left: number;
  placeAbove: boolean;
}

interface LinkPickerState {
  insertPos: number;
  position: MenuPosition;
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
  locale = "en",
}: InlineCommandMenuProps) {
  const m = getEditorMessages(locale).commands;
  const dateFormat = useEditorDateFormat();
  const [match, setMatch] = useState<InlineTriggerMatch | null>(null);
  const [position, setPosition] = useState<MenuPosition | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  // Tracks a dismissed trigger start position so Escape stays dismissed until caret leaves.
  const dismissedFromRef = useRef<number | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  // Dedicated page-link picker opened via `/link` command.
  const [linkPicker, setLinkPicker] = useState<LinkPickerState | null>(null);
  const [linkQuery, setLinkQuery] = useState("");
  const [linkActiveIndex, setLinkActiveIndex] = useState(0);
  const linkPickerRef = useRef<HTMLDivElement>(null);
  const linkInputRef = useRef<HTMLInputElement>(null);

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

  const dateItems: DateShortcutItem[] = useMemo(() => {
    if (match?.trigger !== "@") return [];
    return buildDateShortcuts(match.query, new Date(), dateFormat);
  }, [dateFormat, match]);

  const tagItems: TagSuggestionItem[] = useMemo(() => {
    if (match?.trigger !== "#") return [];
    return filterTagSuggestions(availableTags, match.query);
  }, [availableTags, match]);

  const linkPageItems: MentionPageItem[] = useMemo(() => {
    if (!linkPicker) return [];
    return filterMentionPages(mentionPages, linkQuery);
  }, [linkPicker, linkQuery, mentionPages]);

  // Omit parent hint when every visible page shares the exact same immediate parent.
  const hideRedundantParentHint = useMemo(() => {
    if (linkPageItems.length <= 1) return false;
    const first = linkPageItems[0]?.parentTitle?.trim();
    if (!first) return false;
    return linkPageItems.every((p) => p.parentTitle?.trim() === first);
  }, [linkPageItems]);

  const itemCount =
    match?.trigger === "/"
      ? slashItems.length
      : match?.trigger === "@"
        ? dateItems.length
        : match?.trigger === "#"
          ? tagItems.length
          : 0;

  const isVisible = Boolean(
    editor &&
      !linkPicker &&
      match &&
      position &&
      (match.trigger !== "#" || tagItems.length > 0) &&
      (match.trigger !== "@" || dateItems.length > 0)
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

  const closeLinkPicker = useCallback(
    (refocusEditor = false) => {
      setLinkPicker(null);
      setLinkQuery("");
      setLinkActiveIndex(0);
      if (refocusEditor && editor && !editor.isDestroyed) {
        editor.commands.focus();
      }
    },
    [editor]
  );

  const openLinkPagePicker = useCallback(
    (range: { from: number; to: number }) => {
      if (!editor || editor.isDestroyed) return;
      const pos = computeMenuPosition(editor, range.from);
      editor.chain().focus().deleteRange(range).run();
      if (!pos) return;
      setLinkQuery("");
      setLinkActiveIndex(0);
      setLinkPicker({ insertPos: range.from, position: pos });
    },
    [editor]
  );

  const insertPageLink = useCallback(
    (page: MentionPageItem) => {
      if (!editor || editor.isDestroyed || !linkPicker) return;
      const label = page.title || "Untitled";
      const targetPos = Math.max(0, Math.min(linkPicker.insertPos, editor.state.doc.content.size));
      setLinkPicker(null);
      setLinkQuery("");
      setLinkActiveIndex(0);
      editor
        .chain()
        .focus()
        .insertContentAt(targetPos, [
          {
            type: "text",
            text: label,
            marks: [{ type: "link", attrs: { href: page.relPath } }],
          },
          { type: "text", text: " " },
        ])
        .run();
    },
    [editor, linkPicker]
  );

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
          dateFormat,
          onCreateSubpage,
          onOpenLinkPagePicker: openLinkPagePicker,
          onPickImage,
          onPickFile,
          hasMentionPages: mentionPages.length > 0,
        });
        return;
      }

      if (match.trigger === "@") {
        const item = dateItems[idx];
        if (!item) return;
        closeMenu(false);
        if (item.kind === "timestamp") {
          editor.chain().focus().deleteRange(range).insertContent(`${item.text} `).run();
          return;
        }
        editor
          .chain()
          .focus()
          .deleteRange(range)
          .insertContent([
            {
              type: "mentionDate",
              attrs: item.attrs,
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
      closeMenu,
      dateFormat,
      dateItems,
      editor,
      match,
      mentionPages.length,
      onCreateSubpage,
      onPickFile,
      onPickImage,
      openLinkPagePicker,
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

  useEffect(() => {
    if (linkActiveIndex >= linkPageItems.length && linkPageItems.length > 0) {
      setLinkActiveIndex(linkPageItems.length - 1);
    }
  }, [linkActiveIndex, linkPageItems.length]);

  // Keep the highlighted item scrolled into view.
  useEffect(() => {
    if (!isVisible || !menuRef.current) return;
    const activeEl = menuRef.current.querySelector<HTMLElement>('[data-active="true"]');
    activeEl?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, isVisible]);

  useEffect(() => {
    if (!linkPicker || !linkPickerRef.current) return;
    const activeEl = linkPickerRef.current.querySelector<HTMLElement>('[data-active="true"]');
    activeEl?.scrollIntoView({ block: "nearest" });
  }, [linkActiveIndex, linkPicker]);

  // Auto-focus link picker search input & dismiss on outside click.
  useEffect(() => {
    if (!linkPicker) return;
    requestAnimationFrame(() => linkInputRef.current?.focus());
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as globalThis.Node | null;
      if (linkPickerRef.current?.contains(target)) return;
      closeLinkPicker(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [closeLinkPicker, linkPicker]);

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

  // Render `/link` Page Picker popover if active.
  if (linkPicker) {
    return createPortal(
      <div
        ref={linkPickerRef}
        className={`quiet-command-menu quiet-link-picker ${
          linkPicker.position.placeAbove ? "quiet-command-menu--above" : ""
        }`}
        style={{ top: `${linkPicker.position.top}px`, left: `${linkPicker.position.left}px` }}
        role="dialog"
        aria-label={m.slashLabels.link}
      >
        <div className="quiet-link-picker-search">
          <Search size={13} strokeWidth={1.8} aria-hidden="true" />
          <input
            ref={linkInputRef}
            type="text"
            className="quiet-link-picker-input"
            placeholder={m.linkPagePlaceholder}
            aria-label={m.linkPagePlaceholder}
            value={linkQuery}
            onChange={(e) => {
              setLinkQuery(e.target.value);
              setLinkActiveIndex(0);
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === "Escape") {
                e.preventDefault();
                closeLinkPicker(true);
              } else if (e.key === "ArrowDown" && linkPageItems.length > 0) {
                e.preventDefault();
                setLinkActiveIndex((prev) => (prev + 1) % linkPageItems.length);
              } else if (e.key === "ArrowUp" && linkPageItems.length > 0) {
                e.preventDefault();
                setLinkActiveIndex(
                  (prev) => (prev - 1 + linkPageItems.length) % linkPageItems.length
                );
              } else if ((e.key === "Enter" || e.key === "Tab") && linkPageItems.length > 0) {
                e.preventDefault();
                const chosen = linkPageItems[linkActiveIndex];
                if (chosen) insertPageLink(chosen);
              }
            }}
          />
        </div>
        {linkPageItems.length === 0 ? (
          <div className="quiet-command-empty">{m.noMatchingPages}</div>
        ) : (
          <div className="quiet-command-group" role="listbox" aria-label={m.pagesAria}>
            {linkPageItems.map((page, idx) => {
              const active = idx === linkActiveIndex;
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
                  onMouseEnter={() => setLinkActiveIndex(idx)}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => insertPageLink(page)}
                >
                  <span className="quiet-command-icon">
                    <FileText size={15} strokeWidth={1.75} />
                  </span>
                  <span className="quiet-command-label">{page.title || m.untitled}</span>
                  {parentHint && <span className="quiet-command-hint">{parentHint}</span>}
                </button>
              );
            })}
          </div>
        )}
      </div>,
      document.body
    );
  }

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
          ? m.slashAria
          : match.trigger === "@"
            ? m.dateAria
            : m.tagAria
      }
      onMouseDown={(e) => e.preventDefault()}
    >
      {match.trigger === "/" && (
        <>
          {groupedSlash.length === 0 ? (
            <div className="quiet-command-empty">{m.noMatchingCommands}</div>
          ) : (
            groupedSlash.map(({ group, entries }) => (
              <div key={group} className="quiet-command-group">
                <div className="quiet-command-group-label">{m.groups[group] ?? group}</div>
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
                        <Icon size={15} strokeWidth={item.id === "remind" ? 2.1 : 1.75} />
                      </span>
                      <span className="quiet-command-label">
                        {m.slashLabels[item.id] ?? item.label}
                      </span>
                      <span className="quiet-command-hint">{item.hint}</span>
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </>
      )}

      {match.trigger === "@" && (
        <div className="quiet-command-group">
          <div className="quiet-command-group-label">{m.dateAndReminder}</div>
          {dateItems.map((item, idx) => {
            const active = idx === activeIndex;
            const isTimestamp = item.kind === "timestamp";
            const isReminder = item.kind === "mentionDate" && item.attrs.reminder;
            return (
              <button
                key={item.id}
                type="button"
                role="option"
                aria-selected={active}
                data-active={active ? "true" : undefined}
                className={`quiet-command-item ${active ? "is-active" : ""}`}
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => executeIndex(idx)}
              >
                <span className="quiet-command-icon">
                  {isTimestamp ? (
                    <Clock size={15} strokeWidth={1.75} />
                  ) : isReminder ? (
                    <Bell size={15} strokeWidth={2.1} />
                  ) : (
                    <Calendar size={15} strokeWidth={1.75} />
                  )}
                </span>
                <span className="quiet-command-label">{item.label}</span>
                {item.hint && <span className="quiet-command-hint tabular-nums">{item.hint}</span>}
              </button>
            );
          })}
        </div>
      )}

      {match.trigger === "#" && (
        <div className="quiet-command-group">
          <div className="quiet-command-group-label">{m.tags}</div>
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
                {item.isNew && <span className="quiet-command-hint">{m.createTag}</span>}
              </button>
            );
          })}
        </div>
      )}
    </div>,
    document.body
  );
}
