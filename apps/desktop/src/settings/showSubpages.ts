/**
 * Global default setting for whether pages display the bottom Subpages section
 * (`Settings → Appearance`). On by default (`true`); individual pages can still
 * override this via their `⋯` Page Options menu (`page_subpages: true | false`),
 * which always takes precedence over the global default.
 */
import { createContext, useContext } from "react";

export const SHOW_SUBPAGES_STORAGE_KEY = "quiet.showSubpages";
export const DEFAULT_SHOW_SUBPAGES = true;

type StorageLike = Pick<Storage, "getItem" | "setItem">;

export function loadShowSubpages(
  storage: StorageLike = window.localStorage
): boolean {
  try {
    const raw = storage.getItem(SHOW_SUBPAGES_STORAGE_KEY);
    if (raw === "true") return true;
    if (raw === "false") return false;
    return DEFAULT_SHOW_SUBPAGES;
  } catch {
    return DEFAULT_SHOW_SUBPAGES;
  }
}

export function saveShowSubpages(
  show: boolean,
  storage: StorageLike = window.localStorage
): void {
  try {
    storage.setItem(SHOW_SUBPAGES_STORAGE_KEY, show ? "true" : "false");
  } catch {
    // Ignore storage errors in private mode.
  }
}

export const ShowSubpagesContext = createContext<boolean>(DEFAULT_SHOW_SUBPAGES);

export function useShowSubpages(): boolean {
  return useContext(ShowSubpagesContext);
}
