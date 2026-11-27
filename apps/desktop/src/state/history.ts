import type { ActiveRoute } from "../types";

export interface NavigationHistory {
  entries: ActiveRoute[];
  index: number;
}

export function routesEqual(a: ActiveRoute, b: ActiveRoute): boolean {
  if (a.view !== b.view) return false;
  if (a.view === "stream" && b.view === "stream") {
    return (a.focusId ?? null) === (b.focusId ?? null);
  }
  if (a.view === "page" && b.view === "page") {
    return a.id === b.id;
  }
  if (a.view === "external" && b.view === "external") {
    return a.path === b.path;
  }
  return false;
}

export function createHistory(initial: ActiveRoute): NavigationHistory {
  return { entries: [initial], index: 0 };
}

export function currentHistoryRoute(state: NavigationHistory): ActiveRoute {
  return state.entries[state.index] ?? { view: "stream" };
}

export function previousHistoryRoute(state: NavigationHistory): ActiveRoute | null {
  return state.index > 0 ? (state.entries[state.index - 1] ?? null) : null;
}

export function canNavigateBack(state: NavigationHistory): boolean {
  return state.index > 0;
}

export function canNavigateForward(state: NavigationHistory): boolean {
  return state.index < state.entries.length - 1;
}

export function pushHistory(state: NavigationHistory, next: ActiveRoute): NavigationHistory {
  const current = state.entries[state.index];
  if (current && routesEqual(current, next)) {
    return state;
  }
  const sliced = state.entries.slice(0, state.index + 1);
  return {
    entries: [...sliced, next],
    index: sliced.length,
  };
}

export function stepHistoryBack(state: NavigationHistory): NavigationHistory {
  if (state.index <= 0) return state;
  return { ...state, index: state.index - 1 };
}

export function stepHistoryForward(state: NavigationHistory): NavigationHistory {
  if (state.index >= state.entries.length - 1) return state;
  return { ...state, index: state.index + 1 };
}

export function pruneDeletedPagesFromHistory(
  state: NavigationHistory,
  deletedIds: ReadonlySet<string>,
  fallbackRoute: ActiveRoute
): NavigationHistory {
  const isDeleted = (route: ActiveRoute) => route.view === "page" && deletedIds.has(route.id);
  const current = state.entries[state.index];
  const currentWasDeleted = Boolean(current && isDeleted(current));

  const filtered: ActiveRoute[] = [];
  let nextIndex = -1;

  for (let i = 0; i < state.entries.length; i += 1) {
    const entry = state.entries[i];
    if (isDeleted(entry)) continue;
    const last = filtered[filtered.length - 1];
    if (!last || !routesEqual(last, entry)) {
      filtered.push(entry);
    }
    if (i <= state.index) {
      nextIndex = filtered.length - 1;
    }
  }

  if (currentWasDeleted) {
    const prefix = nextIndex >= 0 ? filtered.slice(0, nextIndex + 1) : [];
    const last = prefix[prefix.length - 1];
    if (last && routesEqual(last, fallbackRoute)) {
      return { entries: prefix, index: prefix.length - 1 };
    }
    const entries = [...prefix, fallbackRoute];
    return { entries, index: entries.length - 1 };
  }

  if (filtered.length === 0) {
    return createHistory(fallbackRoute);
  }

  return {
    entries: filtered,
    index: Math.max(0, Math.min(nextIndex, filtered.length - 1)),
  };
}
