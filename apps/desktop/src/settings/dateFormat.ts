/**
 * Configurable date & time display format (Settings → Appearance → Date format).
 *
 * Supports one-click presets (including compact `YYMMDD HH:mm`) plus any custom
 * token pattern (`YYYY`, `YY`, `MMM`, `MM`, `M`, `DD`, `D`, `HH`, `H`, `mm`, `ss`).
 * Persisted in `localStorage` and distributed via `DateFormatContext`.
 */
import { createContext, useContext } from "react";

export interface DateFormatPreset {
  id: string;
  label: string;
  pattern: string;
}

export const DATE_FORMAT_PRESETS: readonly DateFormatPreset[] = [
  { id: "iso", label: "YYYY-MM-DD", pattern: "YYYY-MM-DD HH:mm" },
  { id: "compact", label: "YYMMDD", pattern: "YYMMDD HH:mm" },
  { id: "slash", label: "YYYY/MM/DD", pattern: "YYYY/MM/DD HH:mm" },
  { id: "short", label: "MMM DD", pattern: "MMM DD, YYYY, HH:mm" },
] as const;

export const DEFAULT_DATE_FORMAT = DATE_FORMAT_PRESETS[0].pattern;
export const DATE_FORMAT_MAX_LENGTH = 40;
export const DATE_FORMAT_STORAGE_KEY = "quiet.dateFormat";

const SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

const TOKEN_RE = /YYYY|YY|MMM|MM|M|DD|D|HH|H|mm|ss/g;

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** Formats a Unix-ms timestamp in local time using token pattern `pattern`. */
export function formatWithPattern(ms: number, pattern: string = DEFAULT_DATE_FORMAT): string {
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return "";
  const year = d.getFullYear();
  const month = d.getMonth() + 1;
  const day = d.getDate();
  const hours = d.getHours();
  const minutes = d.getMinutes();
  const seconds = d.getSeconds();

  return pattern.replace(TOKEN_RE, (tok) => {
    switch (tok) {
      case "YYYY":
        return String(year);
      case "YY":
        return pad2(year % 100);
      case "MMM":
        return SHORT_MONTHS[d.getMonth()] ?? pad2(month);
      case "MM":
        return pad2(month);
      case "M":
        return String(month);
      case "DD":
        return pad2(day);
      case "D":
        return String(day);
      case "HH":
        return pad2(hours);
      case "H":
        return String(hours);
      case "mm":
        return pad2(minutes);
      case "ss":
        return pad2(seconds);
      default:
        return tok;
    }
  });
}

/** Strips time tokens (`HH`, `H`, `mm`, `ss`) and trailing separators for date-only displays. */
export function dateOnlyPattern(pattern: string): string {
  const stripped = pattern
    .replace(/[\s,·:-]*(?:HH|H)(?::mm(?::ss)?)?/g, "")
    .replace(/[\s,·:-]+$/, "")
    .trim();
  return stripped || "YYYY-MM-DD";
}

export function sanitizeDateFormat(input: unknown): string {
  if (typeof input !== "string") return DEFAULT_DATE_FORMAT;
  const collapsed = input.replace(/[\r\n\t]+/g, " ").trim();
  const capped = Array.from(collapsed).slice(0, DATE_FORMAT_MAX_LENGTH).join("").trim();
  return capped || DEFAULT_DATE_FORMAT;
}

export function isDateFormatPreset(pattern: string): boolean {
  return DATE_FORMAT_PRESETS.some((p) => p.pattern === pattern);
}

/**
 * Parses a user-typed date/time string according to their active `pattern`
 * (e.g. `YYMMDD HH:mm`, `YYMMDD`, `YYYY-MM-DD HH:mm`, `MMM DD, YYYY, HH:mm`).
 *
 * Any fields omitted from `pattern` (such as `HH:mm` in a date-only format, or
 * year in `MM/DD HH:mm`) fall back to `referenceMs` (or the current local date
 * with `00:00:00` time when `referenceMs` is omitted). Returns `null` for any
 * malformed input or invalid calendar date (such as Feb 30).
 */
