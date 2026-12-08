import {
  DEFAULT_DATE_FORMAT,
  dateOnlyPattern,
  formatWithPattern,
  parseWithPattern,
  patternHasTimeTokens,
} from "./dateFormat";

export interface MentionDateAttrs {
  /** Local date in `YYYY-MM-DD` format. */
  date: string;
  /** Optional local 24h time in `HH:mm` format. */
  time: string | null;
  /** Whether a system reminder notification is enabled (`!` marker in Markdown). */
  reminder: boolean;
  /** Whether a standalone reminder was manually marked done/dismissed (`!x` in Markdown). */
  dismissed?: boolean;
}

export type DateShortcutItem =
  | {
      id: string;
      kind?: "mentionDate";
      label: string;
      hint: string;
      attrs: MentionDateAttrs;
    }
  | {
      id: string;
      kind: "timestamp";
      label: string;
      hint: string;
      text: string;
    };

const TOKEN_RE = /^@\((\d{4})-(\d{2})-(\d{2})(?: (\d{2}):(\d{2}))?( !(x)?)?\)$/;

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function formatLocalYmd(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function formatLocalHm(d: Date): string {
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function isValidYmd(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const check = new Date(year, month - 1, day);
  return (
    check.getFullYear() === year &&
    check.getMonth() === month - 1 &&
    check.getDate() === day
  );
}

/**
 * Parses an exact `@(YYYY-MM-DD [HH:mm] [!])` token into structured attributes.
 * Returns `null` for malformed dates/times.
 */
export function parseMentionDateToken(token: string): MentionDateAttrs | null {
  const m = TOKEN_RE.exec(token);
  if (!m) return null;

  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (!isValidYmd(year, month, day)) return null;

  let time: string | null = null;
  if (m[4] !== undefined && m[5] !== undefined) {
    const hour = Number(m[4]);
    const minute = Number(m[5]);
    if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
    time = `${m[4]}:${m[5]}`;
  }

  const reminder = Boolean(m[6]);
  const dismissed = Boolean(m[7]);
  return dismissed
    ? {
        date: `${m[1]}-${m[2]}-${m[3]}`,
        time,
        reminder,
        dismissed: true,
      }
    : {
        date: `${m[1]}-${m[2]}-${m[3]}`,
        time,
        reminder,
      };
}

/**
 * Serializes `MentionDateAttrs` back into canonical Markdown syntax:
 * `@(YYYY-MM-DD)`, `@(YYYY-MM-DD HH:mm)`, `@(YYYY-MM-DD !)`, `@(YYYY-MM-DD HH:mm !)`,
 * `@(YYYY-MM-DD !x)`, or `@(YYYY-MM-DD HH:mm !x)`.
 */
export function formatMentionDateToken(attrs: MentionDateAttrs): string {
  const parts = [attrs.date];
  if (attrs.time) parts.push(attrs.time);
  if (attrs.reminder) parts.push(attrs.dismissed ? "!x" : "!");
  return `@(${parts.join(" ")})`;
}

/**
 * Computes the local Unix epoch timestamp (ms) when this date/reminder fires.
 * Date-only reminders default to 09:00 local time.
 */
export function computeMentionDateFireMs(attrs: MentionDateAttrs): number {
  const [y, m, d] = attrs.date.split("-").map(Number);
  const [hh, mm] = (attrs.time ?? "09:00").split(":").map(Number);
  return new Date(y, (m || 1) - 1, d || 1, hh || 0, mm || 0, 0, 0).getTime();
}

/**
 * Formats a `mentionDate` pill label using the user's configured `dateFormat`.
 * Date-only values use `dateOnlyPattern(dateFormat)`; timed values use `dateFormat`.
 */
export function formatMentionDateLabel(
  attrs: MentionDateAttrs,
  dateFormat: string = DEFAULT_DATE_FORMAT
): string {
  const [y, m, d] = attrs.date.split("-").map(Number);
  if (!y || !m || !d) return attrs.time ? `${attrs.date} ${attrs.time}` : attrs.date;

  if (attrs.time) {
    const [hh, mm] = attrs.time.split(":").map(Number);
    const ms = new Date(y, m - 1, d, hh || 0, mm || 0, 0, 0).getTime();
    if (patternHasTimeTokens(dateFormat)) {
      return formatWithPattern(ms, dateFormat);
    }
    return `${formatWithPattern(ms, dateFormat)} ${attrs.time}`;
  }

  const ms = new Date(y, m - 1, d, 0, 0, 0, 0).getTime();
  return formatWithPattern(ms, dateOnlyPattern(dateFormat));
}

const EXPLICIT_YMD_RE = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:\s+(\d{1,2}):(\d{2}))?$/;
const EXPLICIT_MD_RE = /^(\d{1,2})-(\d{1,2})(?:\s+(\d{1,2}):(\d{2}))?$/;

/**
 * Parses a plain-text date/time string typed by the user, accepting:
 * 1. The user's active `dateFormat` (with time)
 * 2. `dateOnlyPattern(dateFormat)` (date-only)
 * 3. Canonical ISO `YYYY-MM-DD[ HH:mm]`
 * 4. Short `MM-DD[ HH:mm]` (using `referenceDate`'s year)
 */
export function parseMentionDateInput(
  input: string,
  dateFormat: string = DEFAULT_DATE_FORMAT,
  referenceDate: Date = new Date()
): { date: string; time: string | null } | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  const refMs = referenceDate.getTime();

  // 1. User's full dateFormat (with time tokens)
  if (patternHasTimeTokens(dateFormat)) {
    const parsedFull = parseWithPattern(trimmed, dateFormat, refMs);
    if (parsedFull !== null) {
      const d = new Date(parsedFull);
      return { date: formatLocalYmd(d), time: formatLocalHm(d) };
    }
  }

  // 2. User's date-only pattern
  const dateOnly = dateOnlyPattern(dateFormat);
  const parsedDateOnly = parseWithPattern(trimmed, dateOnly, refMs);
  if (parsedDateOnly !== null) {
    const d = new Date(parsedDateOnly);
    return { date: formatLocalYmd(d), time: null };
  }

  // 3. Canonical ISO `YYYY-MM-DD[ HH:mm]` or short `MM-DD[ HH:mm]`
  const ymd = EXPLICIT_YMD_RE.exec(trimmed);
  const md = !ymd ? EXPLICIT_MD_RE.exec(trimmed) : null;
  if (ymd || md) {
    const year = ymd ? Number(ymd[1]) : referenceDate.getFullYear();
    const month = Number(ymd ? ymd[2] : md![1]);
    const day = Number(ymd ? ymd[3] : md![2]);
    if (!isValidYmd(year, month, day)) return null;

    const hhRaw = ymd ? ymd[4] : md![3];
    const mmRaw = ymd ? ymd[5] : md![4];
    let timeStr: string | null = null;
    if (hhRaw !== undefined && mmRaw !== undefined) {
      const hh = Number(hhRaw);
      const mm = Number(mmRaw);
      if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
      timeStr = `${pad2(hh)}:${mmRaw}`;
    }

    return {
      date: `${year}-${pad2(month)}-${pad2(day)}`,
      time: timeStr,
    };
  }

  return null;
}

