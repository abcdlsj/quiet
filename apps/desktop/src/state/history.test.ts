import { describe, expect, it } from "vitest";
import {
  canNavigateBack,
  canNavigateForward,
  createHistory,
  currentHistoryRoute,
  previousHistoryRoute,
  pruneDeletedPagesFromHistory,
  pushHistory,
  routesEqual,
  stepHistoryBack,
  stepHistoryForward,
} from "./history";

describe("navigation history", () => {
  it("tracks deep navigation and steps back/forward cleanly", () => {
    let state = createHistory({ view: "stream" });
    expect(canNavigateBack(state)).toBe(false);
    expect(previousHistoryRoute(state)).toBeNull();

    state = pushHistory(state, { view: "page", id: "P1" });
    state = pushHistory(state, { view: "page", id: "P2" });
    state = pushHistory(state, { view: "page", id: "P3" });

    expect(canNavigateBack(state)).toBe(true);
    expect(canNavigateForward(state)).toBe(false);
    expect(currentHistoryRoute(state)).toEqual({ view: "page", id: "P3" });
    expect(previousHistoryRoute(state)).toEqual({ view: "page", id: "P2" });

    state = stepHistoryBack(state);
    expect(currentHistoryRoute(state)).toEqual({ view: "page", id: "P2" });
    expect(canNavigateForward(state)).toBe(true);

    state = stepHistoryBack(state);
    expect(currentHistoryRoute(state)).toEqual({ view: "page", id: "P1" });

    state = stepHistoryForward(state);
    expect(currentHistoryRoute(state)).toEqual({ view: "page", id: "P2" });

    // Navigating to a new page truncates forward history.
    state = pushHistory(state, { view: "external", path: "/tmp/notes.md" });
    expect(canNavigateForward(state)).toBe(false);
    expect(previousHistoryRoute(state)).toEqual({ view: "page", id: "P2" });
  });

  it("ignores consecutive duplicate pushes", () => {
    let state = createHistory({ view: "stream" });
    state = pushHistory(state, { view: "stream" });
    expect(state.entries).toHaveLength(1);
    expect(canNavigateBack(state)).toBe(false);

    state = pushHistory(state, { view: "page", id: "P1" });
    state = pushHistory(state, { view: "page", id: "P1" });
    expect(state.entries).toHaveLength(2);
    expect(state.index).toBe(1);

    expect(routesEqual({ view: "stream" }, { view: "stream", focusId: "S1" })).toBe(false);
  });

  it("prunes deleted pages without leaving dead back targets", () => {
    let state = createHistory({ view: "stream" });
    state = pushHistory(state, { view: "page", id: "P1" });
    state = pushHistory(state, { view: "page", id: "P2" });

    // Deleting the active page lands on fallback while keeping valid prior page.
    const afterActiveDelete = pruneDeletedPagesFromHistory(
      state,
      new Set(["P2"]),
      { view: "stream" }
    );
    expect(currentHistoryRoute(afterActiveDelete)).toEqual({ view: "stream" });
    expect(previousHistoryRoute(afterActiveDelete)).toEqual({ view: "page", id: "P1" });

    // Deleting a non-active ancestor removes it and keeps current page active.
    const afterAncestorDelete = pruneDeletedPagesFromHistory(
      state,
      new Set(["P1"]),
      { view: "stream" }
    );
    expect(currentHistoryRoute(afterAncestorDelete)).toEqual({ view: "page", id: "P2" });
    expect(previousHistoryRoute(afterAncestorDelete)).toEqual({ view: "stream" });

    // Deleting the only navigated page collapses cleanly back to home.
    const singleHop = pushHistory(createHistory({ view: "stream" }), { view: "page", id: "P1" });
    const collapsed = pruneDeletedPagesFromHistory(
      singleHop,
      new Set(["P1"]),
      { view: "stream" }
    );
    expect(collapsed).toEqual({ entries: [{ view: "stream" }], index: 0 });
    expect(canNavigateBack(collapsed)).toBe(false);
  });
});
