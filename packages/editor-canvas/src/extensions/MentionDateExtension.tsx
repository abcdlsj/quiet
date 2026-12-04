import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { mergeAttributes, Node } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { Bell, BellRing, Calendar, X } from "lucide-react";
import {
  computeMentionDateFireMs,
  formatLocalYmd,
  formatMentionDateLabel,
  formatMentionDateToken,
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
const POPOVER_ESTIMATED_HEIGHT = 232;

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
  const attrs: MentionDateAttrs = {
    date: String(node.attrs.date || formatLocalYmd(new Date())),
    time: node.attrs.time ? String(node.attrs.time) : null,
    reminder: Boolean(node.attrs.reminder),
  };

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [coords, setCoords] = useState<PopoverCoords | null>(null);
  const pillRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  const isDone = isInsideCheckedTaskItem(props);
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
    () => formatMentionDateLabel(attrs, new Date(nowMs)),
    [attrs.date, attrs.time, nowMs]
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
      setCoords(computePopoverCoords(pillRef.current));
      setPopoverOpen(true);
    }
  };

  const applySnooze = (next: MentionDateAttrs) => {
    updateAttributes(next);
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
        onClick={handleTogglePopover}
      >
        <span className="quiet-mention-date-icon" aria-hidden="true">
          {isOverdue ? (
            <BellRing size={11} strokeWidth={1.85} />
          ) : attrs.reminder ? (
            <Bell size={11} strokeWidth={1.85} />
          ) : (
            <Calendar size={11} strokeWidth={1.85} />
          )}
        </span>
        <span className="quiet-mention-date-label">@{label}</span>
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
              <label className="quiet-date-popover-field">
                <span>Date</span>
                <input
                  type="date"
                  value={attrs.date}
                  onChange={(e) => {
                    if (e.target.value) {
                      updateAttributes({ date: e.target.value });
                    }
                  }}
                />
              </label>
            </div>

            <div className="quiet-date-popover-row">
              <label className="quiet-date-popover-field">
                <span>Time</span>
                <div className="quiet-date-popover-time-wrap">
                  <input
                    type="time"
                    value={attrs.time ?? ""}
                    onChange={(e) => {
                      const val = e.target.value.trim();
                      updateAttributes({ time: val || null });
                    }}
                  />
                  {attrs.time && (
                    <button
                      type="button"
                      className="quiet-date-popover-clear"
                      title="Clear time"
                      onClick={() => updateAttributes({ time: null })}
                    >
                      <X size={12} strokeWidth={1.8} />
                    </button>
                  )}
                </div>
              </label>
            </div>

            <label className="quiet-date-popover-toggle">
              <span className="quiet-date-popover-toggle-label">
                <Bell size={13} strokeWidth={1.8} />
                <span>Remind me</span>
              </span>
              <input
                type="checkbox"
                checked={attrs.reminder}
                onChange={(e) => {
                  const nextRem = e.target.checked;
                  updateAttributes({
                    reminder: nextRem,
                    time: nextRem && !attrs.time ? "09:00" : attrs.time,
                  });
                  setNowMs(Date.now());
                }}
              />
            </label>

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
    });
  },

  addNodeView() {
    return ReactNodeViewRenderer(MentionDateNodeView);
  },
});
