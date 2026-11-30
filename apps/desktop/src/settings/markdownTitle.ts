/**
 * Setting to hide a Markdown document's leading `# Title` heading from rendering
 * in the editor body (`Settings → Appearance`). On by default; when enabled,
 * the leading ATX H1 is hidden in views that already show a document title
 * header while remaining preserved verbatim on disk when saving edits.
 */
import { createContext, useContext } from "react";

export const HIDE_MARKDOWN_TITLE_STORAGE_KEY = "quiet.hideMarkdownTitle";
export const DEFAULT_HIDE_MARKDOWN_TITLE = true;

type StorageLike = Pick<Storage, "getItem" | "setItem">;

export function loadHideMarkdownTitle(
  storage: StorageLike = window.localStorage
): boolean {
  try {
    const raw = storage.getItem(HIDE_MARKDOWN_TITLE_STORAGE_KEY);
    if (raw === "true") return true;
    if (raw === "false") return false;
    return DEFAULT_HIDE_MARKDOWN_TITLE;
  } catch {
    return DEFAULT_HIDE_MARKDOWN_TITLE;
  }
}

export function saveHideMarkdownTitle(
  hide: boolean,
  storage: StorageLike = window.localStorage
): void {
  try {
    storage.setItem(HIDE_MARKDOWN_TITLE_STORAGE_KEY, hide ? "true" : "false");
  } catch {
    // Ignore storage errors in private mode.
  }
}

export const HideMarkdownTitleContext = createContext<boolean>(
  DEFAULT_HIDE_MARKDOWN_TITLE
);

export function useHideMarkdownTitle(): boolean {
  return useContext(HideMarkdownTitleContext);
}
