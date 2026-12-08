import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "@quiet/editor-canvas/icons";
import { ICON_SM, ICON_STROKE } from "../ui/icons";

export interface CustomSelectOption {
  value: string;
  label: string;
  hint?: string;
  fontFamily?: string;
}

interface CustomSelectProps {
  id?: string;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  options: readonly CustomSelectOption[];
  value: string;
  onChange: (value: string) => void;
  className?: string;
}

interface PopoverPos {
  top?: number;
  bottom?: number;
  left: number;
  minWidth: number;
}

function computePopoverPosition(trigger: HTMLElement, estimatedHeight = 260): PopoverPos {
  const rect = trigger.getBoundingClientRect();
  const minWidth = Math.max(rect.width, 220);
  const spaceBelow = window.innerHeight - rect.bottom - 12;
  const spaceAbove = rect.top - 12;
  const left = Math.max(12, Math.min(rect.right - minWidth, window.innerWidth - minWidth - 12));

  if (spaceBelow < estimatedHeight && spaceAbove > spaceBelow) {
    return {
      bottom: window.innerHeight - rect.top + 6,
      left,
      minWidth,
    };
  }
  return {
    top: rect.bottom + 6,
    left,
    minWidth,
  };
}

/**
 * Custom self-drawn dropdown select matching Quiet's warm Notion-inspired aesthetic.
 * Renders in a portal so it is never clipped inside scrollable modals.
 */
export function CustomSelect({
  id,
  ariaLabel,
  ariaLabelledBy,
  options,
  value,
  onChange,
  className = "",
}: CustomSelectProps) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<PopoverPos | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const selected = options.find((o) => o.value === value) ?? options[0];

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return;
    setPos(computePopoverPosition(triggerRef.current, Math.min(options.length * 46 + 12, 280)));
  }, [open, options.length]);

  useEffect(() => {
    if (!open) return;
    const updatePos = () => {
      if (triggerRef.current) {
        setPos(computePopoverPosition(triggerRef.current, Math.min(options.length * 46 + 12, 280)));
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("resize", updatePos);
    window.addEventListener("scroll", updatePos, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("resize", updatePos);
      window.removeEventListener("scroll", updatePos, true);
    };
  }, [open, options.length]);

  const popoverStyle: CSSProperties = pos
    ? {
        position: "fixed",
        top: pos.top,
        bottom: pos.bottom,
        left: pos.left,
        minWidth: pos.minWidth,
      }
    : {};

  return (
    <>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        className={`quiet-picker-trigger ${open ? "quiet-picker-trigger--open" : ""} ${className}`.trim()}
        onClick={() => setOpen((o) => !o)}
      >
        <span
          className="quiet-picker-trigger-label"
          style={selected?.fontFamily ? { fontFamily: selected.fontFamily } : undefined}
        >
          {selected?.label ?? ""}
        </span>
        <ChevronDown
          size={ICON_SM}
          strokeWidth={ICON_STROKE}
          className={`quiet-picker-chevron ${open ? "quiet-picker-chevron--open" : ""}`}
        />
      </button>

      {open &&
        pos &&
        createPortal(
          <div
            ref={menuRef}
            className="quiet-picker-popover"
            style={popoverStyle}
            role="listbox"
            aria-label={ariaLabel}
            aria-labelledby={ariaLabelledBy}
          >
            <div className="quiet-picker-list">
              {options.map((opt) => {
                const isSelected = opt.value === selected?.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    className={`quiet-picker-option ${
                      isSelected ? "quiet-picker-option--selected" : ""
                    }`}
                    onClick={() => {
                      onChange(opt.value);
                      setOpen(false);
                      triggerRef.current?.focus();
                    }}
                  >
                    <div className="quiet-picker-option-body">
                      <span
                        className="quiet-picker-option-label"
                        style={opt.fontFamily ? { fontFamily: opt.fontFamily } : undefined}
                      >
                        {opt.label}
                      </span>
                      {opt.hint && <span className="quiet-picker-option-hint">{opt.hint}</span>}
                    </div>
                    {isSelected && (
                      <Check
                        size={ICON_SM}
                        strokeWidth={ICON_STROKE}
                        className="quiet-picker-check"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
