/**
 * Display name of the short-note feed (Settings → Appearance → Feed name).
 *
 * Only the user-facing label changes; internal identifiers, the on-disk
 * `stream/` folder and the `view: "stream"` route stay as they are. Persisted
 * in `localStorage` like the typography settings and provided to components
 * through `FeedNameContext`.
 */
import { createContext, useContext } from "react";

export const FEED_NAME_PRESETS = ["Memos", "Threads"] as const;
export const DEFAULT_FEED_NAME = FEED_NAME_PRESETS[0];
export const FEED_NAME_MAX_LENGTH = 24;
export const FEED_NAME_STORAGE_KEY = "quiet.feedName";

/** Trims, collapses whitespace, caps the length; empty or invalid input falls back to the default. */
export function sanitizeFeedName(input: unknown): string {
  if (typeof input !== "string") return DEFAULT_FEED_NAME;
  const collapsed = input.replace(/\s+/g, " ").trim();
  // Count code points so a CJK or emoji name is never cut mid-character.
  const capped = Array.from(collapsed).slice(0, FEED_NAME_MAX_LENGTH).join("").trim();
  return capped || DEFAULT_FEED_NAME;
}

export function isFeedNamePreset(name: string): boolean {
  return (FEED_NAME_PRESETS as readonly string[]).includes(name);
}

type StorageLike = Pick<Storage, "getItem" | "setItem">;

export function loadFeedName(storage: StorageLike = window.localStorage): string {
  try {
    return sanitizeFeedName(storage.getItem(FEED_NAME_STORAGE_KEY));
  } catch {
    return DEFAULT_FEED_NAME;
  }
}

export function saveFeedName(name: string, storage: StorageLike = window.localStorage): void {
  try {
    storage.setItem(FEED_NAME_STORAGE_KEY, sanitizeFeedName(name));
  } catch {
    // Storage may be unavailable (private mode / quota); the name still applies for the session.
  }
}

export const FeedNameContext = createContext<string>(DEFAULT_FEED_NAME);

export function useFeedName(): string {
  return useContext(FeedNameContext);
}
