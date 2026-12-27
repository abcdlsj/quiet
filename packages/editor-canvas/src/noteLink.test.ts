import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, describe, expect, it } from "vitest";
import { QuietLinkExtension } from "./extensions/QuietLinkExtension";
import { noteLinkId } from "./links";
import { markdownToTiptap, parseNoteLink, tiptapToMarkdown } from "./markdown";
import { insertNoteLink } from "./noteLink";

const href = "pages/海%20%23%28A%29.md#quiet=id%201";
const note = { label: "看[海] *星* $5 & \\", href };
let ed: Editor;
function create(content: string) {
  ed = new Editor({
    extensions: [StarterKit.configure({ link: false }), QuietLinkExtension],
    content,
  });
  return ed;
}

afterEach(() => ed?.destroy());

describe("Quiet note links", () => {
  it("preserves escaped labels, ID and path through paste and Markdown", () => {
    create("<p></p>");
    expect(insertNoteLink(ed.view, note)).toBe(true);
    const md = tiptapToMarkdown(ed.getJSON());
    expect(parseNoteLink(md.trim())).toEqual(note);
    const restored = markdownToTiptap(md);
    expect(restored.content?.[0].content?.[0].text).toBe(note.label);
    expect(tiptapToMarkdown(restored)).toBe(md);
    expect(noteLinkId(href)).toBe("id 1");
    expect(noteLinkId("pages/A.md#heading")).toBeNull();
    expect(noteLinkId("pages/A.md#quiet=%AB")).toBe("");
  });

  it("wraps selected words, leaves subsequent typing unlinked and undoes separately", () => {
    create("<p>先看海</p>");
    ed.commands.setTextSelection({ from: 2, to: 4 });
    expect(insertNoteLink(ed.view, note)).toBe(true);
    ed.commands.insertContent("。");
    expect(tiptapToMarkdown(ed.getJSON()).trim()).toBe(`先[看海](${href})。`);
    ed.commands.undo();
    expect(tiptapToMarkdown(ed.getJSON()).trim()).toBe(`先[看海](${href})`);
    ed.commands.undo();
    expect(tiptapToMarkdown(ed.getJSON()).trim()).toBe("先看海");
  });

  it("leaves ordinary links, multi-line text, and code alone", () => {
    for (const text of ["[x](pages/X.md)", "[x](https://example.org/a.md#quiet=id)", "[x](javascript:x.md#quiet=id)", `[x](${href}) text`, `[x\ny](${href})`]) {
      expect(parseNoteLink(text)).toBeNull();
    }
    create("<pre><code>abc</code></pre><p><code>abc</code></p>");
    for (const pos of [2, 7]) {
      ed.commands.setTextSelection(pos);
      expect(insertNoteLink(ed.view, note)).toBe(false);
    }
  });
});
