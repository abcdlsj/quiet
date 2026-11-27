import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CanvasBackButton } from "./CanvasBackButton";

afterEach(() => {
  cleanup();
});

describe("CanvasBackButton", () => {
  it("stays hidden when there is no previous page in history", () => {
    render(<CanvasBackButton visible={false} previousTitle="Thread" onBack={vi.fn()} />);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("renders a minimalist back button with previous page hint and triggers onBack", () => {
    const onBack = vi.fn();
    render(<CanvasBackButton visible previousTitle="Architecture" onBack={onBack} />);

    const btn = screen.getByRole("button", { name: "Back to Architecture" });
    expect(btn.getAttribute("title")).toBe("Back to Architecture (⌘[)");

    fireEvent.click(btn);
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it("falls back to generic Back label when previous title is unknown", () => {
    render(<CanvasBackButton visible previousTitle={null} onBack={vi.fn()} />);

    const btn = screen.getByRole("button", { name: "Back" });
    expect(btn.getAttribute("title")).toBe("Back (⌘[)");
  });
});
