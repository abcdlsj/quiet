import { describe, expect, it } from "vitest";
import { VIEW_MODE_STORAGE_PREFIX, loadViewMode, saveViewMode } from "./viewMode";

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    data,
  };
}

describe("view mode persistence", () => {
  it("defaults to list and round-trips per scope", () => {
    const s = memoryStorage();
    expect(loadViewMode("stream", undefined, s)).toBe("list");
    saveViewMode("stream", "grid", s);
    expect(loadViewMode("stream", undefined, s)).toBe("grid");
    expect(s.data.get(`${VIEW_MODE_STORAGE_PREFIX}stream`)).toBe("grid");
    expect(loadViewMode("subpages:P1", undefined, s)).toBe("list");
  });

  it("falls back to the shared scope and records both when asked", () => {
    const s = memoryStorage();
    saveViewMode("subpages:P1", "grid", s, "subpages");
    expect(loadViewMode("subpages:P1", "subpages", s)).toBe("grid");
    // A page never toggled inherits the last page-list choice.
    expect(loadViewMode("subpages:P2", "subpages", s)).toBe("grid");
    saveViewMode("subpages:P2", "list", s);
    expect(loadViewMode("subpages:P2", "subpages", s)).toBe("list");
  });

  it("ignores garbage values and unavailable storage", () => {
    const s = memoryStorage();
    s.setItem(`${VIEW_MODE_STORAGE_PREFIX}stream`, "masonry");
    expect(loadViewMode("stream", undefined, s)).toBe("list");
    const throwing = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    };
    expect(loadViewMode("stream", undefined, throwing)).toBe("list");
    expect(() => saveViewMode("stream", "grid", throwing)).not.toThrow();
    expect(loadViewMode("stream", undefined, null)).toBe("list");
  });
});
