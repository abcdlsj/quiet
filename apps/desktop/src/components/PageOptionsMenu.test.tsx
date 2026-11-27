import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PageOptionsMenu } from "./PageOptionsMenu";

afterEach(() => {
  cleanup();
});

describe("PageOptionsMenu", () => {
  it("opens from the ⋯ button and reports font and width changes", () => {
    const onChange = vi.fn();
    render(<PageOptionsMenu display={{ font: "default", width: "default" }} onChange={onChange} />);
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Page options" }));
    expect(screen.getByRole("dialog", { name: "Page options" })).toBeTruthy();
    const fonts = within(screen.getByRole("radiogroup", { name: "Font" }));
    expect(fonts.getByRole("radio", { name: "Default" }).getAttribute("aria-checked")).toBe("true");
    const widths = within(screen.getByRole("radiogroup", { name: "Page width" }));
    expect(widths.getByRole("radio", { name: "Default" }).getAttribute("aria-checked")).toBe("true");

    fireEvent.click(screen.getByRole("radio", { name: "Serif" }));
    expect(onChange).toHaveBeenLastCalledWith({ font: "serif", width: "default" });
    fireEvent.click(screen.getByRole("radio", { name: "Wide" }));
    expect(onChange).toHaveBeenLastCalledWith({ font: "default", width: "wide" });
  });

  it("hides the width control in the side peek and closes on Escape", () => {
    render(
      <PageOptionsMenu display={{ font: "mono", width: "default" }} onChange={vi.fn()} showWidth={false} />
    );
    fireEvent.click(screen.getByRole("button", { name: "Page options" }));
    expect(screen.queryByRole("radio", { name: "Wide" })).toBeNull();
    expect(
      screen.getByRole("radio", { name: "Mono" }).getAttribute("aria-checked")
    ).toBe("true");

    act(() => {
      fireEvent.keyDown(document, { key: "Escape" });
    });
    expect(screen.getByRole("button", { name: "Page options" }).getAttribute("aria-expanded")).toBe(
      "false"
    );
  });
});
