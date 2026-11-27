import { describe, expect, it } from "vitest";
import {
  EXTERNAL_DISPLAY_MAX_ENTRIES,
  EXTERNAL_DISPLAY_STORAGE_KEY,
  loadExternalPageDisplay,
  pageDisplayFromMeta,
  pageDisplayToFields,
  pageFontStack,
  saveExternalPageDisplay,
  sanitizePageDisplay,
} from "./pageDisplay";
import { CONTENT_FONT_PRESETS, fontStack } from "./typography";

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    data,
  };
}

describe("page display options", () => {
  it("reads page_font / page_width from frontmatter, defaulting unknown values", () => {
    expect(pageDisplayFromMeta(JSON.stringify({ page_font: "serif", page_width: "wide" }))).toEqual({
      font: "serif",
      width: "wide",
    });
    expect(pageDisplayFromMeta(JSON.stringify({ page_font: "Comic", page_width: 3 }))).toEqual({
      font: "default",
      width: "default",
    });
    expect(pageDisplayFromMeta("not json")).toEqual({ font: "default", width: "default" });
    expect(sanitizePageDisplay({ font: " MONO ", width: "Full" })).toEqual({ font: "mono", width: "full" });
  });

  it("writes defaults as key removals so untouched pages keep clean frontmatter", () => {
    expect(pageDisplayToFields({ font: "default", width: "default" })).toEqual({
      page_font: null,
      page_width: null,
    });
    expect(pageDisplayToFields({ font: "mono", width: "full" })).toEqual({
      page_font: "mono",
      page_width: "full",
    });
  });

  it("maps fonts to the existing typography stacks and Default to the global setting", () => {
    expect(pageFontStack("default")).toBeNull();
    expect(pageFontStack("serif")).toBe(fontStack(CONTENT_FONT_PRESETS, "serif"));
    expect(pageFontStack("mono")).toBe(fontStack(CONTENT_FONT_PRESETS, "mono"));
    expect(pageFontStack("sans")).toBe(fontStack(CONTENT_FONT_PRESETS, "default"));
  });

  it("remembers external files by path in local storage, capped", () => {
    const storage = memoryStorage();
    saveExternalPageDisplay("/a.md", { font: "serif", width: "wide" }, storage);
    expect(loadExternalPageDisplay("/a.md", storage)).toEqual({ font: "serif", width: "wide" });
    expect(loadExternalPageDisplay("/b.md", storage)).toEqual({ font: "default", width: "default" });

    saveExternalPageDisplay("/a.md", { font: "default", width: "default" }, storage);
    expect(JSON.parse(storage.getItem(EXTERNAL_DISPLAY_STORAGE_KEY)!)).toEqual({});

    for (let i = 0; i <= EXTERNAL_DISPLAY_MAX_ENTRIES; i += 1) {
      saveExternalPageDisplay(`/f${i}.md`, { font: "mono", width: "default" }, storage);
    }
    const map = JSON.parse(storage.getItem(EXTERNAL_DISPLAY_STORAGE_KEY)!);
    expect(Object.keys(map)).toHaveLength(EXTERNAL_DISPLAY_MAX_ENTRIES);
    expect(map["/f0.md"]).toBeUndefined();
    expect(map[`/f${EXTERNAL_DISPLAY_MAX_ENTRIES}.md`]).toEqual({ font: "mono", width: "default" });
  });
});
