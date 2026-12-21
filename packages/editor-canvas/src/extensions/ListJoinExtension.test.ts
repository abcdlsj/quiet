import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, describe, expect, it } from "vitest";
import { markdownToTiptap, tiptapToMarkdown } from "../markdown";
import { ListJoinExtension } from "./ListJoinExtension";

let editor: Editor | null = null;

afterEach(() => {
  editor?.destroy();
  editor = null;
});

function makeEditor(markdown: string): Editor {
  editor = new Editor({
    element: document.createElement("div"),
    extensions: [StarterKit.configure({ link: false }), ListJoinExtension],
    content: markdownToTiptap(markdown),
  });
  return editor;
}

function posOf(ed: Editor, text: string): number {
  let pos = -1;
  ed.state.doc.descendants((node, p) => {
    if (node.isText && node.text === text) pos = p;
  });
  return pos;
}

function pressBackspace(ed: Editor) {
  const event = new KeyboardEvent("keydown", { key: "Backspace", bubbles: true });
  ed.view.someProp("handleKeyDown", (f) => f(ed.view, event));
}

describe("ListJoinExtension", () => {
  it("rejoins and renumbers after removing a middle item and its leftover blank line", () => {
    const ed = makeEditor("1. aa\n2. bb\n3. cc\n");
    const b = posOf(ed, "bb");
    ed.commands.setTextSelection({ from: b, to: b + 2 });
    ed.commands.deleteSelection();
    pressBackspace(ed); // lift the empty item out: list splits around a blank paragraph
    expect(tiptapToMarkdown(ed.getJSON())).toBe("1. aa\n\n1. cc\n");
    pressBackspace(ed); // remove the blank paragraph: lists become adjacent and merge
    expect(tiptapToMarkdown(ed.getJSON())).toBe("1. aa\n2. cc\n");
    expect(ed.state.doc.childCount).toBe(2); // one list + trailing paragraph
  });

  it("does not merge lists of different kinds", () => {
    const ed = makeEditor("1. aa\n\nx\n\n- cc\n");
    const x = posOf(ed, "x");
    ed.commands.setTextSelection({ from: x, to: x + 1 });
    ed.commands.deleteSelection();
    pressBackspace(ed);
    expect(ed.getJSON().content?.map((n) => n.type).slice(0, 2)).toEqual([
      "orderedList",
      "bulletList",
    ]);
  });

  it("leaves untouched separate lists alone", () => {
    const ed = makeEditor("1. aa\n\n1. cc\n\ntail\n");
    const t = posOf(ed, "tail");
    ed.commands.setTextSelection(t + 4);
    ed.commands.insertContent("!");
    expect(tiptapToMarkdown(ed.getJSON())).toBe("1. aa\n\n1. cc\n\ntail!\n");
  });
});
