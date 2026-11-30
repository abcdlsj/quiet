/**
 * Locale-aware typography preview copy for Settings -> Typography.
 *
 * Uses public-domain literary openings matched to the active language so the
 * preview reflects the user's configured language rather than a hardcoded
 * mixed-language snippet:
 * - Chinese (`zh*`): Lu Xun, 《呐喊·自序》 (1923)
 * - Japanese (`ja*`): Natsume Sōseki, 《吾輩は猫である》 (1905)
 * - English / default: Jane Austen, Pride and Prejudice (1813)
 */

export interface TypographyPreviewSample {
  lang: string;
  title: string;
  body: string;
}

const ZH_PREVIEW: TypographyPreviewSample = {
  lang: "zh-CN",
  title: "呐喊 · Preview",
  body: "我在年青时候也曾经做过许多梦，后来大半忘却了，但自己也并不以为可惜。所谓回忆者，虽说可以使人欢欣，有时也不免使人寂寞。",
};

const JA_PREVIEW: TypographyPreviewSample = {
  lang: "ja",
  title: "吾輩は猫である · Preview",
  body: "吾輩は猫である。名前はまだ無い。どこで生れたかとんと見当がつかぬ。何でも薄暗いじめじめした所でニャーニャー泣いていた事だけは記憶している。",
};

const EN_PREVIEW: TypographyPreviewSample = {
  lang: "en",
  title: "Pride and Prejudice · Preview",
  body: "It is a truth universally acknowledged, that a single man in possession of a good fortune, must be in want of a wife. However little known the feelings or views of such a man may be on his first entering a neighbourhood, this truth is well fixed.",
};

function primaryLanguageCode(raw: string | undefined): string {
  if (!raw) return "";
  return raw.trim().toLowerCase().split(/[-_]/)[0] ?? "";
}

/** Resolves the preview text for an explicit language tag or system navigator locales. */
export function resolveTypographyPreview(
  language?: string | readonly string[]
): TypographyPreviewSample {
  const candidates: string[] = [];
  if (typeof language === "string") {
    candidates.push(language);
  } else if (Array.isArray(language)) {
    candidates.push(...language);
  } else if (typeof navigator !== "undefined") {
    if (Array.isArray(navigator.languages) && navigator.languages.length > 0) {
      candidates.push(...navigator.languages);
    } else if (navigator.language) {
      candidates.push(navigator.language);
    }
  }

  const primary = primaryLanguageCode(candidates[0]);
  if (primary === "zh") return ZH_PREVIEW;
  if (primary === "ja") return JA_PREVIEW;
  return EN_PREVIEW;
}
