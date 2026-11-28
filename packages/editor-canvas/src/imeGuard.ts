/**
 * IME composition guard enforcing DESIGN.md §8.1:
 * Between `compositionstart` and `compositionend`, both debounced disk saves
 * and external file-watcher diff injections are suspended so CJK IME candidate
 * selection never loses characters or jumps the caret.
 */
export interface ImeSyncCallbacks {
  onFlushSave: (markdown: string) => Promise<void> | void;
  onApplyExternal: (markdown: string) => void;
}

export class ImeSyncController {
  private composing = false;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingLocalMarkdown: string | null = null;
  private pendingExternalMarkdown: string | null = null;
  private inFlightSave: Promise<void> | null = null;
  private readonly debounceMs: number;
  private readonly callbacks: ImeSyncCallbacks;

  constructor(callbacks: ImeSyncCallbacks, debounceMs = 450) {
    this.callbacks = callbacks;
    this.debounceMs = debounceMs;
  }

  get isComposing(): boolean {
    return this.composing;
  }

  get hasPendingSave(): boolean {
    return this.pendingLocalMarkdown !== null || this.saveTimer !== null;
  }

  get hasPendingExternal(): boolean {
    return this.pendingExternalMarkdown !== null;
  }

  onCompositionStart(): void {
    this.composing = true;
    this.clearSaveTimer();
  }

  onLocalEdit(markdown: string): void {
    this.pendingLocalMarkdown = markdown;
    if (this.composing) {
      // Hold save until compositionend commits the final CJK text.
      return;
    }
    this.armSaveTimer();
  }

  onExternalUpdate(markdown: string): void {
    if (this.composing) {
      this.pendingExternalMarkdown = markdown;
      return;
    }
    this.callbacks.onApplyExternal(markdown);
  }

  onCompositionEnd(latestMarkdown: string): void {
    this.composing = false;

    const queuedExternal = this.pendingExternalMarkdown;
    this.pendingExternalMarkdown = null;

    if (this.pendingLocalMarkdown !== null) {
      this.pendingLocalMarkdown = latestMarkdown;
      this.armSaveTimer();
    }

    if (queuedExternal !== null) {
      this.callbacks.onApplyExternal(queuedExternal);
    }
  }

  flushSaveNow(): void {
    if (this.composing) return;
    this.clearSaveTimer();
    if (this.pendingLocalMarkdown !== null) {
      const toSave = this.pendingLocalMarkdown;
      this.pendingLocalMarkdown = null;
      this.trackSave(this.callbacks.onFlushSave(toSave));
    }
  }

  /**
   * Flushes any debounced edit and awaits both the triggered save and any
   * already in-flight save promise. Returns `false` if blocked by active IME
   * composition so callers can defer restart without losing characters.
   */
  async flushSaveAsync(): Promise<boolean> {
    if (this.composing) return false;
    this.flushSaveNow();
    if (this.inFlightSave) {
      await this.inFlightSave;
    }
    return true;
  }

  reset(): void {
    this.composing = false;
    this.clearSaveTimer();
    this.pendingLocalMarkdown = null;
    this.pendingExternalMarkdown = null;
  }

  private armSaveTimer(): void {
    this.clearSaveTimer();
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      if (this.composing) return;
      if (this.pendingLocalMarkdown !== null) {
        const toSave = this.pendingLocalMarkdown;
        this.pendingLocalMarkdown = null;
        this.trackSave(this.callbacks.onFlushSave(toSave));
      }
    }, this.debounceMs);
  }

  private trackSave(res: Promise<void> | void): void {
    if (res && typeof (res as Promise<void>).then === "function") {
      const wrapped = Promise.resolve(res).finally(() => {
        if (this.inFlightSave === wrapped) {
          this.inFlightSave = null;
        }
      });
      this.inFlightSave = wrapped;
    }
  }

  private clearSaveTimer(): void {
    if (this.saveTimer !== null) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
  }
}
