import { describe, expect, it } from "vitest";
import { resolveTypographyPreview } from "./typographyPreview";

describe("resolveTypographyPreview", () => {
  it("uses Lu Xun's 呐喊 for Chinese locales", () => {
    for (const locale of ["zh", "zh-CN", "zh-Hans-CN", "zh-TW", "zh_HK"]) {
      const sample = resolveTypographyPreview(locale);
      expect(sample.lang).toBe("zh-CN");
      expect(sample.title).toContain("呐喊");
      expect(sample.body).toContain("我在年青时候也曾经做过许多梦");
    }
  });

  it("uses Pride and Prejudice for English and fallback locales", () => {
    for (const locale of ["en", "en-US", "en-CN", "fr-FR", ""]) {
      const sample = resolveTypographyPreview(locale);
      expect(sample.lang).toBe("en");
      expect(sample.title).toContain("Pride and Prejudice");
      expect(sample.body).toContain("truth universally acknowledged");
    }
  });

  it("uses the first preferred language when given a locale list", () => {
    expect(resolveTypographyPreview(["en-CN", "zh-Hans-CN"]).lang).toBe("en");
    expect(resolveTypographyPreview(["zh-Hans-CN", "en-US"]).lang).toBe("zh-CN");
    expect(resolveTypographyPreview(["ja-JP", "en-US"]).lang).toBe("ja");
  });
});
