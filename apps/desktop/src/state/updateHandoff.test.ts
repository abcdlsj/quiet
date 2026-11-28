import { describe, expect, it, vi } from "vitest";
import { FlushRegistry } from "./updateHandoff";

describe("FlushRegistry", () => {
  it("flushes all participants and merges captured state", async () => {
    const registry = new FlushRegistry();
    const order: string[] = [];

    const unreg1 = registry.register({
      id: "primary",
      flushBeforeRestart: async () => {
        order.push("primary");
      },
      captureState: () => ({ primaryScrollTop: 240 }),
    });
    const unreg2 = registry.register({
      id: "peek",
      flushBeforeRestart: async () => {
        order.push("peek");
      },
      captureState: () => ({ peekScrollTop: 88 }),
    });

    await registry.flushAll();
    expect(order).toEqual(["primary", "peek"]);
    expect(registry.captureAll()).toEqual({
      primaryScrollTop: 240,
      peekScrollTop: 88,
    });
    expect(registry.getBlockingReasons()).toEqual([]);

    unreg1();
    unreg2();
  });

  it("reports blocking reasons and aborts flushAll when any save rejects", async () => {
    const registry = new FlushRegistry();
    const onOk = vi.fn().mockResolvedValue(undefined);
    registry.register({
      id: "ok",
      flushBeforeRestart: onOk,
    });
    registry.register({
      id: "ime",
      getBlockingReason: () => "IME composition in progress",
      flushBeforeRestart: () => Promise.reject(new Error("disk full")),
    });

    expect(registry.getBlockingReasons()).toEqual(["IME composition in progress"]);
    await expect(registry.flushAll()).rejects.toThrow("disk full");
    expect(onOk).toHaveBeenCalledOnce();
  });
});
