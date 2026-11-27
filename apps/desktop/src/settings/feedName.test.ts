import { describe, expect, it } from "vitest";
import {
  DEFAULT_FEED_NAME,
  FEED_NAME_MAX_LENGTH,
  FEED_NAME_STORAGE_KEY,
  isFeedNamePreset,
  loadFeedName,
  sanitizeFeedName,
  saveFeedName,
} from "./feedName";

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

describe("feed name setting", () => {
  it("defaults to Thread", () => {
    expect(DEFAULT_FEED_NAME).toBe("Thread");
    expect(loadFeedName(memoryStorage())).toBe("Thread");
  });

  it("trims and collapses whitespace", () => {
    expect(sanitizeFeedName("  Daily   log \n")).toBe("Daily log");
  });

  it("falls back to the default for empty or non-string input", () => {
    expect(sanitizeFeedName("")).toBe("Thread");
    expect(sanitizeFeedName("   ")).toBe("Thread");
    expect(sanitizeFeedName(null)).toBe("Thread");
    expect(sanitizeFeedName(42)).toBe("Thread");
  });

  it("caps the length by characters, not UTF-16 units", () => {
    expect(sanitizeFeedName("x".repeat(40))).toHaveLength(FEED_NAME_MAX_LENGTH);
    const cjk = "随笔".repeat(20);
    expect(Array.from(sanitizeFeedName(cjk))).toHaveLength(FEED_NAME_MAX_LENGTH);
    const emoji = "📝".repeat(30);
    expect(Array.from(sanitizeFeedName(emoji))).toHaveLength(FEED_NAME_MAX_LENGTH);
  });

  it("round-trips presets and custom names through storage", () => {
    const storage = memoryStorage();
    saveFeedName("Memos", storage);
    expect(storage.data.get(FEED_NAME_STORAGE_KEY)).toBe("Memos");
    expect(loadFeedName(storage)).toBe("Memos");

    saveFeedName("  随笔流  ", storage);
    expect(loadFeedName(storage)).toBe("随笔流");
  });

  it("sanitizes a tampered stored value", () => {
    const storage = memoryStorage({ [FEED_NAME_STORAGE_KEY]: `  ${"a".repeat(100)}  ` });
    expect(loadFeedName(storage)).toBe("a".repeat(FEED_NAME_MAX_LENGTH));
  });

  it("recognises presets", () => {
    expect(isFeedNamePreset("Thread")).toBe(true);
    expect(isFeedNamePreset("Memos")).toBe(true);
    expect(isFeedNamePreset("Journal")).toBe(false);
  });
});
