/**
 * Configurable date & time display format (Settings → Appearance → Date format).
 *
 * Re-exports the pure formatting/parsing engine from `@quiet/editor-canvas` so
 * desktop chrome, metadata, and the inline editor share a single source of truth,
 * and adds `localStorage` persistence + React `DateFormatContext`.
 */
import { createContext, useContext } from "react";
import {
  DATE_FORMAT_STORAGE_KEY,
  DEFAULT_DATE_FORMAT,
  sanitizeDateFormat,
} from "@quiet/editor-canvas";

export {
  DATE_FORMAT_MAX_LENGTH,
  DATE_FORMAT_PRESETS,
  DATE_FORMAT_STORAGE_KEY,
  DEFAULT_DATE_FORMAT,
  dateOnlyPattern,
  formatWithPattern,
  isDateFormatPreset,
  parseWithPattern,
  patternHasTimeTokens,
  sanitizeDateFormat,
  type DateFormatPreset,
} from "@quiet/editor-canvas";

type StorageLike = Pick<Storage, "getItem" | "setItem">;

export function loadDateFormat(storage: StorageLike = window.localStorage): string {
  try {
    return sanitizeDateFormat(storage.getItem(DATE_FORMAT_STORAGE_KEY));
  } catch {
    return DEFAULT_DATE_FORMAT;
  }
}

export function saveDateFormat(
  pattern: string,
  storage: StorageLike = window.localStorage
): void {
  try {
    storage.setItem(DATE_FORMAT_STORAGE_KEY, sanitizeDateFormat(pattern));
  } catch {
    // Ignore storage errors in private mode.
  }
}

export const DateFormatContext = createContext<string>(DEFAULT_DATE_FORMAT);

export function useDateFormat(): string {
  return useContext(DateFormatContext);
}
