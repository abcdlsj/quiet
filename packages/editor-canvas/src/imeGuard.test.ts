import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ImeSyncController } from "./imeGuard";

describe("ImeSyncController (DESIGN.md §8.1)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("suspends debounced saves while composing and flushes after compositionend", () => {
    const onFlushSave = vi.fn();
    const onApplyExternal = vi.fn();
    const ctrl = new ImeSyncController({ onFlushSave, onApplyExternal }, 300);

    ctrl.onCompositionStart();
    ctrl.onLocalEdit("ri shi");
    vi.advanceTimersByTime(1000);
    // Must NOT save mid-composition!
    expect(onFlushSave).not.toHaveBeenCalled();

    // Even explicit flushSaveNow is blocked while composing
    ctrl.flushSaveNow();
    expect(onFlushSave).not.toHaveBeenCalled();

    // Commit final Chinese text on compositionend
    ctrl.onCompositionEnd("日食之影");
    expect(onFlushSave).not.toHaveBeenCalled();

    vi.advanceTimersByTime(300);
    expect(onFlushSave).toHaveBeenCalledTimes(1);
    expect(onFlushSave).toHaveBeenCalledWith("日食之影");
  });

  it("defers external file-watcher diff injection until compositionend", () => {
    const onFlushSave = vi.fn();
    const onApplyExternal = vi.fn();
    const ctrl = new ImeSyncController({ onFlushSave, onApplyExternal }, 300);

    ctrl.onCompositionStart();
    ctrl.onExternalUpdate("# Updated externally during IME\n");
    expect(onApplyExternal).not.toHaveBeenCalled();
    expect(ctrl.hasPendingExternal).toBe(true);

    ctrl.onCompositionEnd("# Local committed text\n");
    expect(onApplyExternal).toHaveBeenCalledTimes(1);
    expect(onApplyExternal).toHaveBeenCalledWith("# Updated externally during IME\n");
    expect(ctrl.hasPendingExternal).toBe(false);
  });

  it("applies external updates immediately when not composing", () => {
    const onFlushSave = vi.fn();
    const onApplyExternal = vi.fn();
    const ctrl = new ImeSyncController({ onFlushSave, onApplyExternal }, 300);

    ctrl.onExternalUpdate("# Fresh from CLI\n");
    expect(onApplyExternal).toHaveBeenCalledWith("# Fresh from CLI\n");
  });
});
