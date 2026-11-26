/** `true` when the OS asks for reduced motion; animations then complete instantly. */
export function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/** Duration to wait for an exit animation (0 under reduced motion). */
export function exitDuration(ms: number): number {
  return prefersReducedMotion() ? 0 : ms;
}
