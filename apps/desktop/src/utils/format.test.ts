import { describe, expect, it } from "vitest";
import {
  badgeColorForTag,
  formatCount,
  formatMonthLabel,
  parseHighlightedSnippet,
} from "./format";

describe("format utilities", () => {
  it("parses <mark> highlights into safe React segments", () => {
    const parts = parseHighlightedSnippet(
      "Prefix <mark>日食之影</mark> middle <mark>Tauri</mark> suffix"
    );
    expect(parts).toEqual([
      { text: "Prefix ", highlighted: false },
      { text: "日食之影", highlighted: true },
      { text: " middle ", highlighted: false },
      { text: "Tauri", highlighted: true },
      { text: " suffix", highlighted: false },
    ]);
  });

  it("handles snippets with no marks or literal HTML safely", () => {
    const parts = parseHighlightedSnippet("Plain <script>alert(1)</script> text");
    expect(parts).toEqual([
      { text: "Plain <script>alert(1)</script> text", highlighted: false },
    ]);
  });

  it("formats counts, month labels, and deterministic badge colors", () => {
    expect(formatCount(1248)).toBe("1,248");
    expect(formatMonthLabel("2026-11")).toBe("2026 · 11");
    expect(badgeColorForTag("novel")).toBe(badgeColorForTag("novel"));
  });
});
