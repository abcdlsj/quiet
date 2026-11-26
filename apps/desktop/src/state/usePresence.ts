import { useEffect, useState } from "react";
import { exitDuration } from "./motion";

export type PresenceState = "entering" | "open" | "exiting" | "unmounted";

/**
 * Keeps an element mounted for `exitMs` after `open` turns false so an exit
 * animation (transform/opacity keyframes keyed off `data-state`) can play.
 * Under `prefers-reduced-motion` it unmounts immediately.
 */
export function usePresence(open: boolean, exitMs: number): PresenceState {
  const [state, setState] = useState<PresenceState>(open ? "open" : "unmounted");

  useEffect(() => {
    if (open) {
      setState((prev) => (prev === "open" ? prev : "entering"));
      return;
    }
    setState((prev) => (prev === "unmounted" ? prev : "exiting"));
    const timer = window.setTimeout(() => setState("unmounted"), exitDuration(exitMs));
    return () => window.clearTimeout(timer);
  }, [exitMs, open]);

  return state;
}
