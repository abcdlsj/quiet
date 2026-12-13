import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { mergeAttributes, Node } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { Bell, BellCheck, BellOff, Calendar, X } from "../icons";
import { useEditorDateFormat } from "../dateFormat";
import {
  computeMentionDateFireMs,
  formatLocalYmd,
  formatMentionDateLabel,
  formatMentionDateToken,
  parseMentionDateInput,
  reminderAfterMinutes,
  type MentionDateAttrs,
} from "../reminders";

function isInsideCheckedTaskItem(props: NodeViewProps): boolean {
  const { editor, getPos } = props;
  if (typeof getPos !== "function") return false;
  try {
    const pos = getPos();
    if (typeof pos !== "number") return false;
    const $pos = editor.state.doc.resolve(pos);
    for (let depth = $pos.depth; depth > 0; depth -= 1) {
      const ancestor = $pos.node(depth);
      if (ancestor.type.name === "taskItem" && ancestor.attrs?.checked === true) {
        return true;
      }
    }
  } catch {
    // Ignore transient position resolution issues during doc updates
  }
  return false;
}

interface PopoverCoords {
  top: number;
  left: number;
  placeAbove: boolean;
}

const POPOVER_WIDTH = 256;
const POPOVER_ESTIMATED_HEIGHT = 196;

function computePopoverCoords(el: HTMLElement): PopoverCoords {
  const rect = el.getBoundingClientRect();
  const vw = typeof window !== "undefined" ? window.innerWidth : 1200;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;
  const spaceBelow = vh - rect.bottom;
  const placeAbove = spaceBelow < POPOVER_ESTIMATED_HEIGHT && rect.top > spaceBelow;
  const top = placeAbove ? Math.max(8, rect.top - 6) : rect.bottom + 6;
  const left = Math.max(8, Math.min(rect.left, vw - POPOVER_WIDTH - 12));
  return { top, left, placeAbove };
}

