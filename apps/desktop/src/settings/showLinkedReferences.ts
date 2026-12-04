/**
 * Global default setting for whether pages display the bottom Linked References
 * (backlinks) section (`Settings → Appearance`). On by default (`true`);
 * individual pages can still override this via their `⋯` Page Options menu
 * (`page_linked_references: true | false`), which always takes precedence over
 * the global default.
 */
import { createContext, useContext } from "react";

export const SHOW_LINKED_REFERENCES_STORAGE_KEY = "quiet.showLinkedReferences";
export const DEFAULT_SHOW_LINKED_REFERENCES = true;

type StorageLike = Pick<Storage, "getItem" | "setItem">;

export function loadShowLinkedReferences(
  storage: StorageLike = window.localStorage
): boolean {
  try {
    const raw = storage.getItem(SHOW_LINKED_REFERENCES_STORAGE_KEY);
    if (raw === "true") return true;
    if (raw === "false") return false;
    return DEFAULT_SHOW_LINKED_REFERENCES;
  } catch {
    return DEFAULT_SHOW_LINKED_REFERENCES;
  }
}

export function saveShowLinkedReferences(
  show: boolean,
  storage: StorageLike = window.localStorage
): void {
  try {
    storage.setItem(SHOW_LINKED_REFERENCES_STORAGE_KEY, show ? "true" : "false");
  } catch {
    // Ignore storage errors in private mode.
  }
}

export const ShowLinkedReferencesContext = createContext<boolean>(
  DEFAULT_SHOW_LINKED_REFERENCES
);

export function useShowLinkedReferences(): boolean {
  return useContext(ShowLinkedReferencesContext);
}
