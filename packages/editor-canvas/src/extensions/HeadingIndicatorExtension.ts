import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

const headingIndicatorKey = new PluginKey("quietHeadingIndicator");

/**
 * Left-margin zero-jitter heading indicator (DESIGN.md §6.3):
 * Never injects `##` Markdown syntax into the line; instead adds a decoration
 * on the active heading node so CSS fades a quiet `11px` `H1`/`H2`/`H3` badge
 * into the left margin gutter (`-36px`).
 */
export const HeadingIndicatorExtension = Extension.create({
  name: "quietHeadingIndicator",

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: headingIndicatorKey,
        props: {
          decorations(state) {
            const { $from } = state.selection;
            for (let depth = $from.depth; depth > 0; depth -= 1) {
              const node = $from.node(depth);
              if (node.type.name === "heading") {
                const pos = $from.before(depth);
                const level = Number(node.attrs.level ?? 1);
                return DecorationSet.create(state.doc, [
                  Decoration.node(pos, pos + node.nodeSize, {
                    class: "quiet-heading-active",
                    "data-heading-level": `H${level}`,
                  }),
                ]);
              }
            }
            return DecorationSet.empty;
          },
        },
      }),
    ];
  },
});
