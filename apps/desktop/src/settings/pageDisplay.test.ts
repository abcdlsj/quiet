import { describe, expect, it } from "vitest";
import {
  EXTERNAL_DISPLAY_MAX_ENTRIES,
  EXTERNAL_DISPLAY_STORAGE_KEY,
  loadExternalPageDisplay,
  pageDisplayFromMeta,
  pageDisplayToFields,
  pageFontStack,
  resolveShowLinkedReferences,
  resolveShowSubpages,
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
  it("reads page_font / page_width / page_subpages / page_outline from frontmatter, defaulting unknown values", () => {
    expect(
      pageDisplayFromMeta(
        JSON.stringify({
          page_font: "space",
          page_width: "wide",
          page_subpages: false,
          page_linked_references: false,
          page_outline: true,
        })
      )
    ).toEqual({
      font: "space",
      width: "wide",
      showSubpages: false,
      showLinkedReferences: false,
      showOutline: true,
    });
    expect(pageDisplayFromMeta(JSON.stringify({ page_font: "Comic", page_width: 3 }))).toEqual({
      font: "default",
      width: "default",
      showSubpages: "default",
      showLinkedReferences: "default",
      showOutline: false,
    });
    expect(pageDisplayFromMeta("not json")).toEqual({
      font: "default",
      width: "default",
      showSubpages: "default",
      showLinkedReferences: "default",
      showOutline: false,
    });
    expect(sanitizePageDisplay({ font: " Space ", width: "Full" })).toEqual({
      font: "space",
      width: "full",
      showSubpages: "default",
      showLinkedReferences: "default",
      showOutline: false,
    });
    expect(resolveShowSubpages("default", true)).toBe(true);
    expect(resolveShowSubpages("default", false)).toBe(false);
    expect(resolveShowSubpages(true, false)).toBe(true);
    expect(resolveShowSubpages(false, true)).toBe(false);
    expect(resolveShowLinkedReferences("default", true)).toBe(true);
    expect(resolveShowLinkedReferences("default", false)).toBe(false);
    expect(resolveShowLinkedReferences(true, false)).toBe(true);
    expect(resolveShowLinkedReferences(false, true)).toBe(false);
  });

  it("writes defaults as key removals so untouched pages keep clean frontmatter", () => {
    expect(
      pageDisplayToFields({
        font: "default",
        width: "default",
        showSubpages: "default",
        showLinkedReferences: "default",
        showOutline: false,
      })
    ).toEqual({
      page_font: null,
      page_width: null,
      page_subpages: null,
      page_linked_references: null,
      page_outline: null,
    });
    expect(
      pageDisplayToFields({
        font: "space",
        width: "full",
        showSubpages: false,
        showLinkedReferences: false,
        showOutline: true,
      })
    ).toEqual({
      page_font: "space",
      page_width: "full",
      page_subpages: false,
      page_linked_references: false,
      page_outline: true,
    });
    expect(
      pageDisplayToFields({
        font: "default",
        width: "default",
        showSubpages: true,
        showLinkedReferences: true,
        showOutline: false,
      })
    ).toEqual({
      page_font: null,
      page_width: null,
      page_subpages: true,
      page_linked_references: true,
      page_outline: null,
    });
  });

  it("maps fonts to the existing typography stacks and Default to the global setting", () => {
    expect(pageFontStack("default")).toBeNull();
    expect(pageFontStack("system")).toBe(fontStack(CONTENT_FONT_PRESETS, "system"));
    expect(pageFontStack("space")).toBe(fontStack(CONTENT_FONT_PRESETS, "space"));
    expect(pageFontStack("serif")).toBe(fontStack(CONTENT_FONT_PRESETS, "serif"));
    // Retired preset ids from older frontmatter fold back to inheriting the global font.
    expect(sanitizePageDisplay({ font: "sans" }).font).toBe("default");
    expect(sanitizePageDisplay({ font: "mono" }).font).toBe("default");
    expect(sanitizePageDisplay({ font: "inter" }).font).toBe("default");
  });

  it("remembers external files by path in local storage, capped", () => {
    const storage = memoryStorage();
    saveExternalPageDisplay(
      "/a.md",
      {
        font: "space",
        width: "wide",
        showSubpages: "default",
        showLinkedReferences: "default",
        showOutline: false,
      },
      storage
    );
    expect(loadExternalPageDisplay("/a.md", storage)).toEqual({
      font: "space",
      width: "wide",
      showSubpages: "default",
      showLinkedReferences: "default",
      showOutline: false,
    });
    expect(loadExternalPageDisplay("/b.md", storage)).toEqual({
      font: "default",
      width: "default",
      showSubpages: "default",
      showLinkedReferences: "default",
      showOutline: false,
    });

    saveExternalPageDisplay(
      "/a.md",
      {
        font: "default",
        width: "default",
        showSubpages: "default",
        showLinkedReferences: "default",
        showOutline: false,
      },
      storage
    );
    expect(JSON.parse(storage.getItem(EXTERNAL_DISPLAY_STORAGE_KEY)!)).toEqual({});

    for (let i = 0; i <= EXTERNAL_DISPLAY_MAX_ENTRIES; i += 1) {
      saveExternalPageDisplay(
        `/f${i}.md`,
        {
          font: "space",
          width: "default",
          showSubpages: "default",
          showLinkedReferences: "default",
          showOutline: false,
        },
        storage
      );
    }
    const map = JSON.parse(storage.getItem(EXTERNAL_DISPLAY_STORAGE_KEY)!);
    expect(Object.keys(map)).toHaveLength(EXTERNAL_DISPLAY_MAX_ENTRIES);
    expect(map["/f0.md"]).toBeUndefined();
    expect(map[`/f${EXTERNAL_DISPLAY_MAX_ENTRIES}.md`]).toEqual({
      font: "space",
      width: "default",
      showSubpages: "default",
      showLinkedReferences: "default",
      showOutline: false,
    });
  });
});
