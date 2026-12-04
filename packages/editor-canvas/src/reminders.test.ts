import { describe, expect, it } from "vitest";
import {
  buildDateShortcuts,
  computeMentionDateFireMs,
  formatMentionDateLabel,
  formatMentionDateToken,
  isDateFocusedQuery,
  parseMentionDateToken,
} from "./reminders";

describe("reminders helpers", () => {
  it("parses valid @(YYYY-MM-DD [HH:mm] [!]) tokens and rejects invalid ones", () => {
    expect(parseMentionDateToken("@(2026-12-05)")).toEqual({
      date: "2026-12-05",
      time: null,
      reminder: false,
    });
    expect(parseMentionDateToken("@(2026-12-05 16:30)")).toEqual({
      date: "2026-12-05",
      time: "16:30",
      reminder: false,
    });
    expect(parseMentionDateToken("@(2026-12-05 !)")).toEqual({
      date: "2026-12-05",
      time: null,
      reminder: true,
    });
    expect(parseMentionDateToken("@(2026-12-05 16:30 !)")).toEqual({
      date: "2026-12-05",
      time: "16:30",
      reminder: true,
    });

    // Invalid calendar dates or times
    expect(parseMentionDateToken("@(2026-02-30)")).toBeNull();
    expect(parseMentionDateToken("@(2026-12-05 25:00 !)")).toBeNull();
    expect(parseMentionDateToken("@(2026-12-05 12:60)")).toBeNull();
    expect(parseMentionDateToken("@(hello)")).toBeNull();
  });

  it("formats canonical tokens back cleanly", () => {
    expect(formatMentionDateToken({ date: "2026-12-05", time: null, reminder: false })).toBe(
      "@(2026-12-05)"
    );
    expect(formatMentionDateToken({ date: "2026-12-05", time: "09:15", reminder: true })).toBe(
      "@(2026-12-05 09:15 !)"
    );
    expect(formatMentionDateToken({ date: "2026-12-05", time: null, reminder: true })).toBe(
      "@(2026-12-05 !)"
    );
  });

  it("formats friendly labels relative to now", () => {
    const now = new Date(2026, 11, 4, 10, 0, 0); // 2026-12-04 10:00
    expect(formatMentionDateLabel({ date: "2026-12-04", time: null, reminder: false }, now)).toBe(
      "Today"
    );
    expect(formatMentionDateLabel({ date: "2026-12-04", time: "16:30", reminder: true }, now)).toBe(
      "Today 16:30"
    );
    expect(formatMentionDateLabel({ date: "2026-12-05", time: null, reminder: false }, now)).toBe(
      "Tomorrow"
    );
    expect(formatMentionDateLabel({ date: "2026-12-03", time: null, reminder: false }, now)).toBe(
      "Yesterday"
    );
    expect(formatMentionDateLabel({ date: "2026-12-20", time: null, reminder: false }, now)).toBe(
      "Dec 20"
    );
    expect(formatMentionDateLabel({ date: "2027-01-10", time: "08:00", reminder: true }, now)).toBe(
      "2027-01-10 08:00"
    );
  });

  it("resolves countdowns like @30m, @2h, @15分钟 to absolute reminder timestamps", () => {
    const now = new Date(2026, 11, 4, 14, 10, 0); // 2026-12-04 14:10
    expect(isDateFocusedQuery("30m")).toBe(true);
    expect(isDateFocusedQuery("2h")).toBe(true);
    expect(isDateFocusedQuery("Architecture")).toBe(false);

    const m30 = buildDateShortcuts("30m", now);
    expect(m30).toHaveLength(1);
    expect(m30[0].attrs).toEqual({ date: "2026-12-04", time: "14:40", reminder: true });

    const h2 = buildDateShortcuts("2h", now);
    expect(h2).toHaveLength(1);
    expect(h2[0].attrs).toEqual({ date: "2026-12-04", time: "16:10", reminder: true });

    const zh = buildDateShortcuts("15分钟", now);
    expect(zh[0].attrs).toEqual({ date: "2026-12-04", time: "14:25", reminder: true });

    expect(computeMentionDateFireMs(h2[0].attrs)).toBeGreaterThan(
      computeMentionDateFireMs(m30[0].attrs)
    );
  });

  it("resolves explicit dates like @2026-12-09 16:30 into reminder & date items", () => {
    const now = new Date(2026, 11, 4, 14, 10, 0);
    const items = buildDateShortcuts("2026-12-09 16:30", now);
    expect(items).toHaveLength(2);
    expect(items[0].attrs).toEqual({ date: "2026-12-09", time: "16:30", reminder: true });
    expect(items[1].attrs).toEqual({ date: "2026-12-09", time: "16:30", reminder: false });
  });
});
