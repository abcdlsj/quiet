import { describe, expect, it } from "vitest";
import {
  DEFAULT_METADATA_VISIBILITY,
  METADATA_VISIBILITY_STORAGE_KEY,
  isDefaultMetadataVisibility,
  loadMetadataVisibility,
  sanitizeMetadataVisibility,
  saveMetadataVisibility,
} from "./metadataVisibility";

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

describe("metadataVisibility setting", () => {
  it("hides Location and Agent processed by default while keeping Characters visible", () => {
    expect(DEFAULT_METADATA_VISIBILITY.path).toBe(false);
    expect(DEFAULT_METADATA_VISIBILITY.agent_processed).toBe(false);
    expect(DEFAULT_METADATA_VISIBILITY.chars).toBe(true);
    expect(DEFAULT_METADATA_VISIBILITY.created).toBe(true);
    expect(DEFAULT_METADATA_VISIBILITY.updated).toBe(true);
    expect(DEFAULT_METADATA_VISIBILITY.tags).toBe(true);
    expect(DEFAULT_METADATA_VISIBILITY.custom).toBe(true);
  });

  it("sanitizes partial or malformed values cleanly", () => {
    expect(sanitizeMetadataVisibility(null)).toEqual(DEFAULT_METADATA_VISIBILITY);
    expect(sanitizeMetadataVisibility({ chars: false, path: true, bogus: "yes" })).toEqual({
      ...DEFAULT_METADATA_VISIBILITY,
      chars: false,
      path: true,
    });
  });

  it("persists and reloads visibility preferences", () => {
    const storage = memoryStorage();
    expect(loadMetadataVisibility(storage)).toEqual(DEFAULT_METADATA_VISIBILITY);
    expect(isDefaultMetadataVisibility(DEFAULT_METADATA_VISIBILITY)).toBe(true);

    const custom = { ...DEFAULT_METADATA_VISIBILITY, chars: false, path: true };
    saveMetadataVisibility(custom, storage);
    expect(storage.data.has(METADATA_VISIBILITY_STORAGE_KEY)).toBe(true);
    expect(loadMetadataVisibility(storage)).toEqual(custom);
    expect(isDefaultMetadataVisibility(custom)).toBe(false);
  });
});
