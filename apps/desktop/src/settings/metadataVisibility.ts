/**
 * Global metadata visibility settings (Settings → Metadata and Threads header menu).
 *
 * Controls which metadata fields are shown on document detail views (and matching
 * metadata items on the Threads timeline). Defaults hide `Location` and `Agent processed`
 * while keeping `Created`, `Updated`, `Tags`, `Characters`, and custom frontmatter fields visible.
 */
import { createContext, useContext } from "react";

export type MetadataFieldKey =
  | "created"
  | "updated"
  | "tags"
  | "chars"
  | "agent_processed"
  | "path"
  | "custom";

export type MetadataVisibility = Record<MetadataFieldKey, boolean>;

export interface MetadataFieldOption {
  key: MetadataFieldKey;
  label: string;
}

export const METADATA_FIELD_OPTIONS: readonly MetadataFieldOption[] = [
  { key: "created", label: "Created" },
  { key: "updated", label: "Updated" },
  { key: "tags", label: "Tags" },
  { key: "chars", label: "Characters" },
  { key: "agent_processed", label: "Agent processed" },
  { key: "path", label: "Location" },
  { key: "custom", label: "Custom fields" },
] as const;

export const DEFAULT_METADATA_VISIBILITY: MetadataVisibility = {
  created: true,
  updated: true,
  tags: true,
  chars: true,
  agent_processed: false,
  path: false,
  custom: true,
};

export const METADATA_VISIBILITY_STORAGE_KEY = "quiet.metadataVisibility";

export function sanitizeMetadataVisibility(input: unknown): MetadataVisibility {
  const result: MetadataVisibility = { ...DEFAULT_METADATA_VISIBILITY };
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return result;
  }
  const obj = input as Record<string, unknown>;
  for (const { key } of METADATA_FIELD_OPTIONS) {
    if (typeof obj[key] === "boolean") {
      result[key] = obj[key] as boolean;
    }
  }
  return result;
}

export function isDefaultMetadataVisibility(v: MetadataVisibility): boolean {
  return METADATA_FIELD_OPTIONS.every(
    ({ key }) => v[key] === DEFAULT_METADATA_VISIBILITY[key]
  );
}

type StorageLike = Pick<Storage, "getItem" | "setItem">;

export function loadMetadataVisibility(
  storage: StorageLike = window.localStorage
): MetadataVisibility {
  try {
    const raw = storage.getItem(METADATA_VISIBILITY_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_METADATA_VISIBILITY };
    return sanitizeMetadataVisibility(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_METADATA_VISIBILITY };
  }
}

export function saveMetadataVisibility(
  visibility: MetadataVisibility,
  storage: StorageLike = window.localStorage
): void {
  try {
    storage.setItem(
      METADATA_VISIBILITY_STORAGE_KEY,
      JSON.stringify(sanitizeMetadataVisibility(visibility))
    );
  } catch {
    // Ignore storage errors in private mode.
  }
}

export const MetadataVisibilityContext = createContext<MetadataVisibility>(
  DEFAULT_METADATA_VISIBILITY
);

export function useMetadataVisibility(): MetadataVisibility {
  return useContext(MetadataVisibilityContext);
}
