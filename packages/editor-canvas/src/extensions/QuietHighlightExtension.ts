import Highlight from "@tiptap/extension-highlight";
import { normalizeHighlightColor } from "../markdown";

/**
 * Semantic multi-color highlight mark.
 * - Default yellow highlight (`color: null`) renders plain `<mark>` and serializes as `==text==`.
 * - Named warm palette tints (`amber`, `green`, `blue`, `purple`, `rose`) render
 *   `<mark data-color="...">` so light & dark themes adapt purely via CSS tokens,
 *   and serialize as `<mark data-color="...">text</mark>`.
 */
export const QuietHighlightExtension = Highlight.extend({
  addAttributes() {
    return {
      color: {
        default: null,
        parseHTML: (el) => normalizeHighlightColor(el.getAttribute("data-color")),
        renderHTML: (attrs) => {
          const color = normalizeHighlightColor(attrs.color);
          return color ? { "data-color": color } : {};
        },
      },
    };
  },
}).configure({ multicolor: true });
