/**
 * Simultaneous multilingual typography preview samples for Settings -> Typography.
 *
 * Shown together so users can evaluate CJK, Latin, and Kana font pairing, size,
 * and line height in one glance regardless of OS/interface language:
 * - Chinese: Lu Xun, 《呐喊·自序》 (1923, public domain)
 * - English: Jane Austen, Pride and Prejudice (1813, public domain)
 * - Japanese: Natsume Sōseki, 《吾輩は猫である》 (1905, public domain)
 */

export interface TypographyPreviewLine {
  lang: string;
  text: string;
}

export const TYPOGRAPHY_PREVIEW_TITLE = "Preview · 预览 · プレビュー";

export const TYPOGRAPHY_PREVIEW_LINES: readonly TypographyPreviewLine[] = [
  {
    lang: "zh-CN",
    text: "我在年青时候也曾经做过许多梦，后来大半忘却了，但自己也并不以为可惜。",
  },
  {
    lang: "en",
    text: "It is a truth universally acknowledged, that a single man in possession of a good fortune, must be in want of a wife.",
  },
  {
    lang: "ja",
    text: "吾輩は猫である。名前はまだ無い。どこで生れたかとんと見当がつかぬ。",
  },
];
