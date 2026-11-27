/**
 * Setting for Obsidian-style multi-file top tabs (`Settings → Workspace`).
 * Off by default to preserve the single-document canvas; when enabled, opening
 * pages/files adds tabs in the fixed top titlebar and `Ctrl+W` / `⌘W` closes
 * the active tab.
 */

export const TABS_ENABLED_STORAGE_KEY = "quiet.tabsEnabled";
export const DEFAULT_TABS_ENABLED = false;

type StorageLike = Pick<Storage, "getItem" | "setItem">;

export function loadTabsEnabled(storage: StorageLike = window.localStorage): boolean {
  try {
    return storage.getItem(TABS_ENABLED_STORAGE_KEY) === "true";
  } catch {
    return DEFAULT_TABS_ENABLED;
  }
}

export function saveTabsEnabled(
  enabled: boolean,
  storage: StorageLike = window.localStorage
): void {
  try {
    storage.setItem(TABS_ENABLED_STORAGE_KEY, enabled ? "true" : "false");
  } catch {
    // Ignore storage errors in private mode.
  }
}
