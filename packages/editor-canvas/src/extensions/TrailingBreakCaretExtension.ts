import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

const trailingBreakCaretKey = new PluginKey("quietTrailingBreakCaret");

/**
 * After `Shift+Enter` the new line holds only ProseMirror's trailing `<br>`,
 * and WebKit draws the caret there at the full line-box height (1.75× leading)
 * instead of the font's ascent + descent used on lines with text. A
 * zero-width text widget on that empty line gives WebKit real glyph metrics,
 * so the caret matches the height it has everywhere else.
 */
export const TrailingBreakCaretExtension = Extension.create({
  name: "quietTrailingBreakCaret",

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: trailingBreakCaretKey,
        props: {
          decorations(state) {
            const widgets: Decoration[] = [];
            state.doc.descendants((node, pos) => {
              if (!node.isTextblock) return true;
              const last = node.lastChild;
              if (last?.type.name === "hardBreak") {
                const end = pos + node.nodeSize - 1;
                widgets.push(
                  Decoration.widget(end, createStrut, {
                    // Before the cursor, so typed text still lands after the break.
                    side: -1,
                    key: "quiet-trailing-break-strut",
                  })
                );
              }
              return false;
            });
            return widgets.length ? DecorationSet.create(state.doc, widgets) : null;
          },
        },
      }),
    ];
  },
});

function createStrut(): HTMLElement {
  const span = document.createElement("span");
  span.className = "quiet-trailing-break-strut";
  span.textContent = "​";
  return span;
}
