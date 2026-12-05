import { describe, expect, it } from "vitest";
import {
  DEFAULT_LANGUAGE,
  LANGUAGE_STORAGE_KEY,
  detectSystemLocale,
  loadLanguagePreference,
  normalizeLanguagePreference,
  resolveLocale,
  saveLanguagePreference,
} from "./language";

function createMemoryStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
  };
}

describe("language setting", () => {
  it("normalizes variants and defaults to system", () => {
    expect(normalizeLanguagePreference(null)).toBe("system");
    expect(normalizeLanguagePreference("unknown")).toBe("system");
    expect(normalizeLanguagePreference("en")).toBe("en");
    expect(normalizeLanguagePreference("en-US")).toBe("en");
    expect(normalizeLanguagePreference("zh")).toBe("zh");
    expect(normalizeLanguagePreference("zh-CN")).toBe("zh");
    expect(normalizeLanguagePreference("zh-Hans")).toBe("zh");
  });

  it("detects system locale from navigator", () => {
    expect(detectSystemLocale({ language: "zh-CN", languages: ["zh-CN", "en-US"] })).toBe("zh");
    expect(detectSystemLocale({ language: "en-US", languages: ["en-US"] })).toBe("en");
    expect(detectSystemLocale({ language: "ja-JP", languages: ["ja-JP", "zh-Hans"] })).toBe("zh");
    expect(detectSystemLocale(undefined)).toBe("en");
  });

  it("resolves explicit overrides over system locale", () => {
    const zhNav = { language: "zh-CN", languages: ["zh-CN"] };
    const enNav = { language: "en-US", languages: ["en-US"] };
    expect(resolveLocale("system", zhNav)).toBe("zh");
    expect(resolveLocale("system", enNav)).toBe("en");
    expect(resolveLocale("en", zhNav)).toBe("en");
    expect(resolveLocale("zh", enNav)).toBe("zh");
  });

  it("persists and loads preference from storage", () => {
    const storage = createMemoryStorage();
    expect(loadLanguagePreference(storage)).toBe(DEFAULT_LANGUAGE);
    saveLanguagePreference("zh", storage);
    expect(storage.getItem(LANGUAGE_STORAGE_KEY)).toBe("zh");
    expect(loadLanguagePreference(storage)).toBe("zh");
    saveLanguagePreference("en", storage);
    expect(loadLanguagePreference(storage)).toBe("en");
  });
});
