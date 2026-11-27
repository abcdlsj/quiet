import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { useFocusOnOpen } from "./useFocusOnOpen";
import type { PresenceState } from "./usePresence";

afterEach(cleanup);

function Dialog({ open, presence }: { open: boolean; presence: PresenceState }) {
  const ref = useRef<HTMLInputElement>(null);
  useFocusOnOpen(ref, open, presence);
  return presence === "unmounted" ? null : <input ref={ref} aria-label="query" />;
}

describe("useFocusOnOpen", () => {
  it("focuses once the dialog mounts, even when it mounts after `open` flips", async () => {
    const other = document.createElement("button");
    document.body.appendChild(other);
    other.focus();

    // `usePresence` keeps the dialog unmounted for one render after `open` turns true.
    const { rerender } = render(<Dialog open presence="unmounted" />);
    rerender(<Dialog open presence="entering" />);

    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText("query")));
    other.remove();
  });

  it("does not steal focus while closing", async () => {
    const { rerender } = render(<Dialog open={false} presence="exiting" />);
    const other = document.createElement("button");
    document.body.appendChild(other);
    other.focus();
    rerender(<Dialog open={false} presence="exiting" />);
    await new Promise((r) => requestAnimationFrame(() => r(null)));
    expect(document.activeElement).toBe(other);
    other.remove();
  });
});
