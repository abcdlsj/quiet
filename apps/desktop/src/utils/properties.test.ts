import { describe, expect, it } from "vitest";
import { DEFAULT_METADATA_VISIBILITY } from "../settings/metadataVisibility";
import type { DocumentRecord, PageTreeNode } from "../types";
import {
  buildPageProperties,
  filterVisibleProperties,
  findAncestorTrail,
  humanizeKey,
} from "./properties";

const base: DocumentRecord = {
  id: "P1",
  rel_path: "pages/日食之影.md",
  kind: "page",
  parent_id: null,
  sort_order: 0,
  title: "日食之影",
  excerpt: "",
  is_truncated: false,
  char_count: 1234,
  tags: ["novel"],
  agent_processed: false,
  meta_json: JSON.stringify({
    id: "P1",
    title: "日食之影",
    created_at: "2026-01-01T00:00:00Z",
    tags: ["novel"],
    status: "drafting",
    target_words: 300000,
    pov: ["林测", "周烬"],
    published: false,
    empty: "",
    nested: { a: 1 },
    page_font: "serif",
    page_width: "wide",
  }),
  content_hash: "h",
  created_ms: 1_700_000_000_000,
  updated_ms: 1_700_000_500_000,
};

describe("buildPageProperties", () => {
  it("lists core metadata first (without Type), then extra frontmatter in file order, then location", () => {
    const props = buildPageProperties(base);
    expect(props.map((p) => p.label)).toEqual([
      "Created",
      "Updated",
      "Tags",
      "Characters",
      "Status",
      "Target words",
      "Pov",
      "Published",
      "Nested",
      "Location",
    ]);
  });

  it("types values for rendering and skips reserved and empty fields", () => {
    const byKey = Object.fromEntries(buildPageProperties(base).map((p) => [p.key, p]));
    expect(byKey["fm:target_words"].value).toEqual({ type: "number", value: 300000 });
    expect(byKey["fm:pov"].value).toEqual({ type: "tags", tags: ["林测", "周烬"] });
    expect(byKey["fm:published"].value).toEqual({ type: "boolean", value: false });
    expect(byKey["fm:nested"].value).toEqual({ type: "text", value: '{"a":1}' });
    expect(byKey["fm:empty"]).toBeUndefined();
    expect(byKey["fm:title"]).toBeUndefined();
    // Per-page display options belong to the page "⋯" menu, not the list.
    expect(byKey["fm:page_font"]).toBeUndefined();
    expect(byKey["fm:page_width"]).toBeUndefined();
    expect(byKey["fm:status"].custom).toBe(true);
    expect(byKey.created.custom).toBe(false);
  });

  it("shows agent status for threads and tolerates malformed meta_json", () => {
    const props = buildPageProperties({
      ...base,
      kind: "stream",
      tags: [],
      agent_processed: true,
      meta_json: "{oops",
    });
    expect(props.map((p) => p.key)).toEqual([
      "created",
      "updated",
      "chars",
      "agent_processed",
      "path",
    ]);
  });

  it("filters properties according to metadata visibility (hiding Location and Agent processed by default)", () => {
    const streamProps = buildPageProperties({
      ...base,
      kind: "stream",
      tags: ["daily"],
      agent_processed: true,
    });
    const visibleDefault = filterVisibleProperties(streamProps, DEFAULT_METADATA_VISIBILITY);
    expect(visibleDefault.map((p) => p.key)).not.toContain("path");
    expect(visibleDefault.map((p) => p.key)).not.toContain("agent_processed");
    expect(visibleDefault.map((p) => p.key)).toContain("chars");
    expect(visibleDefault.map((p) => p.key)).toContain("fm:status");

    const customHidden = filterVisibleProperties(streamProps, {
      ...DEFAULT_METADATA_VISIBILITY,
      chars: false,
      custom: false,
      path: true,
    });
    expect(customHidden.map((p) => p.key)).toEqual(["created", "updated", "tags", "path"]);
  });
});

describe("humanizeKey", () => {
  it("turns snake, kebab and camel case into sentence case", () => {
    expect(humanizeKey("chapter_range")).toBe("Chapter range");
    expect(humanizeKey("targetWords")).toBe("Target words");
    expect(humanizeKey("word-count")).toBe("Word count");
  });
});

describe("findAncestorTrail", () => {
  const node = (id: string, children: PageTreeNode[] = []): PageTreeNode => ({
    id,
    rel_path: `${id}.md`,
    title: id,
    excerpt: "",
    sort_order: 0,
    char_count: 0,
    total_char_count: 0,
    children,
  });
  const tree = [node("A", [node("B", [node("C")])]), node("D")];

  it("returns the ancestor chain root-first", () => {
    expect(findAncestorTrail(tree, "C").map((n) => n.id)).toEqual(["A", "B"]);
    expect(findAncestorTrail(tree, "D")).toEqual([]);
    expect(findAncestorTrail(tree, "missing")).toEqual([]);
  });
});
