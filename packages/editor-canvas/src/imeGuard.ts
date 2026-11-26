/**
 * IME composition guard enforcing DESIGN.md §8.1:
 * Between `compositionstart` and `compositionend`, both debounced disk saves
 * and external file-watcher diff injections are suspended so CJK IME candidate
 * selection never loses characters or jumps the caret.
 */
export interface ImeSyncCallbacks {
  onFlushSave: (markdown: string) => void;
  onApplyExternal: (markdown: string) => void;
}

export class ImeSyncController {
  private composing = false;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingLocalMarkdown: string | null = null;
  private pendingExternalMarkdown: string | null = null;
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
      this.callbacks.onFlushSave(toSave);
    }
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
        this.callbacks.onFlushSave(toSave);
      }
    }, this.debounceMs);
  }

  private clearSaveTimer(): void {
    if (this.saveTimer !== null) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
  }
}
