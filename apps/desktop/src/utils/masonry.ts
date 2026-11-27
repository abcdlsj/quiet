/** Geometry for the virtualized masonry card grid (`CardGrid`). */

export const CARD_MIN_WIDTH = 216;
export const CARD_GAP = 12;
export const CARD_MAX_LANES = 5;

/** Number of columns that fit `width` with cards at least `minWidth` wide. */
export function computeLanes(
  width: number,
  minWidth = CARD_MIN_WIDTH,
  gap = CARD_GAP,
  maxLanes = CARD_MAX_LANES
): number {
  if (!Number.isFinite(width) || width <= 0) return 1;
  const fit = Math.floor((width + gap) / (minWidth + gap));
  return Math.max(1, Math.min(maxLanes, fit));
}

/** Integer card width so columns land on whole pixels (no sub-pixel blur). */
export function cardWidthFor(width: number, lanes: number, gap = CARD_GAP): number {
  return Math.max(0, Math.floor((width - gap * (lanes - 1)) / lanes));
}

export interface CardEstimateInput {
  title: string;
  excerpt: string;
  hasTags: boolean;
  hasImages?: boolean;
}

/** Card chrome: 14px padding top/bottom + 20px meta footer + 8px footer gap. */
const CARD_CHROME = 14 * 2 + 20 + 8;
const TITLE_LINE = 22;
const BODY_LINE = 21;
const IMAGE_PREVIEW_HEIGHT = 136;
export const CARD_MAX_BODY_LINES = 9;
/** Approximate advance of one CJK glyph at the 13.5px card body size. */
const GLYPH_PX = 13.5;

/**
 * Height estimate used before a card is measured. Close estimates keep the
 * scrollbar stable and avoid visible re-packing when ResizeObserver reports the
 * real height. Treats every character as a full-width glyph (CJK) and Latin as
 * half-width.
 */
export function estimateCardHeight(card: CardEstimateInput, cardWidth: number): number {
  const inner = Math.max(80, cardWidth - 28);
  const units = (text: string) => {
    let n = 0;
    for (const ch of text) n += ch.charCodeAt(0) > 0x2e7f ? 1 : 0.55;
    return n;
  };
  const perLine = Math.max(1, Math.floor(inner / GLYPH_PX));
  const paragraphs = card.excerpt.split(/\n+/).filter((p) => p.trim().length > 0);
  let bodyLines = 0;
  for (const p of paragraphs) bodyLines += Math.max(1, Math.ceil(units(p) / perLine));
  bodyLines = Math.min(CARD_MAX_BODY_LINES, bodyLines);
  const titleLines = card.title ? Math.min(2, Math.ceil(units(card.title) / Math.floor(inner / 15))) : 0;
  const tags = card.hasTags ? 28 : 0;
  const media = card.hasImages ? IMAGE_PREVIEW_HEIGHT : 0;
  return Math.round(
    CARD_CHROME +
      media +
      titleLines * TITLE_LINE +
      (titleLines && bodyLines ? 4 : 0) +
      bodyLines * BODY_LINE +
      tags
  );
}
