import { describe, expect, it } from "vitest";
import {
  DEFAULT_HIDE_MARKDOWN_TITLE,
  HIDE_MARKDOWN_TITLE_STORAGE_KEY,
  loadHideMarkdownTitle,
  saveHideMarkdownTitle,
} from "./markdownTitle";

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
  };
}

describe("hideMarkdownTitle setting", () => {
  it("defaults to true when unset or malformed", () => {
    const storage = createMemoryStorage();
    expect(loadHideMarkdownTitle(storage)).toBe(DEFAULT_HIDE_MARKDOWN_TITLE);
    expect(loadHideMarkdownTitle(storage)).toBe(true);

    storage.setItem(HIDE_MARKDOWN_TITLE_STORAGE_KEY, "invalid");
    expect(loadHideMarkdownTitle(storage)).toBe(true);
  });

  it("persists false and true cleanly", () => {
    const storage = createMemoryStorage();
    saveHideMarkdownTitle(false, storage);
    expect(storage.getItem(HIDE_MARKDOWN_TITLE_STORAGE_KEY)).toBe("false");
    expect(loadHideMarkdownTitle(storage)).toBe(false);

    saveHideMarkdownTitle(true, storage);
    expect(storage.getItem(HIDE_MARKDOWN_TITLE_STORAGE_KEY)).toBe("true");
    expect(loadHideMarkdownTitle(storage)).toBe(true);
  });
});
