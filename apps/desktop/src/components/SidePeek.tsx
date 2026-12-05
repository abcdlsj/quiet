import { useEffect, useRef, useState, type ReactNode, type MouseEvent as ReactMouseEvent } from "react";
import type { PeekPhase } from "../state/peek";
import { exitDuration } from "../state/motion";
import { useT } from "../i18n";

/** Must match the `quiet-peek-out` animation duration in app.css. */
export const PEEK_EXIT_MS = 200;

/**
 * Floating overlays and peek-switching triggers where clicking should NOT dismiss
 * the side peek (e.g. fullscreen image lightbox, modals, context menus, card grid).
 */
const IGNORE_OUTSIDE_CLOSE_SELECTOR = [
  ".quiet-lightbox",
  ".modal-backdrop",
  ".context-menu",
  ".quiet-picker-popover",
  ".quiet-bubble-menu",
  ".note-card",
].join(", ");

interface SidePeekProps {
  phase: PeekPhase;
  width: number;
  onClose?: () => void;
  onClosed: () => void;
  onResizeWidth?: (nextWidth: number) => void;
  onResetWidth?: () => void;
  children: ReactNode;
}

/**
 * Right-side slide-in panel hosting an editable document (Notion-style side
 * peek). Supports dragging the left edge to widen/narrow and clicking outside
 * anywhere in the app to fold the panel away cleanly.
 */
export function SidePeek({
  phase,
  width,
  onClose,
  onClosed,
  onResizeWidth,
  onResetWidth,
  children,
}: SidePeekProps) {
  const t = useT();
  const asideRef = useRef<HTMLElement>(null);
  const [resizing, setResizing] = useState(false);

  useEffect(() => {
    if (phase !== "closing") return;
    const timer = window.setTimeout(onClosed, exitDuration(PEEK_EXIT_MS));
    return () => window.clearTimeout(timer);
  }, [onClosed, phase]);

  // Dismiss the side peek when clicking anywhere outside it in the app.
  useEffect(() => {
    if (phase !== "open" || !onClose || resizing) return;
    const onPointerDown = (evt: PointerEvent) => {
      if (evt.button !== 0 || evt.altKey) return;
      const target = evt.target as Element | null;
      if (!target) return;
      if (asideRef.current?.contains(target)) return;
      if (target.closest(IGNORE_OUTSIDE_CLOSE_SELECTOR)) return;
      onClose();
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [onClose, phase, resizing]);

  const handleStartResize = (evt: ReactMouseEvent) => {
    if (!onResizeWidth) return;
    evt.preventDefault();
    evt.stopPropagation();
    const startX = evt.clientX;
    const startWidth = width;
    setResizing(true);

    const onMove = (moveEvt: MouseEvent) => {
      // Dragging left increases the right-docked panel width.
      const next = startWidth + (startX - moveEvt.clientX);
      onResizeWidth(next);
    };
    const onUp = () => {
      setResizing(false);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  return (
    <aside
      ref={asideRef}
      className={`side-peek ${phase === "closing" ? "side-peek--closing" : ""} ${
        resizing ? "side-peek--resizing" : ""
      }`}
      style={{ width: `${width}px` }}
      aria-label={t.document.sidePeekAria}
    >
      {onResizeWidth && (
        <div
          className="side-peek-resizer"
          onMouseDown={handleStartResize}
          onDoubleClick={onResetWidth}
          role="separator"
          aria-orientation="vertical"
          aria-label={t.document.resizeSidePeekAria}
        />
      )}
      {children}
    </aside>
  );
}
