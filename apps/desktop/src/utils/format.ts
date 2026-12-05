import {
  DEFAULT_DATE_FORMAT,
  dateOnlyPattern,
  formatWithPattern,
} from "../settings/dateFormat";

const BADGE_COLORS = ["gray", "blue", "green", "amber", "purple", "rose"] as const;
export type BadgeColor = (typeof BADGE_COLORS)[number];

const numberFormatter = new Intl.NumberFormat("en-US");

let activeDateFormat = DEFAULT_DATE_FORMAT;

/** Syncs the module-level fallback pattern used outside React render trees. */
export function setActiveDateFormat(pattern: string): void {
  activeDateFormat = pattern || DEFAULT_DATE_FORMAT;
}

export function formatTimestamp(ms: number, pattern: string = activeDateFormat): string {
  return formatWithPattern(ms, pattern);
}

export function formatDate(ms: number, pattern: string = activeDateFormat): string {
  return formatWithPattern(ms, dateOnlyPattern(pattern));
}

import type { Locale } from "../settings/language";

export function formatRelativeTime(
  ms: number,
  nowMs: number = Date.now(),
  locale: Locale = "en"
): string {
  const diffSec = Math.max(0, Math.floor((nowMs - ms) / 1000));
  if (diffSec < 45) return locale === "zh" ? "刚刚" : "Just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return locale === "zh" ? `${diffMin} 分钟前` : `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return locale === "zh" ? `${diffHr} 小时前` : `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays < 7) return locale === "zh" ? `${diffDays} 天前` : `${diffDays}d ago`;
  return formatDate(ms);
}

export function formatCount(n: number): string {
  return numberFormatter.format(n);
}

export function formatMonthLabel(ym: string): string {
  return ym.replace("-", " · ");
}

export function badgeColorForTag(tag: string): BadgeColor {
  let hash = 0;
  for (let i = 0; i < tag.length; i += 1) {
    hash = (hash * 31 + tag.charCodeAt(i)) >>> 0;
  }
  return BADGE_COLORS[hash % BADGE_COLORS.length];
}

export interface SnippetPart {
  text: string;
  highlighted: boolean;
}

/**
 * Safely splits an FTS5 `<mark>...</mark>` snippet into plain text segments
 * so React renders highlights without `dangerouslySetInnerHTML`.
 */
export function parseHighlightedSnippet(snippet: string): SnippetPart[] {
  const parts: SnippetPart[] = [];
  const pattern = /<mark>(.*?)<\/mark>/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(snippet)) !== null) {
    if (match.index > lastIndex) {
      parts.push({
        text: snippet.slice(lastIndex, match.index),
        highlighted: false,
      });
    }
    parts.push({ text: match[1], highlighted: true });
    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < snippet.length) {
    parts.push({ text: snippet.slice(lastIndex), highlighted: false });
  }

  return parts;
}
