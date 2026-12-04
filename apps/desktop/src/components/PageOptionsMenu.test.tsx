import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PageOptionsMenu } from "./PageOptionsMenu";

afterEach(() => {
  cleanup();
});

describe("PageOptionsMenu", () => {
  const base = {
    font: "default" as const,
    width: "default" as const,
    showSubpages: "default" as const,
    showLinkedReferences: "default" as const,
    showOutline: false,
  };

  it("opens from the ⋯ button and reports font, width, subpages, linked references, and outline changes", () => {
    const onChange = vi.fn();
    render(
      <PageOptionsMenu
        display={base}
        onChange={onChange}
        showSubpagesToggle
        showLinkedReferencesToggle
        showOutlineToggle
      />
    );
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Page options" }));
    expect(screen.getByRole("dialog", { name: "Page options" })).toBeTruthy();
    const fonts = within(screen.getByRole("radiogroup", { name: "Font" }));
    expect(fonts.getByRole("radio", { name: "Default" }).getAttribute("aria-checked")).toBe("true");
    const widths = within(screen.getByRole("radiogroup", { name: "Page width" }));
    expect(widths.getByRole("radio", { name: "Default" }).getAttribute("aria-checked")).toBe("true");

    fireEvent.click(screen.getByRole("radio", { name: "Serif (Songti)" }));
    expect(onChange).toHaveBeenLastCalledWith({ ...base, font: "serif" });
    fireEvent.click(screen.getByRole("radio", { name: "Wide" }));
    expect(onChange).toHaveBeenLastCalledWith({ ...base, width: "wide" });
    const subpages = within(screen.getByRole("radiogroup", { name: "Subpages" }));
    expect(subpages.getByRole("radio", { name: "Default" }).getAttribute("aria-checked")).toBe(
      "true"
    );
    fireEvent.click(subpages.getByRole("radio", { name: "Hide" }));
    expect(onChange).toHaveBeenLastCalledWith({ ...base, showSubpages: false });
    fireEvent.click(subpages.getByRole("radio", { name: "Show" }));
    expect(onChange).toHaveBeenLastCalledWith({ ...base, showSubpages: true });
    const linkedRefs = within(screen.getByRole("radiogroup", { name: "Linked references" }));
    expect(linkedRefs.getByRole("radio", { name: "Default" }).getAttribute("aria-checked")).toBe(
      "true"
    );
    fireEvent.click(linkedRefs.getByRole("radio", { name: "Hide" }));
    expect(onChange).toHaveBeenLastCalledWith({ ...base, showLinkedReferences: false });
    fireEvent.click(linkedRefs.getByRole("radio", { name: "Show" }));
    expect(onChange).toHaveBeenLastCalledWith({ ...base, showLinkedReferences: true });
    fireEvent.click(screen.getByRole("switch", { name: "Floating outline" }));
    expect(onChange).toHaveBeenLastCalledWith({ ...base, showOutline: true });
  });

  it("hides the width control in the side peek and closes on Escape", () => {
    render(
      <PageOptionsMenu display={{ ...base, font: "space" }} onChange={vi.fn()} showWidth={false} />
    );
    fireEvent.click(screen.getByRole("button", { name: "Page options" }));
    expect(screen.queryByRole("radio", { name: "Wide" })).toBeNull();
    expect(
      screen.getByRole("radio", { name: "Space Grotesk" }).getAttribute("aria-checked")
    ).toBe("true");

    act(() => {
      fireEvent.keyDown(document, { key: "Escape" });
    });
    expect(screen.getByRole("button", { name: "Page options" }).getAttribute("aria-expanded")).toBe(
      "false"
    );
  });

  it("triggers onOpenVersionHistory and closes the popover when clicked", () => {
    const onOpenVersionHistory = vi.fn();
    render(
      <PageOptionsMenu
        display={base}
        onChange={vi.fn()}
        onOpenVersionHistory={onOpenVersionHistory}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "Page options" }));
    fireEvent.click(screen.getByRole("button", { name: "Version history" }));
    expect(onOpenVersionHistory).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Page options" }).getAttribute("aria-expanded")).toBe(
      "false"
    );
  });
});
