import { describe, expect, it } from "vitest";
import {
  DEFAULT_STARTUP_PAGE,
  flattenPageTreeOptions,
  loadLastStartupPage,
  loadStartupPage,
  pageExistsInTree,
  saveStartupPage,
  startupPageToRoute,
} from "./startupPage";
import type { PageTreeNode } from "../types";

function makeStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
  };
}

const TREE: PageTreeNode[] = [
  {
    id: "P1",
    rel_path: "pages/Home.md",
    title: "Home",
    excerpt: "",
    sort_order: 0,
    char_count: 10,
    total_char_count: 20,
    children: [
      {
        id: "P1_1",
        rel_path: "pages/Home/Sub.md",
        title: "Subpage",
        excerpt: "",
        sort_order: 0,
        char_count: 10,
        total_char_count: 10,
        children: [],
      },
    ],
  },
];

describe("startupPage settings", () => {
  it("persists startup page per workspace and updates last startup cache", () => {
    const storage = makeStorage();
    expect(loadStartupPage("/ws/a", storage)).toEqual(DEFAULT_STARTUP_PAGE);

    saveStartupPage("/ws/a", { kind: "page", id: "P1" }, storage);
    expect(loadStartupPage("/ws/a", storage)).toEqual({ kind: "page", id: "P1" });
    expect(loadLastStartupPage(storage)).toEqual({ kind: "page", id: "P1" });
    expect(loadStartupPage("/ws/b", storage)).toEqual(DEFAULT_STARTUP_PAGE);

    expect(startupPageToRoute({ kind: "page", id: "P1" })).toEqual({ view: "page", id: "P1" });
    expect(startupPageToRoute({ kind: "stream" })).toEqual({ view: "stream" });
  });

  it("flattens nested page tree options and checks existence", () => {
    expect(pageExistsInTree(TREE, "P1_1")).toBe(true);
    expect(pageExistsInTree(TREE, "MISSING")).toBe(false);

    const opts = flattenPageTreeOptions(TREE);
    expect(opts).toHaveLength(2);
    expect(opts[0]).toEqual({ id: "P1", label: "Home", depth: 0 });
    expect(opts[1].id).toBe("P1_1");
    expect(opts[1].label).toContain("Subpage");
    expect(opts[1].depth).toBe(1);
  });
});
