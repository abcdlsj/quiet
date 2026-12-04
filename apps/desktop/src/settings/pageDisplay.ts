/**
 * Per-page display options (page "⋯" menu): content font and column width.
 *
 * Workspace pages keep them as page properties in their own frontmatter
 * (`page_font: serif`, `page_width: wide`), next to every other property, so
 * they travel with the file and survive reinstalls or a second machine.
 * External files are never rewritten for a view preference; their options
 * live in `localStorage`, keyed by absolute path. "default" (= no key) falls
 * back to the global Settings -> Typography choice and the standard width.
 */
import { CONTENT_FONT_PRESETS, fontStack } from "./typography";

export const PAGE_FONTS = ["default", "system", "space", "serif"] as const;
export const PAGE_WIDTHS = ["default", "wide", "full"] as const;
export type PageFont = (typeof PAGE_FONTS)[number];
export type PageWidth = (typeof PAGE_WIDTHS)[number];
/** Tri-state per-page section override: `"default"` inherits global Settings. */
export type PageSubpagesSetting = "default" | boolean;
export type PageLinkedReferencesSetting = "default" | boolean;

export interface PageDisplay {
  font: PageFont;
  width: PageWidth;
  /** Whether the bottom Subpages section is shown (`"default"` follows global Settings). */
  showSubpages: PageSubpagesSetting;
  /** Whether the bottom Linked References section is shown (`"default"` follows global Settings). */
  showLinkedReferences: PageLinkedReferencesSetting;
  /** Whether the floating indented heading outline (TOC) is shown (defaults to `false`). */
  showOutline: boolean;
}

export const DEFAULT_PAGE_DISPLAY: PageDisplay = {
  font: "default",
  width: "default",
  showSubpages: "default",
  showLinkedReferences: "default",
  showOutline: false,
};

/** Frontmatter keys; hidden from the properties list (the menu owns them). */
export const PAGE_FONT_KEY = "page_font";
export const PAGE_WIDTH_KEY = "page_width";
export const PAGE_SUBPAGES_KEY = "page_subpages";
export const PAGE_LINKED_REFERENCES_KEY = "page_linked_references";
export const PAGE_OUTLINE_KEY = "page_outline";
export const PAGE_DISPLAY_KEYS: readonly string[] = [
  PAGE_FONT_KEY,
  PAGE_WIDTH_KEY,
  PAGE_SUBPAGES_KEY,
  PAGE_LINKED_REFERENCES_KEY,
  PAGE_OUTLINE_KEY,
];

export const PAGE_FONT_LABELS: Record<PageFont, string> = {
  default: "Default",
  system: "System",
  space: "Space Grotesk",
  serif: "Serif (Songti)",
};

/** Compact labels shown inside the 4-column font tile grid to prevent 2-line wrapping. */
export const PAGE_FONT_SHORT_LABELS: Record<PageFont, string> = {
  default: "Default",
  system: "System",
  space: "Grotesk",
  serif: "Serif",
};

export const PAGE_WIDTH_LABELS: Record<PageWidth, string> = {
  default: "Default",
  wide: "Wide",
  full: "Full width",
};

/** Typography preset each page font maps to (the app's existing stacks).
 *
 * A per-page font mirrors the four content presets. Retired frontmatter
 * values (`sans`, `mono`, `inter`, `kai`) fold back to "default" (inherit the
 * global content font) instead of breaking old notes. */
const FONT_PRESET_ID: Record<Exclude<PageFont, "default">, string> = {
  system: "system",
  space: "space",
  serif: "serif",
};

function oneOf<T extends string>(values: readonly T[], raw: unknown): T {
  const v = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  return (values as readonly string[]).includes(v) ? (v as T) : values[0];
}

export function sanitizePageDisplay(input: unknown): PageDisplay {
  const raw = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const showSubpages: PageSubpagesSetting =
    raw.showSubpages === true
      ? true
      : raw.showSubpages === false
        ? false
        : "default";
  const showLinkedReferences: PageLinkedReferencesSetting =
    raw.showLinkedReferences === true
      ? true
      : raw.showLinkedReferences === false
        ? false
        : "default";
  return {
    font: oneOf(PAGE_FONTS, raw.font),
    width: oneOf(PAGE_WIDTHS, raw.width),
    showSubpages,
    showLinkedReferences,
    showOutline: raw.showOutline === true,
  };
}

