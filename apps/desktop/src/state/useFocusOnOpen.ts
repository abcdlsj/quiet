import { useEffect, type RefObject } from "react";
import type { PresenceState } from "./usePresence";

/**
 * Focuses `ref` each time a presence-managed dialog opens.
 *
 * `usePresence` mounts the dialog one render after `open` turns true, so
 * focusing from an `[open]` effect races the mount. This waits until the
 * element exists, then focuses it on the next frame (after any editor that
 * handled the shortcut has finished reacting to it).
 */
export function useFocusOnOpen(
  ref: RefObject<HTMLElement | null>,
  open: boolean,
  presence: PresenceState,
  { select = false }: { select?: boolean } = {}
): void {
  const mounted = presence !== "unmounted";
  useEffect(() => {
    if (!open || !mounted) return;
    const frame = requestAnimationFrame(() => {
      const el = ref.current;
      if (!el) return;
      el.focus({ preventScroll: true });
      if (select && el instanceof HTMLInputElement) el.select();
    });
    return () => cancelAnimationFrame(frame);
  }, [open, mounted, ref, select]);
}
