import { describe, expect, it } from "vitest";
import { TYPOGRAPHY_PREVIEW_LINES, TYPOGRAPHY_PREVIEW_TITLE } from "./typographyPreview";

describe("typographyPreview", () => {
  it("includes Chinese, English, and Japanese samples simultaneously", () => {
    expect(TYPOGRAPHY_PREVIEW_TITLE).toContain("Preview");
    expect(TYPOGRAPHY_PREVIEW_LINES.map((l) => l.lang)).toEqual(["zh-CN", "en", "ja"]);
    expect(TYPOGRAPHY_PREVIEW_LINES[0].text).toContain("我在年青时候也曾经做过许多梦");
    expect(TYPOGRAPHY_PREVIEW_LINES[1].text).toContain("truth universally acknowledged");
    expect(TYPOGRAPHY_PREVIEW_LINES[2].text).toContain("吾輩は猫である");
  });
});
