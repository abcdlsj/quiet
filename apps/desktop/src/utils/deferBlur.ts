/**
 * Defers blur-triggered UI collapse/unmount until after an in-progress pointer
 * click finishes (`pointerup` + macrotask for `click`).
 *
 * Without this, clicking a button while an inline editor or date input is
 * focused fires `blur` on `mousedown`, which can unmount/resize the focused
 * control and shift the target button out from under the cursor before
 * `mouseup`/`click` fires — swallowing the first click.
 *
 * When no pointer is pressed (e.g. keyboard Tab, programmatic blur, or unit
 * tests dispatching `blur` directly), the callback executes synchronously.
 */

let pointerPressed = false;
let initialized = false;
const pendingCallbacks: Array<() => void> = [];

function flushPending() {
  if (pendingCallbacks.length === 0) return;
  const toRun = pendingCallbacks.splice(0, pendingCallbacks.length);
  // Schedule after the synchronous `click` event that follows `pointerup`.
  window.setTimeout(() => {
    for (const fn of toRun) {
      fn();
    }
  }, 0);
}

function ensureListeners() {
  if (initialized || typeof window === "undefined") return;
  initialized = true;
  window.addEventListener(
    "pointerdown",
    () => {
      pointerPressed = true;
    },
    true
  );
  const onRelease = () => {
    pointerPressed = false;
    flushPending();
  };
  window.addEventListener("pointerup", onRelease, true);
  window.addEventListener("pointercancel", onRelease, true);
  window.addEventListener("blur", onRelease);
}

export function runAfterPointerUp(fn: () => void): void {
  ensureListeners();
  if (!pointerPressed) {
    fn();
    return;
  }
  pendingCallbacks.push(fn);
}
