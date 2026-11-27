import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const writeClipboardText = vi.fn().mockResolvedValue(undefined);
const openExternalUrl = vi.fn().mockResolvedValue(undefined);
vi.mock("../api", () => ({
  api: {
    writeClipboardText: (t: string) => writeClipboardText(t),
    readClipboardText: () => Promise.resolve(""),
    openExternalUrl: (u: string) => openExternalUrl(u),
  },
}));

import { ContextMenu } from "./ContextMenu";

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

function rightClick(el: Element) {
  const evt = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 40, clientY: 50 });
  act(() => {
    el.dispatchEvent(evt);
  });
  return evt;
}

describe("ContextMenu", () => {
  it("suppresses the native menu everywhere and shows nothing on plain UI", () => {
    render(<ContextMenu />);
    const span = document.createElement("span");
    document.body.appendChild(span);
    const evt = rightClick(span);
    expect(evt.defaultPrevented).toBe(true);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("shows edit commands for inputs and closes on Escape", () => {
    render(<ContextMenu />);
    const input = document.createElement("input");
    document.body.appendChild(input);
    rightClick(input);
    expect(screen.getAllByRole("menuitem").map((b) => b.textContent)).toEqual([
      "Cut⌘X",
      "Copy⌘C",
      "Paste⌘V",
      "Select All⌘A",
    ].map((s) => (navigator.platform.includes("Mac") ? s : s.replace("⌘", "Ctrl+"))));
    act(() => {
      fireEvent.keyDown(document, { key: "Escape" });
    });
    expect(screen.getByRole("menu").getAttribute("data-state")).toBe("closing");
  });

  it("copies and opens editor links", () => {
    render(<ContextMenu />);
    document.body.insertAdjacentHTML(
      "beforeend",
      `<div class="quiet-prosemirror" contenteditable="true"><a href="https://example.com/x">x</a></div>`
    );
    const link = document.querySelector("a")!;
    rightClick(link);
    fireEvent.click(screen.getByRole("menuitem", { name: "Copy Link" }));
    expect(writeClipboardText).toHaveBeenCalledWith("https://example.com/x");

    rightClick(link);
    fireEvent.click(screen.getByRole("menuitem", { name: "Open Link" }));
    expect(openExternalUrl).toHaveBeenCalledWith("https://example.com/x");
  });

  it("closes on outside pointerdown and scroll", () => {
    render(<ContextMenu />);
    const input = document.createElement("input");
    document.body.appendChild(input);
    rightClick(input);
    act(() => {
      document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    });
    expect(screen.getByRole("menu").getAttribute("data-state")).toBe("closing");

    rightClick(input);
    expect(screen.getByRole("menu").getAttribute("data-state")).toBe("open");
    act(() => {
      window.dispatchEvent(new Event("scroll"));
    });
    expect(screen.getByRole("menu").getAttribute("data-state")).toBe("closing");
  });
});
