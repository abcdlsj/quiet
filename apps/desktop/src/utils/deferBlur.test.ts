import { describe, expect, it, vi } from "vitest";
import { runAfterPointerUp } from "./deferBlur";

describe("runAfterPointerUp", () => {
  it("runs synchronously when no pointer is pressed", () => {
    const fn = vi.fn();
    runAfterPointerUp(fn);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("defers blur callback until after pointerup + click when pointer is pressed", async () => {
    vi.useFakeTimers();
    try {
      const order: string[] = [];
      // Ensure listeners are attached.
      runAfterPointerUp(() => {});

      window.dispatchEvent(new Event("pointerdown"));
      runAfterPointerUp(() => order.push("blur-deferred"));
      expect(order).toEqual([]);

      window.dispatchEvent(new Event("pointerup"));
      // Still hasn't run synchronously so click fires on unshifted layout.
      order.push("click");
      expect(order).toEqual(["click"]);

      vi.runAllTimers();
      expect(order).toEqual(["click", "blur-deferred"]);
    } finally {
      vi.useRealTimers();
    }
  });
});
