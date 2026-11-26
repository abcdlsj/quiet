/** List presentation for note / page collections (persisted per collection). */
export type ListViewMode = "list" | "grid";

export const VIEW_MODE_STORAGE_PREFIX = "quiet.viewMode.";

type StorageLike = Pick<Storage, "getItem" | "setItem">;

function defaultStorage(): StorageLike | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/**
 * Reads the saved mode for `scope` (e.g. `stream`, `subpages:<pageId>`), falling
 * back to `fallbackScope` (e.g. the last choice for any page list) and then `list`.
 */
export function loadViewMode(
  scope: string,
  fallbackScope?: string,
  storage: StorageLike | null = defaultStorage()
): ListViewMode {
  const read = (key: string): ListViewMode | null => {
    try {
      const value = storage?.getItem(VIEW_MODE_STORAGE_PREFIX + key);
      return value === "list" || value === "grid" ? value : null;
    } catch {
      return null;
    }
  };
  return read(scope) ?? (fallbackScope ? read(fallbackScope) : null) ?? "list";
}

export function saveViewMode(
  scope: string,
  mode: ListViewMode,
  storage: StorageLike | null = defaultStorage(),
  alsoScope?: string
): void {
  try {
    storage?.setItem(VIEW_MODE_STORAGE_PREFIX + scope, mode);
    if (alsoScope) storage?.setItem(VIEW_MODE_STORAGE_PREFIX + alsoScope, mode);
  } catch {
    // Non-fatal: the choice still applies for this session.
  }
}
