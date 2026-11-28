import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PageTreePicker } from "./PageTreePicker";
import type { PageTreeNode } from "../types";

afterEach(() => {
  cleanup();
});

const TREE: PageTreeNode[] = [
  {
    id: "P1",
    rel_path: "pages/Work.md",
    title: "Work",
    excerpt: "",
    sort_order: 0,
    char_count: 10,
    total_char_count: 30,
    children: [
      {
        id: "P1_1",
        rel_path: "pages/Work/Q4.md",
        title: "Q4 Plan",
        excerpt: "",
        sort_order: 0,
        char_count: 10,
        total_char_count: 20,
        children: [
          {
            id: "P1_1_1",
            rel_path: "pages/Work/Q4/Release.md",
            title: "Release Checklist",
            excerpt: "",
            sort_order: 0,
            char_count: 10,
            total_char_count: 10,
            children: [],
          },
        ],
      },
    ],
  },
];

describe("PageTreePicker", () => {
  it("expands nested branches layer by layer and selects deeply nested pages", () => {
    const onChange = vi.fn();
    render(
      <PageTreePicker
        ariaLabel="Startup page"
        rootOption={{ value: "__stream__", label: "Thread", hint: "Timeline", icon: "stream" }}
        pageTree={TREE}
        value="__stream__"
        onChange={onChange}
      />
    );

    const trigger = screen.getByRole("combobox", { name: "Startup page" });
    fireEvent.click(trigger);

    // Top-level branch auto-expands for small tree, showing level 2 (Q4 Plan) while level 3 is collapsed
    expect(screen.getByRole("option", { name: /Q4 Plan/ })).toBeTruthy();
    expect(screen.queryByRole("option", { name: /Release Checklist/ })).toBeNull();

    // Expand Q4 Plan to reveal level 3
    fireEvent.click(screen.getByRole("button", { name: "Expand Q4 Plan" }));
    const leaf = screen.getByRole("option", { name: /Release Checklist/ });
    fireEvent.click(leaf);

    expect(onChange).toHaveBeenCalledWith("P1_1_1");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("auto-expands ancestors of the currently selected deep page", () => {
    render(
      <PageTreePicker
        ariaLabel="Destination parent"
        rootOption={{ value: "", label: "Root", hint: "pages/", icon: "root" }}
        pageTree={TREE}
        value="P1_1_1"
        onChange={vi.fn()}
        fullWidth
      />
    );

    const trigger = screen.getByRole("combobox", { name: "Destination parent" });
    expect(trigger.textContent).toContain("Release Checklist");

    fireEvent.click(trigger);
    expect(screen.getByRole("option", { name: /Release Checklist/ }).getAttribute("aria-selected")).toBe("true");
  });
});
