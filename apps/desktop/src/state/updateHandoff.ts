import type { EditorSelectionRange } from "@quiet/editor-canvas";
import type { ActiveRoute } from "../types";
import type { NavigationHistory } from "./history";
import type { WorkspaceTab } from "./tabs";

/**
 * Participant in the zero-data-loss restart barrier.
 * Editors, modals, and views register flush/guard/snapshot callbacks so
 * clicking Update never discards debounced edits or in-memory drafts.
 */
export interface RestartParticipant {
  id: string;
  /** Returns a human-readable reason when automatic restart should pause at "↻ Ready". */
  getBlockingReason?: () => string | null;
  /** Flushes pending debounced edits and awaits disk persistence. */
  flushBeforeRestart?: () => Promise<void>;
  /** Captures ephemeral UI state to merge into `update-handoff.json`. */
  captureState?: () => Record<string, unknown>;
}

export interface QuietHandoffState {
  workspacePath?: string;
  activeRoute?: ActiveRoute;
  navHistory?: NavigationHistory;
  tabs?: WorkspaceTab[];
  activeTabKey?: string;
  peekDocId?: string | null;
  sidebarWidth?: number;
  sidebarCollapsed?: boolean;
  sidebarExpandedIds?: Record<string, boolean>;
  primaryScrollTop?: number;
  primarySelection?: EditorSelectionRange | null;
  peekScrollTop?: number;
  peekSelection?: EditorSelectionRange | null;
  streamScrollTop?: number;
  inlineCaptureDraft?: {
    expanded: boolean;
    title: string;
    body: string;
  };
  quickCaptureDraft?: {
    open: boolean;
    title: string;
    tags: string;
    body: string;
  };
}

export class FlushRegistry {
  private readonly participants = new Map<string, RestartParticipant>();

  register(participant: RestartParticipant): () => void {
    this.participants.set(participant.id, participant);
    return () => {
      if (this.participants.get(participant.id) === participant) {
        this.participants.delete(participant.id);
      }
    };
  }

  getBlockingReasons(): string[] {
    const reasons: string[] = [];
    for (const p of this.participants.values()) {
      const reason = p.getBlockingReason?.();
      if (reason) reasons.push(reason);
    }
    return reasons;
  }

  /**
   * Flushes all registered participants in parallel. If ANY participant fails
   * to persist its edits, throws so restart is aborted and data stays intact.
   */
  async flushAll(): Promise<void> {
    const tasks: Promise<void>[] = [];
    for (const p of this.participants.values()) {
      if (p.flushBeforeRestart) {
        tasks.push(p.flushBeforeRestart());
      }
    }
    await Promise.all(tasks);
  }

  captureAll(): Record<string, unknown> {
    const merged: Record<string, unknown> = {};
    for (const p of this.participants.values()) {
      if (p.captureState) {
        Object.assign(merged, p.captureState());
      }
    }
    return merged;
  }
}
