import { describe, expect, it } from "vitest";
import {
  DATE_FORMAT_PRESETS,
  DATE_FORMAT_STORAGE_KEY,
  DEFAULT_DATE_FORMAT,
  dateOnlyPattern,
  formatWithPattern,
  isDateFormatPreset,
  loadDateFormat,
  parseWithPattern,
  saveDateFormat,
} from "./dateFormat";

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => {
      data.set(k, v);
    },
    data,
  };
}

describe("date format setting", () => {
  const sample = new Date(2026, 10, 27, 9, 5, 8).getTime();

  it("formats presets including YYMMDD and custom patterns", () => {
    expect(formatWithPattern(sample, "YYYY-MM-DD HH:mm")).toBe("2026-11-27 09:05");
    expect(formatWithPattern(sample, "YYMMDD HH:mm")).toBe("261127 09:05");
    expect(formatWithPattern(sample, "YYYY/MM/DD HH:mm:ss")).toBe("2026/11/27 09:05:08");
    expect(formatWithPattern(sample, "MMM DD, YYYY")).toBe("Nov 27, 2026");
  });

  it("derives date-only patterns cleanly", () => {
    expect(dateOnlyPattern("YYMMDD HH:mm")).toBe("YYMMDD");
    expect(dateOnlyPattern("YYYY-MM-DD HH:mm")).toBe("YYYY-MM-DD");
  });

  it("parses user-typed dates matching their configured format", () => {
    // Compact YYMMDD HH:mm
    expect(parseWithPattern("261127 09:05", "YYMMDD HH:mm")).toBe(
      new Date(2026, 10, 27, 9, 5, 0, 0).getTime()
    );
    // Date-only YYMMDD preserves existing time-of-day from referenceMs
    expect(parseWithPattern("250103", "YYMMDD", sample)).toBe(
      new Date(2025, 0, 3, 9, 5, 8, 0).getTime()
    );
    // ISO with flexible single-digit month/day
    expect(parseWithPattern("2026-5-7 8:30", "YYYY-MM-DD HH:mm")).toBe(
      new Date(2026, 4, 7, 8, 30, 0, 0).getTime()
    );
    // Named month preset (case-insensitive)
    expect(parseWithPattern("nov 27, 2026, 09:05", "MMM DD, YYYY, HH:mm")).toBe(
      new Date(2026, 10, 27, 9, 5, 0, 0).getTime()
    );
    // Seconds included
    expect(parseWithPattern("2026/11/27 09:05:08", "YYYY/MM/DD HH:mm:ss")).toBe(sample);

    // Rejects invalid calendar dates and out-of-range times
    expect(parseWithPattern("2026-02-30 09:05", "YYYY-MM-DD HH:mm")).toBeNull();
    expect(parseWithPattern("261127 25:00", "YYMMDD HH:mm")).toBeNull();
    expect(parseWithPattern("not-a-date", "YYMMDD HH:mm")).toBeNull();
  });

  it("defaults to YYYY/MM/DD HH:mm and only exposes separated presets", () => {
    expect(DEFAULT_DATE_FORMAT).toBe("YYYY/MM/DD HH:mm");
    expect(formatWithPattern(new Date(2026, 11, 5, 9, 30).getTime(), DEFAULT_DATE_FORMAT)).toBe(
      "2026/12/05 09:30"
    );
    expect(DATE_FORMAT_PRESETS.map((p) => p.label)).toEqual([
      "YYYY/MM/DD",
      "YYYY-MM-DD",
      "MMM DD",
    ]);
    expect(isDateFormatPreset("YYYY/MM/DD HH:mm")).toBe(true);
    expect(isDateFormatPreset("YYMMDD HH:mm")).toBe(false);
    expect(isDateFormatPreset("YY.MM.DD")).toBe(false);
  });

  it("persists presets and falls back to default for legacy compact or custom values", () => {
    const storage = memoryStorage();
    expect(loadDateFormat(storage)).toBe(DEFAULT_DATE_FORMAT);

    saveDateFormat("YYYY-MM-DD HH:mm", storage);
    expect(storage.data.get(DATE_FORMAT_STORAGE_KEY)).toBe("YYYY-MM-DD HH:mm");
    expect(loadDateFormat(storage)).toBe("YYYY-MM-DD HH:mm");

    // Legacy compact or custom values in storage fall back to DEFAULT_DATE_FORMAT
    const legacyCompact = memoryStorage({ [DATE_FORMAT_STORAGE_KEY]: "YYMMDD HH:mm" });
    expect(loadDateFormat(legacyCompact)).toBe(DEFAULT_DATE_FORMAT);

    const legacyCustom = memoryStorage({ [DATE_FORMAT_STORAGE_KEY]: "DD.MM.YYYY HH:mm" });
    expect(loadDateFormat(legacyCustom)).toBe(DEFAULT_DATE_FORMAT);

    // Saving a non-preset pattern clamps to DEFAULT_DATE_FORMAT
    saveDateFormat("YYMMDD HH:mm", storage);
    expect(storage.data.get(DATE_FORMAT_STORAGE_KEY)).toBe(DEFAULT_DATE_FORMAT);
  });
});
