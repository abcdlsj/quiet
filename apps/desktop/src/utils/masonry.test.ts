import { describe, expect, it } from "vitest";
import {
  CARD_MAX_BODY_LINES,
  cardWidthFor,
  computeLanes,
  estimateCardHeight,
} from "./masonry";

describe("masonry geometry", () => {
  it("fits as many >=216px columns as the width allows, capped at 5", () => {
    expect(computeLanes(0)).toBe(1);
    expect(computeLanes(200)).toBe(1);
    expect(computeLanes(444)).toBe(2);
    expect(computeLanes(443)).toBe(1);
    expect(computeLanes(1040)).toBe(4);
    expect(computeLanes(4000)).toBe(5);
  });

  it("uses integer card widths", () => {
    expect(cardWidthFor(1040, 4)).toBe(251);
    expect(Number.isInteger(cardWidthFor(1001, 3))).toBe(true);
  });

  it("grows with excerpt length up to the clamp and accounts for title and tags", () => {
    const short = estimateCardHeight({ title: "", excerpt: "短句。", hasTags: false }, 250);
    const long = estimateCardHeight({ title: "", excerpt: "长".repeat(300), hasTags: false }, 250);
    const longer = estimateCardHeight({ title: "", excerpt: "长".repeat(3000), hasTags: false }, 250);
    expect(long).toBeGreaterThan(short);
    expect(longer).toBe(long); // both clamp at CARD_MAX_BODY_LINES
    expect(long).toBe(56 + CARD_MAX_BODY_LINES * 21);
    const titled = estimateCardHeight({ title: "观测日志", excerpt: "短句。", hasTags: true }, 250);
    expect(titled).toBe(short + 22 + 4 + 28);
  });

  it("treats Latin text as narrower than CJK", () => {
    const latin = estimateCardHeight({ title: "", excerpt: "a".repeat(120), hasTags: false }, 250);
    const cjk = estimateCardHeight({ title: "", excerpt: "字".repeat(120), hasTags: false }, 250);
    expect(latin).toBeLessThan(cjk);
  });
});