function MentionDateNodeView(props: NodeViewProps) {
  const { node, selected, editor, updateAttributes } = props;
  const dateFormat = useEditorDateFormat();
  const attrs: MentionDateAttrs = {
    date: String(node.attrs.date || formatLocalYmd(new Date())),
    time: node.attrs.time ? String(node.attrs.time) : null,
    reminder: Boolean(node.attrs.reminder),
    dismissed: Boolean(node.attrs.dismissed),
  };

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [checkedInTask, setCheckedInTask] = useState(() => isInsideCheckedTaskItem(props));
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [coords, setCoords] = useState<PopoverCoords | null>(null);
  const [draft, setDraft] = useState("");
  const [invalid, setInvalid] = useState(false);
  const pillRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  // React to ancestor taskItem checkbox toggles (updating a parent node's attrs
  // does not automatically re-render nested React node views).
  useEffect(() => {
    const sync = () => {
      const next = isInsideCheckedTaskItem(props);
      setCheckedInTask((prev) => (prev === next ? prev : next));
    };
    sync();
    editor.on("transaction", sync);
    return () => {
      editor.off("transaction", sync);
    };
  }, [editor, props.getPos]);

  const isDismissed = attrs.reminder && Boolean(attrs.dismissed);
  const isDone = checkedInTask || isDismissed;
  const fireAtMs = useMemo(() => computeMentionDateFireMs(attrs), [attrs.date, attrs.time]);
  const isOverdue = attrs.reminder && !isDone && fireAtMs <= nowMs;
  const isUpcoming = attrs.reminder && !isDone && fireAtMs > nowMs;

  // Refresh overdue state every 30s for active upcoming reminders.
  useEffect(() => {
    if (!isUpcoming) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, [isUpcoming]);

  // Dismiss popover on outside click or Escape.
  useEffect(() => {
    if (!popoverOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as globalThis.Node | null;
      if (
        popoverRef.current?.contains(target) ||
        pillRef.current?.contains(target)
      ) {
        return;
      }
      setPopoverOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setPopoverOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [popoverOpen]);

  const label = useMemo(
    () => formatMentionDateLabel(attrs, dateFormat),
    [attrs.date, attrs.time, dateFormat]
  );

  const toneClass = isDone
    ? "is-done"
    : isOverdue
      ? "is-overdue"
      : isUpcoming
        ? "is-upcoming"
        : "is-plain";

  const handleTogglePopover = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!editor.isEditable) return;
    if (popoverOpen) {
      setPopoverOpen(false);
      return;
    }
    if (pillRef.current) {
      if (editor.isFocused) {
        editor.commands.blur();
      }
      setDraft(formatMentionDateLabel(attrs, dateFormat));
      setInvalid(false);
      setCoords(computePopoverCoords(pillRef.current));
      setPopoverOpen(true);
    }
  };

  const commitDraft = (closeOnSuccess: boolean, keepInvalidOnError: boolean) => {
    const parsed = parseMentionDateInput(draft, dateFormat, new Date(nowMs));
    if (!parsed) {
      if (keepInvalidOnError) {
        setInvalid(true);
      } else {
        setInvalid(false);
        setDraft(formatMentionDateLabel(attrs, dateFormat));
      }
      return;
    }
    setInvalid(false);
    updateAttributes({ date: parsed.date, time: parsed.time });
    setNowMs(Date.now());
    if (closeOnSuccess) {
      setPopoverOpen(false);
    } else {
      setDraft(
        formatMentionDateLabel(
          { date: parsed.date, time: parsed.time, reminder: attrs.reminder },
          dateFormat
        )
      );
    }
  };

  const applySnooze = (next: MentionDateAttrs) => {
    updateAttributes({ ...next, dismissed: false });
    setNowMs(Date.now());
    setPopoverOpen(false);
  };

  const tomorrowNine = () => {
    const now = new Date();
    const tmr = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    return {
      date: formatLocalYmd(tmr),
      time: "09:00",
      reminder: true,
    };
  };

  return (
    <NodeViewWrapper as="span" className="quiet-mention-date-wrap" contentEditable={false}>
      <button
        ref={pillRef}
        type="button"
        className={`quiet-mention-date ${toneClass} ${selected ? "is-selected" : ""}`}
        title={formatMentionDateToken(attrs)}
        data-mention-date={attrs.date}
        data-mention-reminder={attrs.reminder ? "true" : "false"}
        data-mention-state={isDone ? "done" : isOverdue ? "overdue" : isUpcoming ? "upcoming" : "plain"}
        onMouseDown={(e) => e.preventDefault()}
        onClick={handleTogglePopover}
      >
        <span className="quiet-mention-date-icon" aria-hidden="true">
          {attrs.reminder ? (
            isDone ? (
              <BellOff size={13} strokeWidth={2.0} />
            ) : (
              <Bell size={13} strokeWidth={2.2} />
            )
          ) : (
            <Calendar size={13} strokeWidth={1.9} />
          )}
        </span>
        <span className="quiet-mention-date-label tabular-nums">@{label}</span>
      </button>

      {popoverOpen && coords &&
        createPortal(
          <div
            ref={popoverRef}
            className={`quiet-date-popover ${coords.placeAbove ? "quiet-date-popover--above" : ""}`}
            style={{ top: `${coords.top}px`, left: `${coords.left}px` }}
            role="dialog"
            aria-label="Edit date and reminder"
          >
            <div className="quiet-date-popover-header">
              <span>Date & Reminder</span>
              <button
                type="button"
                className="quiet-date-popover-close"
                aria-label="Close"
                onClick={() => setPopoverOpen(false)}
              >
                <X size={13} strokeWidth={1.8} />
              </button>
            </div>

            <div className="quiet-date-popover-row">
              <input
                type="text"
                className="quiet-date-popover-input tabular-nums"
                aria-label={`Date and time (${dateFormat})`}
                aria-invalid={invalid || undefined}
                placeholder={dateFormat}
                title={`Format: ${dateFormat}`}
                value={draft}
                autoFocus
                onFocus={(e) => e.currentTarget.select()}
                onChange={(e) => {
                  setDraft(e.target.value);
                  if (invalid) setInvalid(false);
                }}
                onBlur={() => commitDraft(false, false)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    commitDraft(true, true);
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    setInvalid(false);
                    setPopoverOpen(false);
                  }
                }}
              />
              <span className="quiet-date-popover-format-hint">{dateFormat}</span>
            </div>

            <label className="quiet-date-popover-toggle">
              <span className="quiet-date-popover-toggle-label">
                <Bell size={13} strokeWidth={2.1} />
                <span>Remind me</span>
              </span>
              <input
                type="checkbox"
                checked={attrs.reminder}
                onChange={(e) => {
                  const nextRem = e.target.checked;
                  const nextTime = nextRem && !attrs.time ? "09:00" : attrs.time;
                  updateAttributes({
                    reminder: nextRem,
                    time: nextTime,
                    dismissed: nextRem ? Boolean(attrs.dismissed) : false,
                  });
                  setDraft(
                    formatMentionDateLabel(
                      { date: attrs.date, time: nextTime, reminder: nextRem },
                      dateFormat
                    )
                  );
                  setInvalid(false);
                  setNowMs(Date.now());
                }}
              />
            </label>

            {attrs.reminder && !checkedInTask && (
              <button
                type="button"
                className={`quiet-date-popover-dismiss ${isDismissed ? "is-dismissed" : ""}`}
                onClick={() => {
                  updateAttributes({ dismissed: !isDismissed });
                  setNowMs(Date.now());
                  setPopoverOpen(false);
                }}
              >
                {isDismissed ? (
                  <>
                    <Bell size={13} strokeWidth={1.9} />
                    <span>Restore reminder</span>
                  </>
                ) : (
                  <>
                    <BellCheck size={13} strokeWidth={1.9} />
                    <span>Mark as done</span>
                  </>
                )}
              </button>
            )}

            {attrs.reminder && (
              <div className="quiet-date-popover-snooze">
                <span className="quiet-date-popover-snooze-label">Snooze</span>
                <div className="quiet-date-popover-snooze-btns">
                  <button
                    type="button"
                    onClick={() => applySnooze(reminderAfterMinutes(15))}
                  >
                    +15m
                  </button>
                  <button
                    type="button"
                    onClick={() => applySnooze(reminderAfterMinutes(60))}
                  >
                    +1h
                  </button>
                  <button
                    type="button"
                    onClick={() => applySnooze(tomorrowNine())}
                  >
                    Tomorrow 09:00
                  </button>
                </div>
              </div>
            )}
          </div>,
          document.body
        )}
    </NodeViewWrapper>
  );
}

