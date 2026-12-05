/**
 * Interface language preference (`Settings → Appearance`).
 *
 * `"system"` follows the OS / WebView locale (`navigator.language` /
 * `navigator.languages`); explicit `"en"` or `"zh"` pins the interface to
 * English or Simplified Chinese and persists in `localStorage`.
 */

export type LanguagePreference = "system" | "en" | "zh";
export type Locale = "en" | "zh";

export const LANGUAGE_STORAGE_KEY = "quiet.language";
export const DEFAULT_LANGUAGE: LanguagePreference = "system";

type StorageLike = Pick<Storage, "getItem" | "setItem">;

export function detectSystemLocale(
  nav: Pick<Navigator, "language" | "languages"> | undefined = typeof navigator !== "undefined"
    ? navigator
    : undefined
): Locale {
  if (!nav) return "en";
  const langs = [nav.language, ...(nav.languages ?? [])].filter(Boolean);
  for (const lang of langs) {
    if (lang.toLowerCase().startsWith("zh")) return "zh";
  }
  return "en";
}

export function normalizeLanguagePreference(raw: unknown): LanguagePreference {
  if (typeof raw !== "string") return DEFAULT_LANGUAGE;
  const v = raw.trim().toLowerCase();
  if (v === "zh" || v === "zh-cn" || v === "zh-hans") return "zh";
  if (v === "en" || v === "en-us" || v === "en-gb") return "en";
  return DEFAULT_LANGUAGE;
}

export function resolveLocale(
  pref: LanguagePreference,
  nav?: Pick<Navigator, "language" | "languages">
): Locale {
  if (pref === "zh") return "zh";
  if (pref === "en") return "en";
  return detectSystemLocale(nav);
}

export function loadLanguagePreference(
  storage: StorageLike = window.localStorage
): LanguagePreference {
  try {
    return normalizeLanguagePreference(storage.getItem(LANGUAGE_STORAGE_KEY));
  } catch {
    return DEFAULT_LANGUAGE;
  }
}

export function saveLanguagePreference(
  pref: LanguagePreference,
  storage: StorageLike = window.localStorage
): void {
  try {
    storage.setItem(LANGUAGE_STORAGE_KEY, normalizeLanguagePreference(pref));
  } catch {
    // Ignore storage errors in private mode.
  }
}

export function applyDocumentLanguage(locale: Locale): void {
  if (typeof document !== "undefined") {
    document.documentElement.lang = locale === "zh" ? "zh-CN" : "en";
  }
}
