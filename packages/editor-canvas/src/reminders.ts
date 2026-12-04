export interface MentionDateAttrs {
  /** Local date in `YYYY-MM-DD` format. */
  date: string;
  /** Optional local 24h time in `HH:mm` format. */
  time: string | null;
  /** Whether a system reminder notification is enabled (`!` marker in Markdown). */
  reminder: boolean;
}

export interface DateShortcutItem {
  id: string;
  label: string;
  hint: string;
  attrs: MentionDateAttrs;
}

const TOKEN_RE = /^@\((\d{4})-(\d{2})-(\d{2})(?: (\d{2}):(\d{2}))?( !)?\)$/;
const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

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

  return {
    date: `${m[1]}-${m[2]}-${m[3]}`,
    time,
    reminder: Boolean(m[6]),
  };
}

/**
 * Serializes `MentionDateAttrs` back into canonical Markdown syntax:
 * `@(YYYY-MM-DD)`, `@(YYYY-MM-DD HH:mm)`, `@(YYYY-MM-DD !)`, or `@(YYYY-MM-DD HH:mm !)`.
 */
export function formatMentionDateToken(attrs: MentionDateAttrs): string {
  const parts = [attrs.date];
  if (attrs.time) parts.push(attrs.time);
  if (attrs.reminder) parts.push("!");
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
 * Renders a compact, Notion-style human label for a `mentionDate` pill.
 */
export function formatMentionDateLabel(attrs: MentionDateAttrs, now = new Date()): string {
  const [y, m, d] = attrs.date.split("-").map(Number);
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const targetStart = new Date(y, (m || 1) - 1, d || 1).getTime();
  const diffDays = Math.round((targetStart - todayStart) / 86_400_000);

  let dateLabel: string;
  if (diffDays === 0) {
    dateLabel = "Today";
  } else if (diffDays === 1) {
    dateLabel = "Tomorrow";
  } else if (diffDays === -1) {
    dateLabel = "Yesterday";
  } else if (y === now.getFullYear() && m >= 1 && m <= 12) {
    dateLabel = `${MONTHS_SHORT[m - 1]} ${d}`;
  } else {
    dateLabel = attrs.date;
  }

  return attrs.time ? `${dateLabel} ${attrs.time}` : dateLabel;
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
const EXPLICIT_YMD_RE = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:\s+(\d{1,2}):(\d{2}))?$/;
const EXPLICIT_MD_RE = /^(\d{1,2})-(\d{1,2})(?:\s+(\d{1,2}):(\d{2}))?$/;

const DATE_KEYWORDS = [
  "today",
  "tomorrow",
  "yesterday",
  "remind",
  "reminder",
  "timer",
  "alarm",
  "date",
  "今天",
  "明天",
  "昨天",
  "提醒",
  "闹钟",
  "日期",
  "jintian",
  "mingtian",
  "tixing",
];

/**
 * Returns true when an `@` query is clearly targeting a date/reminder rather than a page title.
 */
export function isDateFocusedQuery(query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return false;
  if (COUNTDOWN_RE.test(q) || EXPLICIT_YMD_RE.test(q) || EXPLICIT_MD_RE.test(q)) {
    return true;
  }
  return DATE_KEYWORDS.some((kw) => kw.startsWith(q) || q.startsWith(kw));
}

/**
 * Builds date & reminder shortcut options for the `@` inline menu.
 */
export function buildDateShortcuts(query: string, now = new Date()): DateShortcutItem[] {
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
          label: `Remind in ${unitLabel}`,
          hint: formatMentionDateLabel(attrs, now),
          attrs,
        },
      ];
    }
  }

  // 2. Explicit date/time expression: `@2026-12-05`, `@2026-12-05 16:30`, `@12-05`
  const ymd = EXPLICIT_YMD_RE.exec(q);
  const md = !ymd ? EXPLICIT_MD_RE.exec(q) : null;
  if (ymd || md) {
    const year = ymd ? Number(ymd[1]) : now.getFullYear();
    const month = Number(ymd ? ymd[2] : md![1]);
    const day = Number(ymd ? ymd[3] : md![2]);
    const hhRaw = ymd ? ymd[4] : md![3];
    const mmRaw = ymd ? ymd[5] : md![4];

    if (isValidYmd(year, month, day)) {
      const dateStr = `${year}-${pad2(month)}-${pad2(day)}`;
      let timeStr: string | null = null;
      if (hhRaw !== undefined && mmRaw !== undefined) {
        const hh = Number(hhRaw);
        const mm = Number(mmRaw);
        if (hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59) {
          timeStr = `${pad2(hh)}:${mmRaw}`;
        }
      }
      const dateAttrs: MentionDateAttrs = { date: dateStr, time: timeStr, reminder: false };
      const remAttrs: MentionDateAttrs = {
        date: dateStr,
        time: timeStr ?? "09:00",
        reminder: true,
      };
      return [
        {
          id: `explicit-remind-${dateStr}`,
          label: `Remind ${formatMentionDateLabel(remAttrs, now)}`,
          hint: remAttrs.time ?? "09:00",
          attrs: remAttrs,
        },
        {
          id: `explicit-date-${dateStr}`,
          label: `Date ${formatMentionDateLabel(dateAttrs, now)}`,
          hint: dateStr,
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

  const presets: { item: DateShortcutItem; keywords: string[] }[] = [
    {
      item: {
        id: "today",
        label: "Today",
        hint: todayStr,
        attrs: { date: todayStr, time: null, reminder: false },
      },
      keywords: ["today", "date", "今天", "日期", "jintian"],
    },
    {
      item: {
        id: "tomorrow",
        label: "Tomorrow",
        hint: tomorrowStr,
        attrs: { date: tomorrowStr, time: null, reminder: false },
      },
      keywords: ["tomorrow", "date", "明天", "mingtian"],
    },
    {
      item: {
        id: "remind-30m",
        label: "Remind in 30m",
        hint: in30m.time ?? "",
        attrs: in30m,
      },
      keywords: ["remind", "reminder", "30m", "timer", "alarm", "提醒", "闹钟", "tixing"],
    },
    {
      item: {
        id: "remind-1h",
        label: "Remind in 1h",
        hint: in1h.time ?? "",
        attrs: in1h,
      },
      keywords: ["remind", "reminder", "1h", "timer", "alarm", "提醒", "闹钟", "tixing"],
    },
    {
      item: {
        id: "remind-tomorrow",
        label: "Tomorrow 09:00",
        hint: "Reminder",
        attrs: tomorrowMorning,
      },
      keywords: ["tomorrow", "remind", "reminder", "明天", "提醒", "mingtian", "tixing"],
    },
  ];

  if (!qLower) {
    // Compact set when `@` has no query yet
    return presets.slice(0, 4).map((p) => p.item);
  }

  return presets
    .filter(
      (p) =>
        p.item.label.toLowerCase().includes(qLower) ||
        p.keywords.some((kw) => kw.includes(qLower))
    )
    .map((p) => p.item);
}
