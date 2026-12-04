import { PAGE_DISPLAY_KEYS } from "../settings/pageDisplay";
import type { MetadataFieldKey, MetadataVisibility } from "../settings/metadataVisibility";
import type { DocumentRecord, PageTreeNode } from "../types";

/** Frontmatter keys the core models explicitly (`DESIGN.md` §3.2); rendered as built-in rows. */
const RESERVED_KEYS = new Set([
  "id",
  "title",
  "created_at",
  "updated_at",
  "tags",
  "agent_processed",
  "favorite",
  "favorite_order",
]);

export type PropertyValue =
  | { type: "date"; ms: number }
  | { type: "tags"; tags: string[] }
  | { type: "number"; value: number }
  | { type: "boolean"; value: boolean }
  | { type: "text"; value: string }
  | { type: "path"; value: string };

export interface PageProperty {
  key: string;
  label: string;
  value: PropertyValue;
  /** `true` for user/agent frontmatter fields, `false` for core-indexed metadata. */
  custom: boolean;
}

/** `chapter_range` → `Chapter range`, `targetWords` → `Target words`. */
export function humanizeKey(key: string): string {
  const spaced = key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim()
    .toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

function toPropertyValue(raw: unknown): PropertyValue | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "boolean") return { type: "boolean", value: raw };
  if (typeof raw === "number" && Number.isFinite(raw)) return { type: "number", value: raw };
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    return trimmed ? { type: "text", value: trimmed } : null;
  }
  if (Array.isArray(raw)) {
    if (raw.length === 0) return null;
    if (raw.every((v) => typeof v === "string" || typeof v === "number")) {
      return { type: "tags", tags: raw.map(String) };
    }
    return { type: "text", value: JSON.stringify(raw) };
  }
  return { type: "text", value: JSON.stringify(raw) };
}

/**
 * Builds the ordered, read-only property list shown under a page title: core
 * metadata indexed by `quiet-core` first, then every extra frontmatter field in
 * file order (from `meta_json`).
 */
export function buildPageProperties(record: DocumentRecord): PageProperty[] {
  const props: PageProperty[] = [
    { key: "created", label: "Created", value: { type: "date", ms: record.created_ms }, custom: false },
    { key: "updated", label: "Updated", value: { type: "date", ms: record.updated_ms }, custom: false },
  ];
  if (record.tags.length > 0) {
    props.push({ key: "tags", label: "Tags", value: { type: "tags", tags: record.tags }, custom: false });
  }
  props.push({ key: "chars", label: "Characters", value: { type: "number", value: record.char_count }, custom: false });
  if (record.kind === "stream") {
    props.push({
      key: "agent_processed",
      label: "Agent processed",
      value: { type: "boolean", value: record.agent_processed },
      custom: false,
    });
  }

  let meta: unknown = null;
  try {
    meta = JSON.parse(record.meta_json || "{}");
  } catch {
    meta = null;
  }
  if (meta && typeof meta === "object" && !Array.isArray(meta)) {
    for (const [key, raw] of Object.entries(meta as Record<string, unknown>)) {
      // Display options are edited in the page "⋯" menu, not shown as rows.
      if (RESERVED_KEYS.has(key) || PAGE_DISPLAY_KEYS.includes(key)) continue;
      const value = toPropertyValue(raw);
      if (value) props.push({ key: `fm:${key}`, label: humanizeKey(key), value, custom: true });
    }
  }

  props.push({ key: "path", label: "Location", value: { type: "path", value: record.rel_path }, custom: false });
  return props;
}

/** Filters `buildPageProperties` output according to the user's metadata visibility settings. */
export function filterVisibleProperties(
  props: PageProperty[],
  visibility: MetadataVisibility
): PageProperty[] {
  return props.filter((prop) => {
    if (prop.custom) return visibility.custom;
    const key = prop.key as MetadataFieldKey;
    return key in visibility ? visibility[key] : true;
  });
}

/** Ancestor chain (root first, excluding the page itself) for breadcrumbs. */
export function findAncestorTrail(tree: PageTreeNode[], id: string): PageTreeNode[] {
  const walk = (nodes: PageTreeNode[], trail: PageTreeNode[]): PageTreeNode[] | null => {
    for (const node of nodes) {
      if (node.id === id) return trail;
      const found = walk(node.children, [...trail, node]);
      if (found) return found;
    }
    return null;
  };
  return walk(tree, []) ?? [];
}
