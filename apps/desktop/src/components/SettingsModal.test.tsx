import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SettingsModal } from "./SettingsModal";
import { DEFAULT_TYPOGRAPHY } from "../settings/typography";

afterEach(() => {
  cleanup();
});

function renderSettings(feedName: string, onChangeFeedName = vi.fn()) {
  render(
    <SettingsModal
      open
      theme="system"
      typography={{ ...DEFAULT_TYPOGRAPHY }}
      feedName={feedName}
      onChangeTheme={vi.fn()}
      onChangeTypography={vi.fn()}
      onChangeFeedName={onChangeFeedName}
      onClose={vi.fn()}
    />
  );
  return onChangeFeedName;
}

describe("Settings feed name", () => {
  it("selects a preset", () => {
    const onChange = renderSettings("Memos");
    expect(screen.getByRole("radio", { name: "Memos" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.queryByLabelText("Custom feed name")).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "Threads" }));
    expect(onChange).toHaveBeenCalledWith("Threads");
  });

  it("applies a sanitized custom name live and falls back to Memos when empty", () => {
    const onChange = renderSettings("Memos");
    fireEvent.click(screen.getByRole("radio", { name: "Custom" }));
    const input = screen.getByLabelText("Custom feed name") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "  Daily  log " } });
    expect(onChange).toHaveBeenLastCalledWith("Daily log");
    // The draft keeps what was typed so the cursor does not jump while editing.
    expect(input.value).toBe("  Daily  log ");
    fireEvent.change(input, { target: { value: "   " } });
    expect(onChange).toHaveBeenLastCalledWith("Memos");
  });

  it("opens in custom mode for a non-preset name", () => {
    renderSettings("随笔流");
    expect(screen.getByRole("radio", { name: "Custom" }).getAttribute("aria-checked")).toBe("true");
    expect((screen.getByLabelText("Custom feed name") as HTMLInputElement).value).toBe("随笔流");
  });

  it("resets the feed name with the other defaults", () => {
    const onChange = renderSettings("Threads");
    fireEvent.click(screen.getByRole("button", { name: /Reset to defaults/ }));
    expect(onChange).toHaveBeenCalledWith("Memos");
  });
});
