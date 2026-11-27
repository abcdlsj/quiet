/**
 * Side peek state (right-side slide-in detail panel; replaces the M2 Split
 * Reference Pane, see docs/DECISIONS.md §8).
 *
 * `closing` keeps the panel mounted while its slide-out animation plays; the
 * view dispatches `closed` once the animation (or its reduced-motion fallback)
 * finishes.
 */
export type PeekPhase = "closed" | "open" | "closing";

export interface PeekState {
  docId: string | null;
  phase: PeekPhase;
}

export type PeekAction =
  | { type: "open"; docId: string }
  | { type: "close" }
  | { type: "closed" };

export const INITIAL_PEEK: PeekState = { docId: null, phase: "closed" };

export function peekReducer(state: PeekState, action: PeekAction): PeekState {
  switch (action.type) {
    case "open":
      // Re-opening while closing (or swapping documents) keeps the panel in place.
      if (state.phase === "open" && state.docId === action.docId) return state;
      return { docId: action.docId, phase: "open" };
    case "close":
      return state.phase === "open" ? { ...state, phase: "closing" } : state;
    case "closed":
      return state.phase === "closing" ? INITIAL_PEEK : state;
    default:
      return state;
  }
}

export const PEEK_MIN_WIDTH = 420;
export const PEEK_MAX_WIDTH = 720;
export const PEEK_RESIZE_MIN_WIDTH = 360;
const PEEK_RATIO = 0.46;
/** Free space kept visible to the left of the peek even in tiny windows. */
const PEEK_MIN_LEFT_GAP = 48;
/** Horizontal canvas padding around the reading column (`.canvas-scroll`). */
const CANVAS_GUTTER = 48;
const PEEK_WIDTH_STORAGE_KEY = "quiet.peekWidth";

export function loadPeekWidth(): number | null {
  try {
    const raw = window.localStorage.getItem(PEEK_WIDTH_STORAGE_KEY);
    if (!raw) return null;
    const n = Number(raw);
    return Number.isFinite(n) && n >= PEEK_RESIZE_MIN_WIDTH ? Math.round(n) : null;
  } catch {
    return null;
  }
}

export function savePeekWidth(width: number | null): void {
  try {
    if (width === null) {
      window.localStorage.removeItem(PEEK_WIDTH_STORAGE_KEY);
    } else {
      window.localStorage.setItem(PEEK_WIDTH_STORAGE_KEY, String(Math.round(width)));
    }
  } catch {
    // Ignore storage errors in private mode.
  }
}

export interface PeekLayout {
  /** Panel width in CSS px. */
  width: number;
  /**
   * Leftward translateX (px) applied to the primary pane while the peek is open,
   * so the centred reading column stays readable beside the panel when the
   * window is wide enough. Transform-only: the primary document never reflows.
   */
  shift: number;
}

/**
 * Pure layout for the side peek given the canvas width, primary column measure,
 * and an optional user-dragged width override.
 */
export function computePeekLayout(
  canvasWidth: number,
  measure = 680,
  customWidth?: number | null
): PeekLayout {
  if (!Number.isFinite(canvasWidth) || canvasWidth <= 0) {
    return { width: customWidth ?? PEEK_MIN_WIDTH, shift: 0 };
  }
  const maxAllowed = Math.max(Math.min(PEEK_RESIZE_MIN_WIDTH, canvasWidth), canvasWidth - PEEK_MIN_LEFT_GAP);
  let width: number;
  if (typeof customWidth === "number" && Number.isFinite(customWidth)) {
    const minAllowed = Math.min(PEEK_RESIZE_MIN_WIDTH, canvasWidth);
    width = Math.round(Math.max(minAllowed, Math.min(maxAllowed, customWidth)));
  } else {
    const preferred = Math.round(canvasWidth * PEEK_RATIO);
    width = Math.max(
      Math.min(PEEK_MIN_WIDTH, canvasWidth),
      Math.min(PEEK_MAX_WIDTH, preferred, canvasWidth - PEEK_MIN_LEFT_GAP)
    );
  }
  // Centre the column in the space left of the panel, but never push it past the
  // canvas' left gutter. Clamp `measure` to the available content width so wide,
  // full-width, and card-grid views never shift behind the sidebar.
  const actualMeasure = Math.min(measure, Math.max(0, canvasWidth - 2 * CANVAS_GUTTER));
  const ideal = width / 2;
  const maxShift = Math.max(0, (canvasWidth - actualMeasure) / 2 - CANVAS_GUTTER);
  const shift = Math.round(Math.min(ideal, maxShift));
  return { width, shift };
}
