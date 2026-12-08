import { describe, expect, it } from "vitest";
import {
  buildDateShortcuts,
  computeMentionDateFireMs,
  formatMentionDateLabel,
  formatMentionDateToken,
  parseMentionDateInput,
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
    expect(parseMentionDateToken("@(2026-12-05 !x)")).toEqual({
      date: "2026-12-05",
      time: null,
      reminder: true,
      dismissed: true,
    });
    expect(parseMentionDateToken("@(2026-12-05 16:30 !x)")).toEqual({
      date: "2026-12-05",
      time: "16:30",
      reminder: true,
      dismissed: true,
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
    expect(
      formatMentionDateToken({ date: "2026-12-05", time: "09:15", reminder: true, dismissed: true })
    ).toBe("@(2026-12-05 09:15 !x)");
    expect(
      formatMentionDateToken({ date: "2026-12-05", time: null, reminder: true, dismissed: true })
    ).toBe("@(2026-12-05 !x)");
  });

  it("formats labels strictly using the user's configured dateFormat", () => {
    expect(
      formatMentionDateLabel({ date: "2026-12-04", time: null, reminder: false }, "YYYY-MM-DD HH:mm")
    ).toBe("2026-12-04");
    expect(
      formatMentionDateLabel({ date: "2026-12-04", time: "16:30", reminder: true }, "YYYY-MM-DD HH:mm")
    ).toBe("2026-12-04 16:30");
    expect(
      formatMentionDateLabel({ date: "2026-12-04", time: null, reminder: false }, "YYMMDD HH:mm")
    ).toBe("261204");
    expect(
      formatMentionDateLabel({ date: "2026-12-04", time: "16:30", reminder: true }, "YYMMDD HH:mm")
    ).toBe("261204 16:30");
    expect(
      formatMentionDateLabel(
        { date: "2026-12-20", time: "08:00", reminder: true },
        "MMM DD, YYYY, HH:mm"
      )
    ).toBe("Dec 20, 2026, 08:00");
    expect(
      formatMentionDateLabel({ date: "2027-01-10", time: "08:00", reminder: true }, "YYYY/MM/DD")
    ).toBe("2027/01/10 08:00");
  });

  it("parses plain-text date inputs in user dateFormat as well as ISO fallback", () => {
    const ref = new Date(2026, 11, 4, 14, 10, 0);
    expect(parseMentionDateInput("261209 16:30", "YYMMDD HH:mm", ref)).toEqual({
      date: "2026-12-09",
      time: "16:30",
    });
    expect(parseMentionDateInput("261209", "YYMMDD HH:mm", ref)).toEqual({
      date: "2026-12-09",
      time: null,
    });
    expect(parseMentionDateInput("2026-12-09 16:30", "YYMMDD HH:mm", ref)).toEqual({
      date: "2026-12-09",
      time: "16:30",
    });
    expect(parseMentionDateInput("12-09", "YYYY-MM-DD HH:mm", ref)).toEqual({
      date: "2026-12-09",
      time: null,
    });
    expect(parseMentionDateInput("2026-02-30", "YYYY-MM-DD HH:mm", ref)).toBeNull();
    expect(parseMentionDateInput("not-a-date", "YYMMDD HH:mm", ref)).toBeNull();
  });

  it("resolves countdowns like @30m, @2h, @15分钟 to absolute reminder timestamps", () => {
    const now = new Date(2026, 11, 4, 14, 10, 0); // 2026-12-04 14:10

    const m30 = buildDateShortcuts("30m", now, "YYMMDD HH:mm");
    expect(m30).toHaveLength(1);
    expect(m30[0].kind).toBe("mentionDate");
    if (m30[0].kind === "mentionDate") {
      expect(m30[0].attrs).toEqual({ date: "2026-12-04", time: "14:40", reminder: true });
      expect(m30[0].hint).toBe("261204 14:40");
    }

    const h2 = buildDateShortcuts("2h", now, "YYYY-MM-DD HH:mm");
    expect(h2).toHaveLength(1);
    if (h2[0].kind === "mentionDate" && m30[0].kind === "mentionDate") {
      expect(h2[0].attrs).toEqual({ date: "2026-12-04", time: "16:10", reminder: true });
      expect(computeMentionDateFireMs(h2[0].attrs)).toBeGreaterThan(
        computeMentionDateFireMs(m30[0].attrs)
      );
    }

    const zh = buildDateShortcuts("15分钟", now);
    if (zh[0].kind === "mentionDate") {
      expect(zh[0].attrs).toEqual({ date: "2026-12-04", time: "14:25", reminder: true });
    }
  });

  it("resolves explicit dates in both ISO and user's configured dateFormat", () => {
    const now = new Date(2026, 11, 4, 14, 10, 0);
    const isoItems = buildDateShortcuts("2026-12-09 16:30", now, "YYYY-MM-DD HH:mm");
    expect(isoItems).toHaveLength(2);
    if (isoItems[0].kind === "mentionDate" && isoItems[1].kind === "mentionDate") {
      expect(isoItems[0].attrs).toEqual({ date: "2026-12-09", time: "16:30", reminder: true });
      expect(isoItems[1].attrs).toEqual({ date: "2026-12-09", time: "16:30", reminder: false });
    }

    const compactItems = buildDateShortcuts("261209 16:30", now, "YYMMDD HH:mm");
    expect(compactItems).toHaveLength(2);
    expect(compactItems[0].label).toBe("Remind 261209 16:30");
    expect(compactItems[1].label).toBe("Date 261209 16:30");
  });

  it("includes @now timestamp preset formatted with user's dateFormat", () => {
    const now = new Date(2026, 11, 4, 14, 10, 0);
    const items = buildDateShortcuts("now", now, "YYMMDD HH:mm");
    expect(items).toHaveLength(1);
    expect(items[0].kind).toBe("timestamp");
    if (items[0].kind === "timestamp") {
      expect(items[0].text).toBe("261204 14:10");
    }
  });
});
