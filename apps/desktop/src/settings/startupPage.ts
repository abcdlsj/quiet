/**
 * Customizable startup home view (`Settings → Workspace`).
 * Users may start on their note feed (Thread) or any workspace Page.
 * Stored per workspace path so switching workspaces never leaks stale page IDs.
 */
import type { ActiveRoute, PageTreeNode } from "../types";

export type StartupPageSetting =
  | { kind: "stream" }
  | { kind: "page"; id: string };

export const DEFAULT_STARTUP_PAGE: StartupPageSetting = { kind: "stream" };

export const STARTUP_PAGE_MAP_STORAGE_KEY = "quiet.startupPageByWorkspace";
export const STARTUP_PAGE_LAST_STORAGE_KEY = "quiet.startupPageLast";

type StorageLike = Pick<Storage, "getItem" | "setItem">;

export function sanitizeStartupPage(input: unknown): StartupPageSetting {
  if (
    input &&
    typeof input === "object" &&
    !Array.isArray(input) &&
    (input as Record<string, unknown>).kind === "page" &&
    typeof (input as Record<string, unknown>).id === "string"
  ) {
    const id = ((input as Record<string, unknown>).id as string).trim();
    if (id) return { kind: "page", id };
  }
  return { kind: "stream" };
}

export function isDefaultStartupPage(setting: StartupPageSetting): boolean {
  return setting.kind === "stream";
}

export function startupPageToRoute(setting: StartupPageSetting): ActiveRoute {
  return setting.kind === "page" ? { view: "page", id: setting.id } : { view: "stream" };
}

export function loadLastStartupPage(
  storage: StorageLike = window.localStorage
): StartupPageSetting {
  try {
    const raw = storage.getItem(STARTUP_PAGE_LAST_STORAGE_KEY);
    if (!raw) return DEFAULT_STARTUP_PAGE;
    return sanitizeStartupPage(JSON.parse(raw));
  } catch {
    return DEFAULT_STARTUP_PAGE;
  }
}

export function loadStartupPage(
  workspacePath: string,
  storage: StorageLike = window.localStorage
): StartupPageSetting {
  if (!workspacePath) return loadLastStartupPage(storage);
  try {
    const raw = storage.getItem(STARTUP_PAGE_MAP_STORAGE_KEY);
    if (!raw) return DEFAULT_STARTUP_PAGE;
    const map = JSON.parse(raw) as Record<string, unknown>;
    if (!map || typeof map !== "object" || Array.isArray(map)) {
      return DEFAULT_STARTUP_PAGE;
    }
    if (workspacePath in map) {
      return sanitizeStartupPage(map[workspacePath]);
    }
    // Fallback for legacy Windows extended-length verbatim path keys (`\\?\C:\...`).
    const legacyKey = workspacePath.startsWith("\\\\?\\")
      ? workspacePath.slice(4)
      : `\\\\?\\${workspacePath}`;
    if (legacyKey in map) {
      return sanitizeStartupPage(map[legacyKey]);
    }
    return DEFAULT_STARTUP_PAGE;
  } catch {
    return DEFAULT_STARTUP_PAGE;
  }
}

export function saveStartupPage(
  workspacePath: string,
  setting: StartupPageSetting,
  storage: StorageLike = window.localStorage
): void {
  const clean = sanitizeStartupPage(setting);
  try {
    storage.setItem(STARTUP_PAGE_LAST_STORAGE_KEY, JSON.stringify(clean));
    if (!workspacePath) return;
    let map: Record<string, StartupPageSetting> = {};
    const raw = storage.getItem(STARTUP_PAGE_MAP_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        map = parsed as Record<string, StartupPageSetting>;
      }
    }
    map[workspacePath] = clean;
    storage.setItem(STARTUP_PAGE_MAP_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage errors in private mode.
  }
}

export function pageExistsInTree(nodes: PageTreeNode[], id: string): boolean {
  for (const node of nodes) {
    if (node.id === id) return true;
    if (pageExistsInTree(node.children, id)) return true;
  }
  return false;
}

export interface StartupPageOption {
  id: string;
  label: string;
  depth: number;
}

export function flattenPageTreeOptions(
  nodes: PageTreeNode[],
  depth = 0
): StartupPageOption[] {
  const result: StartupPageOption[] = [];
  for (const node of nodes) {
    const prefix = depth > 0 ? `${"\u00A0\u00A0".repeat(depth)}↳ ` : "";
    result.push({
      id: node.id,
      label: `${prefix}${node.title || "Untitled"}`,
      depth,
    });
    if (node.children.length > 0) {
      result.push(...flattenPageTreeOptions(node.children, depth + 1));
    }
  }
  return result;
}
