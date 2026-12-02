/**
 * User typography preferences (Settings → Typography).
 *
 * Interface and content are chosen independently and never share a picker:
 *
 * - **Interface**: Quiet default, System, Space Grotesk — the chrome stays on a
 *   short leash, and every option is either a macOS system face or bundled, so no
 *   preset can silently degrade to a "font not installed" fallback.
 * - **Content**: Quiet default, System, Space Grotesk, Serif — its own list, because
 *   the reading face is a different decision from the chrome. System stays available
 *   here on purpose: plenty of readers want the platform face and nothing else, so
 *   the list is "stick with what you know" (default / System) plus two characters
 *   (Space Grotesk, Serif).
 *
 * Content size and line height stay free values clamped to readable ranges.
 * Everything is applied live through CSS custom properties on `<html>` (consumed by
 * `@quiet/design-tokens` and `@quiet/editor-canvas`) and persisted in `localStorage`.
 */

export interface FontPreset {
  id: string;
  label: string;
  /** Short description shown under the select (what the preset is good for). */
  hint: string;
  stack: string;
}

const CJK_SANS = '"PingFang SC", "Hiragino Sans GB", "Noto Sans CJK SC", "Microsoft YaHei"';
const CJK_SERIF = '"Songti SC", "STSong", "Noto Serif CJK SC", "SimSun"';

/** Interface faces: exactly three, all guaranteed to render on any machine. */
export const UI_FONT_PRESETS: readonly FontPreset[] = [
  {
    id: "default",
    label: "Quiet default",
    hint: "Avenir Next for Latin and numbers, PingFang for Chinese.",
    stack: `"Avenir Next", -apple-system, BlinkMacSystemFont, ${CJK_SANS}, sans-serif`,
  },
  {
    id: "system",
    label: "System",
    hint: "San Francisco with the platform CJK fallback.",
    stack: `-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, ${CJK_SANS}, sans-serif`,
  },
  {
    id: "space",
    label: "Space Grotesk",
    hint: "Bundled characterful grotesque; PingFang for Chinese. Digits get a fixed-width feel.",
    stack: `"Space Grotesk", ${CJK_SANS}, -apple-system, sans-serif`,
  },
];

/** Reading faces: independent of the interface choice. */
export const CONTENT_FONT_PRESETS: readonly FontPreset[] = [
  UI_FONT_PRESETS[0],
  UI_FONT_PRESETS[1],
  UI_FONT_PRESETS[2],
  {
    id: "serif",
    label: "Serif (Songti)",
    hint: "New York for Latin, Songti for Chinese. Good for long-form reading.",
    stack: `"New York", "Iowan Old Style", Georgia, ${CJK_SERIF}, serif`,
  },
];

export interface TypographySettings {
  uiFont: string;
  contentFont: string;
  /** Content font size in CSS px. */
  contentSize: number;
  /** Unitless content line height. */
  contentLeading: number;
}

export const DEFAULT_TYPOGRAPHY: TypographySettings = {
  uiFont: "default",
  contentFont: "default",
  contentSize: 16,
  contentLeading: 1.75,
};

export const CONTENT_SIZE_RANGE = { min: 13, max: 22, step: 1 } as const;
export const CONTENT_LEADING_RANGE = { min: 1.4, max: 2.2, step: 0.05 } as const;

export const TYPOGRAPHY_STORAGE_KEY = "quiet.typography";

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function presetIdOr(presets: readonly FontPreset[], id: unknown, fallback: string): string {
  return typeof id === "string" && presets.some((p) => p.id === id) ? id : fallback;
}

/** Coerces untrusted (stored or user-provided) input into valid settings. */
export function sanitizeTypography(input: unknown): TypographySettings {
  const raw = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const size = Number(raw.contentSize);
  const leading = Number(raw.contentLeading);
  return {
    uiFont: presetIdOr(UI_FONT_PRESETS, raw.uiFont, DEFAULT_TYPOGRAPHY.uiFont),
    contentFont: presetIdOr(CONTENT_FONT_PRESETS, raw.contentFont, DEFAULT_TYPOGRAPHY.contentFont),
    contentSize: Number.isFinite(size)
      ? Math.round(clamp(size, CONTENT_SIZE_RANGE.min, CONTENT_SIZE_RANGE.max))
      : DEFAULT_TYPOGRAPHY.contentSize,
    contentLeading: Number.isFinite(leading)
      ? Math.round(clamp(leading, CONTENT_LEADING_RANGE.min, CONTENT_LEADING_RANGE.max) * 100) / 100
      : DEFAULT_TYPOGRAPHY.contentLeading,
  };
}

type StorageLike = Pick<Storage, "getItem" | "setItem">;

export function loadTypography(storage: StorageLike = window.localStorage): TypographySettings {
  try {
    const raw = storage.getItem(TYPOGRAPHY_STORAGE_KEY);
    return raw ? sanitizeTypography(JSON.parse(raw)) : { ...DEFAULT_TYPOGRAPHY };
  } catch {
    return { ...DEFAULT_TYPOGRAPHY };
  }
}

export function saveTypography(
  settings: TypographySettings,
  storage: StorageLike = window.localStorage
): void {
  try {
    storage.setItem(TYPOGRAPHY_STORAGE_KEY, JSON.stringify(sanitizeTypography(settings)));
  } catch {
    // Storage may be unavailable (private mode / quota); settings still apply for the session.
  }
}

export function fontStack(presets: readonly FontPreset[], id: string): string {
  return (presets.find((p) => p.id === id) ?? presets[0]).stack;
}

/** CSS custom properties that realise the settings (pure; used by `applyTypography`). */
export function typographyCssVars(settings: TypographySettings): Record<string, string> {
  const s = sanitizeTypography(settings);
  return {
    "--font-ui": fontStack(UI_FONT_PRESETS, s.uiFont),
    "--font-content": fontStack(CONTENT_FONT_PRESETS, s.contentFont),
    "--content-size": `${s.contentSize}px`,
    "--content-leading": String(s.contentLeading),
  };
}

export function applyTypography(
  settings: TypographySettings,
  root: HTMLElement = document.documentElement
): void {
  for (const [name, value] of Object.entries(typographyCssVars(settings))) {
    root.style.setProperty(name, value);
  }
}
