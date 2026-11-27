import { afterEach, describe, expect, it } from "vitest";
import {
  buildContextMenuItems,
  clampMenuPosition,
  inspectContextTarget,
  type ContextMenuItem,
} from "./contextMenu";

afterEach(() => {
  document.body.innerHTML = "";
});

const labels = (items: ContextMenuItem[]) =>
  items.map((i) => (i === "separator" ? "---" : `${i.label}${i.disabled ? " (off)" : ""}`));

describe("inspectContextTarget", () => {
  it("finds editable inputs and textareas but not read-only or non-text fields", () => {
    document.body.innerHTML = `
      <input id="t" type="text" value="hello" />
      <input id="ro" type="text" readonly />
      <input id="cb" type="checkbox" />
      <textarea id="ta"></textarea>
      <button id="b">x</button>`;
    const get = (id: string) => document.getElementById(id)!;
    expect(inspectContextTarget(get("t")).editable).toBe(get("t"));
    expect(inspectContextTarget(get("ta")).editable).toBe(get("ta"));
    expect(inspectContextTarget(get("ro")).editable).toBeNull();
    expect(inspectContextTarget(get("cb")).editable).toBeNull();
    expect(inspectContextTarget(get("b")).editable).toBeNull();

    const input = get("t") as HTMLInputElement;
    input.setSelectionRange(0, 3);
    expect(inspectContextTarget(input).hasSelection).toBe(true);
  });

  it("resolves contenteditable hosts and editor links", () => {
    document.body.innerHTML = `
      <div class="quiet-prosemirror" contenteditable="true">
        <p>Read <a id="ok" href="https://example.com">docs</a>
        and <a id="bad" href="javascript:alert(1)">this</a></p>
      </div>
      <div class="quiet-prosemirror" contenteditable="false"><a id="ro" href="mailto:a@b.co">mail</a></div>`;
    const ok = inspectContextTarget(document.getElementById("ok"));
    expect(ok.editable?.classList.contains("quiet-prosemirror")).toBe(true);
    expect(ok.link).toEqual({
      href: "https://example.com",
      url: "https://example.com/",
      internal: false,
    });
    expect(inspectContextTarget(document.getElementById("bad")).link?.url).toBeNull();

    const ro = inspectContextTarget(document.getElementById("ro"));
    expect(ro.editable).toBeNull();
    expect(ro.link?.url).toBe("mailto:a@b.co");
  });

  it("returns nothing for plain UI", () => {
    document.body.innerHTML = `<nav><span id="s">Pages</span></nav>`;
    expect(inspectContextTarget(document.getElementById("s"))).toEqual({
      editable: null,
      link: null,
      hasSelection: false,
    });
  });
});

describe("buildContextMenuItems", () => {
  const editable = document.createElement("div");

  it("shows nothing outside editable text and links", () => {
    expect(buildContextMenuItems({ editable: null, link: null, hasSelection: false }, true)).toEqual([]);
  });

  it("offers edit commands in editable text, disabling Cut/Copy without a selection", () => {
    const items = buildContextMenuItems({ editable, link: null, hasSelection: false }, true);
    expect(labels(items)).toEqual(["Cut (off)", "Copy (off)", "Paste", "---", "Select All"]);
    const withSel = buildContextMenuItems({ editable, link: null, hasSelection: true }, false);
    expect(labels(withSel)).toEqual(["Cut", "Copy", "Paste", "---", "Select All"]);
    expect(withSel[0] !== "separator" && withSel[0].shortcut).toBe("Ctrl+X");
  });

  it("adds link actions, and hides Open Link for unsafe URLs", () => {
    const link = { href: "https://example.com", url: "https://example.com/", internal: false };
    expect(labels(buildContextMenuItems({ editable, link, hasSelection: false }, true))).toEqual([
      "Open Link",
      "Copy Link",
      "---",
      "Cut (off)",
      "Copy (off)",
      "Paste",
      "---",
      "Select All",
    ]);
    const unsafe = { href: "javascript:alert(1)", url: null, internal: false };
    expect(labels(buildContextMenuItems({ editable: null, link: unsafe, hasSelection: false }, true))).toEqual([
      "Copy Link",
    ]);
    const internal = { href: "pages/Sub.md", url: null, internal: true };
    expect(labels(buildContextMenuItems({ editable: null, link: internal, hasSelection: false }, true))).toEqual([
      "Open Page",
      "Copy Link",
    ]);
  });
});

describe("clampMenuPosition", () => {
  it("keeps the menu inside the viewport", () => {
    expect(clampMenuPosition(100, 100, 200, 150, 1000, 800)).toEqual({ left: 100, top: 100 });
    // Near the right/bottom edges it flips to the other side of the pointer.
    expect(clampMenuPosition(950, 750, 200, 150, 1000, 800)).toEqual({ left: 750, top: 600 });
    // A menu taller than the space above and below is pinned to the margin.
    expect(clampMenuPosition(10, 100, 200, 900, 1000, 800)).toEqual({ left: 10, top: 8 });
  });
});