export function parseWithPattern(
  input: string,
  pattern: string = DEFAULT_DATE_FORMAT,
  referenceMs?: number
): number | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  const trimmedPattern = pattern.trim();
  if (!trimmedPattern) return null;

  // Tokenize pattern into alternating literal and token segments.
  type Seg = { kind: "token"; value: string } | { kind: "literal"; value: string };
  const segs: Seg[] = [];
  let lastIdx = 0;
  TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = TOKEN_RE.exec(trimmedPattern)) !== null) {
    if (match.index > lastIdx) {
      segs.push({ kind: "literal", value: trimmedPattern.slice(lastIdx, match.index) });
    }
    segs.push({ kind: "token", value: match[0] });
    lastIdx = match.index + match[0].length;
  }
  if (lastIdx < trimmedPattern.length) {
    segs.push({ kind: "literal", value: trimmedPattern.slice(lastIdx) });
  }

  const tokens: string[] = [];
  let regexSrc = "^";
  for (let i = 0; i < segs.length; i += 1) {
    const seg = segs[i];
    if (seg.kind === "literal") {
      // Collapse whitespace runs in the pattern to flexible `\s+`; escape everything else.
      regexSrc += seg.value
        .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
        .replace(/\s+/g, "\\s+");
      continue;
    }

    const tok = seg.value;
    const prevIsNumericToken =
      i > 0 && segs[i - 1].kind === "token" && segs[i - 1].value !== "MMM";
    const nextIsNumericToken =
      i + 1 < segs.length && segs[i + 1].kind === "token" && segs[i + 1].value !== "MMM";
    const adjacentNumeric = prevIsNumericToken || nextIsNumericToken;

    tokens.push(tok);
    switch (tok) {
      case "YYYY":
        regexSrc += "(\\d{4})";
        break;
      case "YY":
        regexSrc += "(\\d{2})";
        break;
      case "MMM":
        regexSrc += `(${SHORT_MONTHS.join("|")})`;
        break;
      case "MM":
      case "DD":
      case "HH":
        regexSrc += adjacentNumeric ? "(\\d{2})" : "(\\d{1,2})";
        break;
      case "M":
      case "D":
      case "H":
        regexSrc += "(\\d{1,2})";
        break;
      case "mm":
      case "ss":
        regexSrc += adjacentNumeric ? "(\\d{2})" : "(\\d{1,2})";
        break;
      default:
        regexSrc += tok.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        break;
    }
  }
  regexSrc += "$";

  if (tokens.length === 0) return null;

  const exec = new RegExp(regexSrc, "i").exec(trimmed);
  if (!exec) return null;

  const ref =
    referenceMs !== undefined && !Number.isNaN(new Date(referenceMs).getTime())
      ? new Date(referenceMs)
      : null;
  const now = new Date();

  let year = ref ? ref.getFullYear() : now.getFullYear();
  let month = ref ? ref.getMonth() + 1 : now.getMonth() + 1;
  let day = ref ? ref.getDate() : now.getDate();
  const hasTimeToken = tokens.some((t) => t === "HH" || t === "H" || t === "mm" || t === "ss");
  let hours = hasTimeToken ? 0 : ref ? ref.getHours() : 0;
  let minutes = hasTimeToken ? 0 : ref ? ref.getMinutes() : 0;
  let seconds = hasTimeToken ? 0 : ref ? ref.getSeconds() : 0;

  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    const raw = exec[i + 1];
    switch (tok) {
      case "YYYY":
        year = Number(raw);
        break;
      case "YY": {
        const yy = Number(raw);
        year = yy >= 70 ? 1900 + yy : 2000 + yy;
        break;
      }
      case "MMM": {
        const idx = SHORT_MONTHS.findIndex((m) => m.toLowerCase() === raw.toLowerCase());
        if (idx < 0) return null;
        month = idx + 1;
        break;
      }
      case "MM":
      case "M":
        month = Number(raw);
        break;
      case "DD":
      case "D":
        day = Number(raw);
        break;
      case "HH":
      case "H":
        hours = Number(raw);
        break;
      case "mm":
        minutes = Number(raw);
        break;
      case "ss":
        seconds = Number(raw);
        break;
    }
  }

  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hours < 0 ||
    hours > 23 ||
    minutes < 0 ||
    minutes > 59 ||
    seconds < 0 ||
    seconds > 59
  ) {
    return null;
  }

  const dt = new Date(year, month - 1, day, hours, minutes, seconds, 0);
  // Guard against calendar rollover (e.g. Feb 30 -> Mar 2).
  if (
    Number.isNaN(dt.getTime()) ||
    dt.getFullYear() !== year ||
    dt.getMonth() !== month - 1 ||
    dt.getDate() !== day
  ) {
    return null;
  }
  return dt.getTime();
}

/** Converts Unix ms to `<input type="datetime-local">` local value (`YYYY-MM-DDTHH:mm`). */
export function toDatetimeLocalValue(ms: number): string {
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/** Parses `<input type="datetime-local">` value back into local Unix ms (or `null` if invalid). */
export function fromDatetimeLocalValue(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(trimmed);
  if (!m) return null;
  const [, y, mo, d, h, mi, s] = m;
  const dt = new Date(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s ?? 0), 0);
  const ms = dt.getTime();
  return Number.isNaN(ms) ? null : ms;
}

type StorageLike = Pick<Storage, "getItem" | "setItem">;

export function loadDateFormat(storage: StorageLike = window.localStorage): string {
  try {
    return sanitizeDateFormat(storage.getItem(DATE_FORMAT_STORAGE_KEY));
  } catch {
    return DEFAULT_DATE_FORMAT;
  }
}

export function saveDateFormat(
  pattern: string,
  storage: StorageLike = window.localStorage
): void {
  try {
    storage.setItem(DATE_FORMAT_STORAGE_KEY, sanitizeDateFormat(pattern));
  } catch {
    // Ignore storage errors in private mode.
  }
}

export const DateFormatContext = createContext<string>(DEFAULT_DATE_FORMAT);

export function useDateFormat(): string {
  return useContext(DateFormatContext);
}
