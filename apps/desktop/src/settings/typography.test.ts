import { describe, expect, it } from "vitest";
import {
  CONTENT_FONT_PRESETS,
  DEFAULT_TYPOGRAPHY,
  TYPOGRAPHY_STORAGE_KEY,
  UI_FONT_PRESETS,
  applyTypography,
  loadTypography,
  sanitizeTypography,
  saveTypography,
  typographyCssVars,
} from "./typography";

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => {
      data.set(k, v);
    },
    data,
  };
}

describe("font preset catalogue", () => {
  it("caps the interface at three families that work without extra installs", () => {
    expect(UI_FONT_PRESETS.map((p) => p.id)).toEqual(["default", "system", "space"]);
    expect(new Set(UI_FONT_PRESETS.map((p) => p.id)).size).toBe(UI_FONT_PRESETS.length);
  });

  it("keeps the content list independent from the interface list", () => {
    const uiIds = UI_FONT_PRESETS.map((p) => p.id);
    const contentIds = CONTENT_FONT_PRESETS.map((p) => p.id);
    expect(CONTENT_FONT_PRESETS).not.toBe(UI_FONT_PRESETS);
    expect(contentIds).toEqual(["default", "system", "space", "serif"]);
    expect(uiIds).toContain("system");
    // System is a first-class reading choice: many readers want the platform face.
    expect(contentIds).toContain("system");
    expect(new Set(contentIds).size).toBe(contentIds.length);
  });

  it("bundles Space Grotesk instead of assuming it is installed", () => {
    for (const presets of [UI_FONT_PRESETS, CONTENT_FONT_PRESETS]) {
      const space = presets.find((p) => p.id === "space")!;
      expect(space.stack.startsWith('"Space Grotesk"')).toBe(true);
      expect(space.hint).toMatch(/bundled/i);
    }
  });

  it("keeps retired preset ids out of the catalogue", () => {
    const ids = UI_FONT_PRESETS.map((p) => p.id);
    for (const retired of ["inter", "cjk", "serif", "kai", "mono", "grotesk"]) {
      expect(ids).not.toContain(retired);
    }
    expect(CONTENT_FONT_PRESETS.map((p) => p.id)).not.toContain("inter");
  });
});

describe("typography settings persistence", () => {
  it("returns defaults when nothing is stored or the payload is corrupt", () => {
    expect(loadTypography(memoryStorage())).toEqual(DEFAULT_TYPOGRAPHY);
    expect(
      loadTypography(memoryStorage({ [TYPOGRAPHY_STORAGE_KEY]: "{not json" }))
    ).toEqual(DEFAULT_TYPOGRAPHY);
  });

  it("round-trips valid settings through storage", () => {
    const storage = memoryStorage();
    const next = { uiFont: "system", contentFont: "space", contentSize: 18, contentLeading: 1.9 };
    saveTypography(next, storage);
    expect(JSON.parse(storage.data.get(TYPOGRAPHY_STORAGE_KEY)!)).toEqual(next);
    expect(loadTypography(storage)).toEqual(next);
  });

  it("drops unknown preset ids and clamps size and line height", () => {
    expect(
      sanitizeTypography({
        uiFont: "comic-sans",
        contentFont: "kai",
        contentSize: 64,
        contentLeading: 0.5,
      })
    ).toEqual({ uiFont: "default", contentFont: "default", contentSize: 22, contentLeading: 1.4 });
    expect(sanitizeTypography({ contentSize: "15.6", contentLeading: "1.666" })).toMatchObject({
      contentSize: 16,
      contentLeading: 1.67,
    });
    expect(sanitizeTypography(null)).toEqual(DEFAULT_TYPOGRAPHY);
  });

  it("survives storage that throws", () => {
    const throwing = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("quota");
      },
    };
    expect(loadTypography(throwing)).toEqual(DEFAULT_TYPOGRAPHY);
    expect(() => saveTypography(DEFAULT_TYPOGRAPHY, throwing)).not.toThrow();
  });
});

describe("typography CSS variables", () => {
  it("maps presets to font stacks and numeric values to CSS", () => {
    const vars = typographyCssVars({
      uiFont: "space",
      contentFont: "serif",
      contentSize: 17,
      contentLeading: 1.8,
    });
    expect(vars["--font-ui"]).toBe(UI_FONT_PRESETS.find((p) => p.id === "space")!.stack);
    expect(vars["--font-content"]).toBe(
      CONTENT_FONT_PRESETS.find((p) => p.id === "serif")!.stack
    );
    expect(vars["--content-size"]).toBe("17px");
    expect(vars["--content-leading"]).toBe("1.8");
  });

  it("every content stack keeps a CJK fallback", () => {
    for (const preset of CONTENT_FONT_PRESETS) {
      expect(preset.stack).toMatch(/PingFang|Songti|Kaiti|Noto/);
    }
  });

  it("applies the variables live to the root element", () => {
    const root = document.createElement("div");
    applyTypography({ ...DEFAULT_TYPOGRAPHY, contentSize: 19 }, root);
    expect(root.style.getPropertyValue("--content-size")).toBe("19px");
    expect(root.style.getPropertyValue("--font-content")).toContain("Avenir Next");
  });
});