/**
 * Default attributes for `/remind`: +1 hour rounded up to the next 5 minutes.
 */
export function defaultReminderAttrs(now = new Date()): MentionDateAttrs {
  const next = new Date(now.getTime() + 60 * 60_000);
  const mins = next.getMinutes();
  const rounded = Math.ceil(mins / 5) * 5;
  next.setMinutes(rounded, 0, 0);
  return {
    date: formatLocalYmd(next),
    time: formatLocalHm(next),
    reminder: true,
  };
}

/**
 * Adds `minutes` to `now` and returns reminder attributes.
 */
export function reminderAfterMinutes(minutes: number, now = new Date()): MentionDateAttrs {
  const target = new Date(now.getTime() + minutes * 60_000);
  target.setSeconds(0, 0);
  return {
    date: formatLocalYmd(target),
    time: formatLocalHm(target),
    reminder: true,
  };
}

const COUNTDOWN_RE =
  /^(\d{1,3})\s*(m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days|分钟|分|小时|时|天)$/i;

/**
 * Builds in-page date, time & reminder shortcut options for the `@` inline menu.
 */
export function buildDateShortcuts(
  query: string,
  now = new Date(),
  dateFormat: string = DEFAULT_DATE_FORMAT
): DateShortcutItem[] {
  const q = query.trim();
  const qLower = q.toLowerCase();

  // 1. Countdown expression: `@30m`, `@2h`, `@3d`, `@45分钟`, etc.
  const cd = COUNTDOWN_RE.exec(q);
  if (cd) {
    const amount = Number(cd[1]);
    const unit = cd[2].toLowerCase();
    if (amount > 0) {
      let deltaMin = 0;
      let unitLabel = "";
      if (unit.startsWith("m") || unit === "分钟" || unit === "分") {
        deltaMin = amount;
        unitLabel = `${amount}m`;
      } else if (unit.startsWith("h") || unit === "小时" || unit === "时") {
        deltaMin = amount * 60;
        unitLabel = `${amount}h`;
      } else {
        deltaMin = amount * 24 * 60;
        unitLabel = `${amount}d`;
      }
      const attrs = reminderAfterMinutes(deltaMin, now);
      return [
        {
          id: `countdown-${unitLabel}`,
          kind: "mentionDate",
          label: `Remind in ${unitLabel}`,
          hint: formatMentionDateLabel(attrs, dateFormat),
          attrs,
        },
      ];
    }
  }

  // 2. Explicit date/time expression (matches user's dateFormat or ISO `YYYY-MM-DD[ HH:mm]` / `MM-DD[ HH:mm]`)
  if (q) {
    const parsed = parseMentionDateInput(q, dateFormat, now);
    if (parsed) {
      const dateAttrs: MentionDateAttrs = {
        date: parsed.date,
        time: parsed.time,
        reminder: false,
      };
      const remAttrs: MentionDateAttrs = {
        date: parsed.date,
        time: parsed.time ?? "09:00",
        reminder: true,
      };
      return [
        {
          id: `explicit-remind-${parsed.date}`,
          kind: "mentionDate",
          label: `Remind ${formatMentionDateLabel(remAttrs, dateFormat)}`,
          hint: "Reminder",
          attrs: remAttrs,
        },
        {
          id: `explicit-date-${parsed.date}`,
          kind: "mentionDate",
          label: `Date ${formatMentionDateLabel(dateAttrs, dateFormat)}`,
          hint: "Date",
          attrs: dateAttrs,
        },
      ];
    }
  }

  // 3. Built-in presets
  const todayStr = formatLocalYmd(now);
  const tomorrowDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const tomorrowStr = formatLocalYmd(tomorrowDate);
  const in30m = reminderAfterMinutes(30, now);
  const in1h = reminderAfterMinutes(60, now);
  const tomorrowMorning: MentionDateAttrs = { date: tomorrowStr, time: "09:00", reminder: true };
  const nowFormatted = formatWithPattern(now.getTime(), dateFormat);

  const todayAttrs: MentionDateAttrs = { date: todayStr, time: null, reminder: false };
  const tomorrowAttrs: MentionDateAttrs = { date: tomorrowStr, time: null, reminder: false };

  const presets: { item: DateShortcutItem; keywords: string[] }[] = [
    {
      item: {
        id: "today",
        kind: "mentionDate",
        label: "Today",
        hint: formatMentionDateLabel(todayAttrs, dateFormat),
        attrs: todayAttrs,
      },
      keywords: ["today", "date", "今天", "日期", "jintian"],
    },
    {
      item: {
        id: "now",
        kind: "timestamp",
        label: "Now",
        hint: nowFormatted,
        text: nowFormatted,
      },
      keywords: ["now", "time", "timestamp", "现在", "时间", "xianzai", "shijian"],
    },
    {
      item: {
        id: "tomorrow",
        kind: "mentionDate",
        label: "Tomorrow",
        hint: formatMentionDateLabel(tomorrowAttrs, dateFormat),
        attrs: tomorrowAttrs,
      },
      keywords: ["tomorrow", "date", "明天", "mingtian"],
    },
    {
      item: {
        id: "remind-30m",
        kind: "mentionDate",
        label: "Remind in 30m",
        hint: formatMentionDateLabel(in30m, dateFormat),
        attrs: in30m,
      },
      keywords: ["remind", "reminder", "30m", "timer", "alarm", "提醒", "闹钟", "tixing"],
    },
    {
      item: {
        id: "remind-1h",
        kind: "mentionDate",
        label: "Remind in 1h",
        hint: formatMentionDateLabel(in1h, dateFormat),
        attrs: in1h,
      },
      keywords: ["remind", "reminder", "1h", "timer", "alarm", "提醒", "闹钟", "tixing"],
    },
    {
      item: {
        id: "remind-tomorrow",
        kind: "mentionDate",
        label: "Tomorrow 09:00",
        hint: formatMentionDateLabel(tomorrowMorning, dateFormat),
        attrs: tomorrowMorning,
      },
      keywords: ["tomorrow", "remind", "reminder", "明天", "提醒", "mingtian", "tixing"],
    },
  ];

  if (!qLower) {
    return presets.map((p) => p.item);
  }

  return presets
    .filter(
      (p) =>
        p.item.label.toLowerCase().includes(qLower) ||
        p.keywords.some((kw) => kw.includes(qLower))
    )
    .map((p) => p.item);
}