export const MentionDateExtension = Node.create({
  name: "mentionDate",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      date: {
        default: "",
        parseHTML: (el) => el.getAttribute("data-date") || "",
        renderHTML: (attrs) => ({ "data-date": attrs.date }),
      },
      time: {
        default: null,
        parseHTML: (el) => el.getAttribute("data-time") || null,
        renderHTML: (attrs) => (attrs.time ? { "data-time": attrs.time } : {}),
      },
      reminder: {
        default: false,
        parseHTML: (el) => el.getAttribute("data-reminder") === "true",
        renderHTML: (attrs) => ({
          "data-reminder": attrs.reminder ? "true" : "false",
        }),
      },
      dismissed: {
        default: false,
        parseHTML: (el) => el.getAttribute("data-dismissed") === "true",
        renderHTML: (attrs) => (attrs.dismissed ? { "data-dismissed": "true" } : {}),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-type="mention-date"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "span",
      mergeAttributes({ "data-type": "mention-date" }, HTMLAttributes),
    ];
  },

  renderText({ node }) {
    return formatMentionDateToken({
      date: String(node.attrs.date || ""),
      time: node.attrs.time ? String(node.attrs.time) : null,
      reminder: Boolean(node.attrs.reminder),
      dismissed: Boolean(node.attrs.dismissed),
    });
  },

  addNodeView() {
    return ReactNodeViewRenderer(MentionDateNodeView, {
      stopEvent: () => true,
    });
  },
});
