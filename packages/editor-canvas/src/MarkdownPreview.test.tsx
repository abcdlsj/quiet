import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { MarkdownPreview } from "./MarkdownPreview";

describe("MarkdownPreview", () => {
  it("renders rich blocks and inline marks using the shared editor surface", () => {
    const md = [
      "# Hidden Heading",
      "",
      "Paragraph with **bold**, *italic*, `inlineCode`, ~~old~~, and ==focus==.",
      "",
      "- [x] Done task",
      "- [ ] Open task @(2026-12-31 !)",
      "",
      "> [!TIP]",
      "> View and Editor share the exact same tokens.",
      "",
      "```ts",
      "const ok = true;",
      "```",
    ].join("\n");

    const { container } = render(
      <MarkdownPreview markdown={md} hideLeadingHeading />
    );

    expect(container.querySelector(".quiet-editor-root.quiet-preview-root")).toBeTruthy();
    expect(container.querySelector(".quiet-prosemirror")).toBeTruthy();
    // Leading H1 is hidden when `hideLeadingHeading` is true.
    expect(container.querySelector("h1")).toBeNull();
    expect(screen.getByText("bold").tagName).toBe("STRONG");
    expect(screen.getByText("italic").tagName).toBe("EM");
    expect(screen.getByText("inlineCode").tagName).toBe("CODE");
    expect(screen.getByText("old").tagName).toBe("S");
    expect(screen.getByText("focus").tagName).toBe("MARK");

    const checkboxes = container.querySelectorAll<HTMLInputElement>(
      'ul[data-type="taskList"] input[type="checkbox"]'
    );
    expect(checkboxes).toHaveLength(2);
    expect(checkboxes[0].checked).toBe(true);
    expect(checkboxes[1].checked).toBe(false);

    const callout = container.querySelector('.quiet-callout[data-callout="tip"]');
    expect(callout).toBeTruthy();
    expect(callout?.textContent).toContain("Tip");
    expect(callout?.textContent).toContain("View and Editor share the exact same tokens.");

    expect(container.querySelector("pre code")?.textContent).toBe("const ok = true;");
    expect(container.querySelector(".quiet-mention-date")).toBeTruthy();
  });

  it("applies compact modifier class for card grid previews", () => {
    const { container } = render(
      <MarkdownPreview markdown="Compact **card** preview" compact />
    );
    expect(container.querySelector(".quiet-preview-root--compact")).toBeTruthy();
    expect(screen.getByText("card").tagName).toBe("STRONG");
  });
});
