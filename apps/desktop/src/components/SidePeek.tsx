import { useEffect, type ReactNode } from "react";
import type { PeekPhase } from "../state/peek";
import { exitDuration } from "../state/motion";

/** Must match the `quiet-peek-out` animation duration in app.css. */
export const PEEK_EXIT_MS = 200;

interface SidePeekProps {
  phase: PeekPhase;
  width: number;
  onClosed: () => void;
  children: ReactNode;
}

/**
 * Right-side slide-in panel hosting an editable document (Notion-style side
 * peek). Slides with transform only; it overlays the canvas, and the primary
 * pane is translated (never resized) to stay readable beside it.
 */
export function SidePeek({ phase, width, onClosed, children }: SidePeekProps) {
  useEffect(() => {
    if (phase !== "closing") return;
    const timer = window.setTimeout(onClosed, exitDuration(PEEK_EXIT_MS));
    return () => window.clearTimeout(timer);
  }, [onClosed, phase]);

  return (
    <aside
      className={`side-peek ${phase === "closing" ? "side-peek--closing" : ""}`}
      style={{ width: `${width}px` }}
      aria-label="Side peek"
    >
      {children}
    </aside>
  );
}
