import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { usePresence } from "./usePresence";

describe("usePresence", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("enters on open and stays mounted for the exit animation", () => {
    const { result, rerender } = renderHook(({ open }) => usePresence(open, 150), {
      initialProps: { open: false },
    });
    expect(result.current).toBe("unmounted");
    rerender({ open: true });
    expect(result.current).toBe("entering");
    rerender({ open: false });
    expect(result.current).toBe("exiting");
    act(() => vi.advanceTimersByTime(149));
    expect(result.current).toBe("exiting");
    act(() => vi.advanceTimersByTime(1));
    expect(result.current).toBe("unmounted");
  });

  it("re-opening during exit cancels the unmount", () => {
    const { result, rerender } = renderHook(({ open }) => usePresence(open, 150), {
      initialProps: { open: true },
    });
    rerender({ open: false });
    rerender({ open: true });
    act(() => vi.advanceTimersByTime(500));
    expect(result.current).toBe("entering");
  });

  it("unmounts immediately under prefers-reduced-motion", () => {
    vi.stubGlobal(
      "matchMedia",
      (q: string) => ({ matches: q.includes("reduce"), media: q }) as MediaQueryList
    );
    const { result, rerender } = renderHook(({ open }) => usePresence(open, 150), {
      initialProps: { open: true },
    });
    rerender({ open: false });
    act(() => vi.advanceTimersByTime(0));
    expect(result.current).toBe("unmounted");
  });
});
