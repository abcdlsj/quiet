import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, describe, expect, it } from "vitest";
import { markdownToTiptap, tiptapToMarkdown } from "../markdown";
import { TrailingBreakCaretExtension } from "./TrailingBreakCaretExtension";

let editor: Editor | null = null;

afterEach(() => {
  editor?.destroy();
  editor = null;
});

function makeEditor(markdown: string): Editor {
  editor = new Editor({
    element: document.createElement("div"),
    extensions: [StarterKit.configure({ link: false }), TrailingBreakCaretExtension],
    content: markdownToTiptap(markdown),
  });
  return editor;
}

describe("TrailingBreakCaretExtension", () => {
  it("adds a strut only to lines that end in a hard break", () => {
    const ed = makeEditor("one\n\ntwo");
    expect(ed.view.dom.querySelectorAll(".quiet-trailing-break-strut")).toHaveLength(0);

    ed.commands.focus("end");
    ed.commands.setHardBreak();
    const struts = ed.view.dom.querySelectorAll(".quiet-trailing-break-strut");
    expect(struts).toHaveLength(1);
    expect(struts[0].closest("p")?.textContent).toContain("two");

    ed.commands.insertContent("three");
    expect(ed.view.dom.querySelectorAll(".quiet-trailing-break-strut")).toHaveLength(0);
  });

  it("is not serialized into Markdown", () => {
    const ed = makeEditor("one");
    ed.commands.focus("end");
    ed.commands.setHardBreak();
    ed.commands.insertContent("two");
    expect(tiptapToMarkdown(ed.getJSON())).not.toContain("​");
  });
});
