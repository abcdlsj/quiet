import { describe, expect, it } from "vitest";
import { baseName, looksLikeFilePath, matchPagePaths } from "./pathQuery";
import type { PageTreeNode } from "../types";

const node = (rel_path: string, children: PageTreeNode[] = []): PageTreeNode => ({
  id: rel_path,
  rel_path,
  title: baseName(rel_path).replace(/\.md$/, ""),
  excerpt: "",
  sort_order: 0,
  char_count: 0,
  total_char_count: 0,
  children,
});

const tree = [
  node("pages/日食之影.md", [node("pages/日食之影/第一卷.md")]),
  node("pages/Tech Notes.md"),
];

describe("looksLikeFilePath", () => {
  it("detects absolute, home, relative and .md queries", () => {
    for (const q of ["/Users/a", "~", "~/notes", "./a", "../b", "draft.md", "x.MARKDOWN"]) {
      expect(looksLikeFilePath(q)).toBe(true);
    }
    for (const q of ["rszy", "日食", "pages/foo", ".hidden", "md"]) {
      expect(looksLikeFilePath(q)).toBe(false);
    }
  });
});

describe("matchPagePaths", () => {
  it("matches workspace-relative paths with optional pages/ prefix and .md", () => {
    expect(matchPagePaths(tree, "pages/日食之影").map((m) => m.node.id)).toEqual([
      "pages/日食之影.md",
      "pages/日食之影/第一卷.md",
    ]);
    expect(matchPagePaths(tree, "日食之影/第").map((m) => m.node.id)).toEqual([
      "pages/日食之影/第一卷.md",
    ]);
    expect(matchPagePaths(tree, "tech notes.md").map((m) => m.node.id)).toEqual([
      "pages/Tech Notes.md",
    ]);
  });

  it("ignores plain keywords and filesystem paths", () => {
    expect(matchPagePaths(tree, "日食")).toEqual([]);
    expect(matchPagePaths(tree, "/pages/日食之影")).toEqual([]);
    expect(matchPagePaths(tree, "./pages/x")).toEqual([]);
  });
});
