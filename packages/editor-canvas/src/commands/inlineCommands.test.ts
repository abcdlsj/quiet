import { describe, expect, it } from "vitest";
import {
  detectInlineTrigger,
  filterMentionPages,
  filterSlashCommands,
  filterTagSuggestions,
} from "./inlineCommands";

describe("detectInlineTrigger", () => {
  it("detects /, @, # at start of line or after whitespace", () => {
    expect(detectInlineTrigger("/", 1)).toEqual({ trigger: "/", query: "", from: 1, to: 2 });
    expect(detectInlineTrigger("/tog", 1)).toEqual({ trigger: "/", query: "tog", from: 1, to: 5 });
    expect(detectInlineTrigger("hello @note", 10)).toEqual({
      trigger: "@",
      query: "note",
      from: 16,
      to: 21,
    });
    expect(detectInlineTrigger("tag #rus", 5)).toEqual({
      trigger: "#",
      query: "rus",
      from: 9,
      to: 13,
    });
  });

  it("ignores triggers embedded in URLs, headings, or mid-word", () => {
    expect(detectInlineTrigger("https://example.com/path", 1)).toBeNull();
    expect(detectInlineTrigger("email@example.com", 1)).toBeNull();
    expect(detectInlineTrigger("# Heading", 1)).toBeNull();
    expect(detectInlineTrigger("##", 1)).toBeNull();
    expect(detectInlineTrigger("foo#bar", 1)).toBeNull();
  });

  it("allows single space in slash commands like /new page", () => {
    expect(detectInlineTrigger("/new page", 1)).toEqual({
      trigger: "/",
      query: "new page",
      from: 1,
      to: 10,
    });
    expect(detectInlineTrigger("/a b c", 1)).toBeNull();
  });
});

describe("filterSlashCommands", () => {
  const fullAvail = {
    onCreateSubpage: () => null,
    onPickImage: () => {},
    onPickFile: () => {},
    hasMentionPages: true,
  };

  it("matches English, Chinese, and Pinyin keywords", () => {
    expect(filterSlashCommands("toggle", fullAvail).map((c) => c.id)).toContain("toggle");
    expect(filterSlashCommands("折叠", fullAvail).map((c) => c.id)).toContain("toggle");
    expect(filterSlashCommands("zhedie", fullAvail).map((c) => c.id)).toContain("toggle");
    expect(filterSlashCommands("待办", fullAvail).map((c) => c.id)).toContain("todo");
    expect(filterSlashCommands("子页面", fullAvail).map((c) => c.id)).toContain("page");
  });

  it("hides host-dependent commands when callbacks are absent", () => {
    const restricted = filterSlashCommands("", {
      onCreateSubpage: undefined,
      onPickImage: undefined,
      onPickFile: undefined,
      hasMentionPages: false,
    });
    const ids = restricted.map((c) => c.id);
    expect(ids).not.toContain("page");
    expect(ids).not.toContain("link");
    expect(ids).not.toContain("image");
    expect(ids).not.toContain("file");
    expect(ids).toContain("h1");
    expect(ids).toContain("toggle");
  });
});

describe("filterMentionPages & filterTagSuggestions", () => {
  it("filters pages by title and parentTitle", () => {
    const pages = [
      { id: "1", title: "狂人日记", relPath: "pages/呐喊/狂人日记.md", parentTitle: "呐喊" },
      { id: "2", title: "Architecture", relPath: "pages/Architecture.md" },
    ];
    expect(filterMentionPages(pages, "呐喊").map((p) => p.id)).toEqual(["1"]);
    expect(filterMentionPages(pages, "arch").map((p) => p.id)).toEqual(["2"]);
  });

  it("suggests existing tags and offers Create for novel tags", () => {
    const tags = ["work", "rust", "reading"];
    expect(filterTagSuggestions(tags, "ru")).toEqual([
      { tag: "rust", isNew: false },
      { tag: "ru", isNew: true },
    ]);
    expect(filterTagSuggestions(tags, "rust")).toEqual([{ tag: "rust", isNew: false }]);
  });
});
