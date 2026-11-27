import { describe, expect, it } from "vitest";
import {
  INITIAL_PEEK,
  PEEK_MAX_WIDTH,
  PEEK_MIN_WIDTH,
  computePeekLayout,
  peekReducer,
  type PeekState,
} from "./peek";

describe("peekReducer", () => {
  it("opens, animates out, then unmounts", () => {
    let s: PeekState = INITIAL_PEEK;
    s = peekReducer(s, { type: "open", docId: "A" });
    expect(s).toEqual({ docId: "A", phase: "open" });
    s = peekReducer(s, { type: "close" });
    expect(s).toEqual({ docId: "A", phase: "closing" });
    s = peekReducer(s, { type: "closed" });
    expect(s).toEqual(INITIAL_PEEK);
  });

  it("swaps documents in place and re-opens while closing", () => {
    const open = peekReducer(INITIAL_PEEK, { type: "open", docId: "A" });
    expect(peekReducer(open, { type: "open", docId: "A" })).toBe(open);
    expect(peekReducer(open, { type: "open", docId: "B" })).toEqual({ docId: "B", phase: "open" });
    const closing = peekReducer(open, { type: "close" });
    expect(peekReducer(closing, { type: "open", docId: "C" })).toEqual({
      docId: "C",
      phase: "open",
    });
  });

  it("ignores stale animation-end and close events", () => {
    const open = peekReducer(INITIAL_PEEK, { type: "open", docId: "A" });
    expect(peekReducer(open, { type: "closed" })).toBe(open);
    expect(peekReducer(INITIAL_PEEK, { type: "close" })).toBe(INITIAL_PEEK);
  });
});

describe("computePeekLayout", () => {
  it("clamps the panel width between min and max", () => {
    expect(computePeekLayout(900).width).toBe(PEEK_MIN_WIDTH);
    expect(computePeekLayout(1200).width).toBe(552);
    expect(computePeekLayout(2400).width).toBe(PEEK_MAX_WIDTH);
  });

  it("shifts the primary column by half the panel when there is room", () => {
    expect(computePeekLayout(2000)).toEqual({ width: 720, shift: 360 });
  });

  it("limits the shift so the column never slides past the left gutter", () => {
    // (1050 - 680) / 2 - 48 = 137
    expect(computePeekLayout(1050)).toEqual({ width: 483, shift: 137 });
    expect(computePeekLayout(700).shift).toBe(0);
  });

  it("never exceeds the canvas in tiny windows", () => {
    expect(computePeekLayout(380).width).toBe(380);
    expect(computePeekLayout(0)).toEqual({ width: PEEK_MIN_WIDTH, shift: 0 });
  });

  it("never shifts wide, card-grid, or full-width views behind the sidebar", () => {
    // 1040px card grid inside a 1050px canvas has no extra left whitespace beyond the 48px gutter.
    expect(computePeekLayout(1050, 1040).shift).toBe(0);
    expect(computePeekLayout(1050, 960).shift).toBe(0);
    expect(computePeekLayout(1600, Number.POSITIVE_INFINITY).shift).toBe(0);
    // In a very wide window (1600px), a 1040px grid still keeps >= 48px left gutter.
    expect(computePeekLayout(1600, 1040).shift).toBe(232);
  });

  it("honors a user-dragged custom width up to canvas minus left gap", () => {
    expect(computePeekLayout(1400, 680, 960).width).toBe(960);
    // Clamped to canvasWidth - 48 on the wide end and 360 on the narrow end.
    expect(computePeekLayout(1000, 680, 1200).width).toBe(952);
    expect(computePeekLayout(1000, 680, 200).width).toBe(360);
  });
});
