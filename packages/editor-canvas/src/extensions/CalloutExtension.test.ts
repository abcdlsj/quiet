import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, describe, expect, it } from "vitest";
import { markdownToTiptap, tiptapToMarkdown } from "../markdown";
import { CalloutExtension } from "./CalloutExtension";

// The React node view needs a React-rendered editor; schema, input rules, and
// keymaps are what these tests exercise, so render the plain `renderHTML`.
const HeadlessCallout = CalloutExtension.extend({ addNodeView: () => null });

let editor: Editor | null = null;

afterEach(() => {
  editor?.destroy();
  editor = null;
});

function makeEditor(markdown: string): Editor {
  editor = new Editor({
    element: document.createElement("div"),
    extensions: [StarterKit.configure({ link: false }), HeadlessCallout],
    content: markdownToTiptap(markdown),
  });
  return editor;
}

/** Types `text` at the cursor through ProseMirror's text-input path (fires input rules). */
function typeText(ed: Editor, text: string) {
  for (const ch of text) {
    const { from, to } = ed.state.selection;
    const handled = ed.view.someProp("handleTextInput", (f) =>
      f(ed.view, from, to, ch, () => ed.state.tr.insertText(ch, from, to))
    );
    if (!handled) ed.view.dispatch(ed.state.tr.insertText(ch, from, to));
  }
}

function pressBackspace(ed: Editor) {
  const event = new KeyboardEvent("keydown", { key: "Backspace", bubbles: true });
  ed.view.someProp("handleKeyDown", (f) => f(ed.view, event));
}

describe("CalloutExtension", () => {
  it("typing `> [!TIP]` on an empty line produces a tip callout", () => {
    const ed = makeEditor("");
    ed.commands.focus("start");
    typeText(ed, "> [!TIP]");
    const first = ed.getJSON().content?.[0];
    expect(first?.type).toBe("callout");
    expect(first?.attrs?.kind).toBe("tip");

    typeText(ed, "Ship it.");
    expect(tiptapToMarkdown(ed.getJSON())).toBe("> [!TIP]\n> Ship it.\n");
  });

  it("ignores unknown markers and markers outside a blockquote", () => {
    const ed = makeEditor("");
    ed.commands.focus("start");
    typeText(ed, "[!TIP]");
    expect(ed.getJSON().content?.[0]?.type).toBe("paragraph");

    ed.commands.setContent(markdownToTiptap(""));
    ed.commands.focus("start");
    typeText(ed, "> [!INFO]");
    expect(ed.getJSON().content?.[0]?.type).toBe("blockquote");
  });

  it("edits inside a callout keep it a callout on save", () => {
    const ed = makeEditor("> [!WARNING]\n> Old text.\n");
    ed.commands.focus("end");
    typeText(ed, " More.");
    expect(tiptapToMarkdown(ed.getJSON())).toBe("> [!WARNING]\n> Old text. More.\n");
  });

  it("Backspace at the start of a callout drops the marker, leaving a blockquote", () => {
    const ed = makeEditor("> [!NOTE]\n> Body.\n");
    ed.commands.focus("start");
    expect(ed.state.selection.$from.parent.textContent).toBe("Body.");
    pressBackspace(ed);
    expect(tiptapToMarkdown(ed.getJSON())).toBe("> Body.\n");
  });
});
