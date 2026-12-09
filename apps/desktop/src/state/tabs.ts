import type { ActiveRoute, DocumentDetail, PageTreeNode } from "../types";
import { baseName } from "../utils/pathQuery";

export interface WorkspaceTab {
  key: string;
  route: ActiveRoute;
  title: string;
}

export function tabKeyForRoute(route: ActiveRoute): string {
  switch (route.view) {
    case "stream":
      return "stream";
    case "page":
      return `page:${route.id}`;
    case "external":
      return `external:${route.path}`;
  }
}

export function findPageTitleInTree(nodes: PageTreeNode[], id: string): string | null {
  for (const node of nodes) {
    if (node.id === id) return node.title || "Untitled";
    const child = findPageTitleInTree(node.children, id);
    if (child !== null) return child;
  }
  return null;
}

export function defaultTitleForRoute(
  route: ActiveRoute,
  feedName: string,
  pageTree: PageTreeNode[],
  activeDoc?: DocumentDetail | null
): string {
  if (route.view === "stream") {
    return feedName;
  }
  if (route.view === "external") {
    const file = baseName(route.path) || route.path;
    return file.replace(/\.(md|markdown)$/i, "") || file;
  }
  if (activeDoc && activeDoc.record.id === route.id) {
    return activeDoc.record.title || "Untitled";
  }
  return findPageTitleInTree(pageTree, route.id) ?? "Untitled";
}

export function openRouteInTabs(
  tabs: WorkspaceTab[],
  route: ActiveRoute,
  title: string
): { tabs: WorkspaceTab[]; activeKey: string } {
  const key = tabKeyForRoute(route);
  const existingIdx = tabs.findIndex((t) => t.key === key);
  if (existingIdx >= 0) {
    const existing = tabs[existingIdx];
    const nextTitle = title && title !== "Untitled" ? title : existing.title;
    const nextTabs =
      existing.route === route && existing.title === nextTitle
        ? tabs
        : tabs.map((t, idx) => (idx === existingIdx ? { ...t, route, title: nextTitle } : t));
    return { tabs: nextTabs, activeKey: key };
  }
  return {
    tabs: [...tabs, { key, route, title: title || "Untitled" }],
    activeKey: key,
  };
}

export function closeTabInList(
  tabs: WorkspaceTab[],
  activeKey: string,
  targetKey: string,
  fallbackTab: WorkspaceTab
): { tabs: WorkspaceTab[]; activeKey: string; activeRoute: ActiveRoute } {
  const idx = tabs.findIndex((t) => t.key === targetKey);
  if (idx < 0) {
    const current = tabs.find((t) => t.key === activeKey) ?? tabs[0] ?? fallbackTab;
    return { tabs: tabs.length > 0 ? tabs : [fallbackTab], activeKey: current.key, activeRoute: current.route };
  }

  const remaining = tabs.filter((t) => t.key !== targetKey);
  if (remaining.length === 0) {
    return {
      tabs: [fallbackTab],
      activeKey: fallbackTab.key,
      activeRoute: fallbackTab.route,
    };
  }

  if (activeKey !== targetKey) {
    const current = remaining.find((t) => t.key === activeKey) ?? remaining[0];
    return {
      tabs: remaining,
      activeKey: current.key,
      activeRoute: current.route,
    };
  }

  const nextIdx = Math.min(idx, remaining.length - 1);
  const nextActive = remaining[nextIdx];
  return {
    tabs: remaining,
    activeKey: nextActive.key,
    activeRoute: nextActive.route,
  };
}

export function removeDeletedDocTabs(
  tabs: WorkspaceTab[],
  activeKey: string,
  deletedIds: ReadonlySet<string>,
  fallbackTab: WorkspaceTab
): { tabs: WorkspaceTab[]; activeKey: string; activeRoute: ActiveRoute; changed: boolean } {
  const remaining = tabs.filter(
    (t) => !(t.route.view === "page" && deletedIds.has(t.route.id))
  );
  if (remaining.length === tabs.length) {
    const current = tabs.find((t) => t.key === activeKey) ?? tabs[0] ?? fallbackTab;
    return { tabs, activeKey: current.key, activeRoute: current.route, changed: false };
  }
  if (remaining.length === 0) {
    return {
      tabs: [fallbackTab],
      activeKey: fallbackTab.key,
      activeRoute: fallbackTab.route,
      changed: true,
    };
  }
  const stillActive = remaining.find((t) => t.key === activeKey);
  const nextActive = stillActive ?? remaining[remaining.length - 1];
  return {
    tabs: remaining,
    activeKey: nextActive.key,
    activeRoute: nextActive.route,
    changed: true,
  };
}

export function syncTabTitles(
  tabs: WorkspaceTab[],
  feedName: string,
  pageTree: PageTreeNode[],
  activeDoc?: DocumentDetail | null
): WorkspaceTab[] {
  let changed = false;
  const next = tabs.map((tab) => {
    let resolved = tab.title;
    if (tab.route.view === "stream") {
      resolved = feedName;
    } else if (tab.route.view === "page") {
      if (activeDoc && activeDoc.record.id === tab.route.id) {
        resolved = activeDoc.record.title || "Untitled";
      } else {
        const treeTitle = findPageTitleInTree(pageTree, tab.route.id);
        if (treeTitle !== null) resolved = treeTitle;
      }
    }
    if (resolved !== tab.title) {
      changed = true;
      return { ...tab, title: resolved };
    }
    return tab;
  });
  return changed ? next : tabs;
}