/** Resolves effective subpages visibility: per-page explicit > global default. */
export function resolveShowSubpages(
  pageSetting: PageSubpagesSetting,
  globalDefault: boolean
): boolean {
  return pageSetting === "default" ? globalDefault : pageSetting;
}

/** Resolves effective linked references visibility: per-page explicit > global default. */
export function resolveShowLinkedReferences(
  pageSetting: PageLinkedReferencesSetting,
  globalDefault: boolean
): boolean {
  return pageSetting === "default" ? globalDefault : pageSetting;
}

/** Reads the options from a record's indexed frontmatter (`meta_json`). */
export function pageDisplayFromMeta(metaJson: string | null | undefined): PageDisplay {
  let meta: unknown = null;
  try {
    meta = JSON.parse(metaJson || "{}");
  } catch {
    meta = null;
  }
  const obj = (meta && typeof meta === "object" ? meta : {}) as Record<string, unknown>;
  return sanitizePageDisplay({
    font: obj[PAGE_FONT_KEY],
    width: obj[PAGE_WIDTH_KEY],
    showSubpages: obj[PAGE_SUBPAGES_KEY],
    showLinkedReferences: obj[PAGE_LINKED_REFERENCES_KEY],
    showOutline: obj[PAGE_OUTLINE_KEY],
  });
}

/** Frontmatter patch for `set_document_properties`; defaults remove the key (`null`). */
export function pageDisplayToFields(
  display: PageDisplay
): Record<string, string | boolean | null> {
  const d = sanitizePageDisplay(display);
  return {
    [PAGE_FONT_KEY]: d.font === "default" ? null : d.font,
    [PAGE_WIDTH_KEY]: d.width === "default" ? null : d.width,
    [PAGE_SUBPAGES_KEY]: d.showSubpages === "default" ? null : d.showSubpages,
    [PAGE_LINKED_REFERENCES_KEY]:
      d.showLinkedReferences === "default" ? null : d.showLinkedReferences,
    [PAGE_OUTLINE_KEY]: d.showOutline ? true : null,
  };
}

/** CSS font stack for a page font, or `null` to inherit the global content font. */
export function pageFontStack(font: PageFont): string | null {
  return font === "default" ? null : fontStack(CONTENT_FONT_PRESETS, FONT_PRESET_ID[font]);
}

// ---------------------------------------------------------------- external files

export const EXTERNAL_DISPLAY_STORAGE_KEY = "quiet.externalPageDisplay";
/** Oldest entries are dropped past this many remembered files. */
export const EXTERNAL_DISPLAY_MAX_ENTRIES = 200;

type StorageLike = Pick<Storage, "getItem" | "setItem">;

function loadExternalMap(storage: StorageLike): Record<string, PageDisplay> {
  try {
    const parsed = JSON.parse(storage.getItem(EXTERNAL_DISPLAY_STORAGE_KEY) || "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function loadExternalPageDisplay(
  path: string,
  storage: StorageLike = window.localStorage
): PageDisplay {
  return sanitizePageDisplay(loadExternalMap(storage)[path]);
}

export function saveExternalPageDisplay(
  path: string,
  display: PageDisplay,
  storage: StorageLike = window.localStorage
): void {
  const map = loadExternalMap(storage);
  delete map[path];
  const d = sanitizePageDisplay(display);
  // Re-insert last so key order doubles as recency for the cap below.
  if (
    d.font !== "default" ||
    d.width !== "default" ||
    d.showSubpages !== "default" ||
    d.showLinkedReferences !== "default" ||
    d.showOutline
  ) {
    map[path] = d;
  }
  const keys = Object.keys(map);
  for (const stale of keys.slice(0, Math.max(0, keys.length - EXTERNAL_DISPLAY_MAX_ENTRIES))) {
    delete map[stale];
  }
  try {
    storage.setItem(EXTERNAL_DISPLAY_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Storage may be unavailable (private mode / quota); the choice still applies for the session.
  }
}
