import { InputRule, PasteRule } from "@tiptap/core";
import Link from "@tiptap/extension-link";
import type { MarkType } from "@tiptap/pm/model";
import type { EditorState } from "@tiptap/pm/state";
import { parseWikiLinkContent } from "../markdown";

const WIKI_LINK_INPUT_RE = /\[\[([^[\]\n]+)\]\]$/;
const WIKI_LINK_PASTE_RE = /\[\[([^[\]\n]+)\]\]/g;

function applyWikiLinkReplacement(
  state: EditorState,
  range: { from: number; to: number },
  rawInner: string,
  markType: MarkType,
  clearStoredMark: boolean
): void | null {
  const $from = state.doc.resolve(range.from);
  if ($from.parent.type.spec.code) return null;

  const codeMark = state.schema.marks.code;
  if (codeMark && state.doc.rangeHasMark(range.from, range.to, codeMark)) {
    return null;
  }

  // Respect CommonMark backslash escape `\[[Title]]`.
  if (range.from > $from.start() && state.doc.textBetween(range.from - 1, range.from) === "\\") {
    return null;
  }

  const parsed = parseWikiLinkContent(rawInner);
  if (!parsed) return null;

  const existingMarks = $from
    .marks()
    .filter((m) => m.type !== markType && m.type.name !== "code");
  const linkMark = markType.create({
    href: parsed.href,
    wikiTarget: parsed.target,
  });
  const textNode = state.schema.text(parsed.label, [...existingMarks, linkMark]);
  state.tr.replaceWith(range.from, range.to, textNode);
  if (clearStoredMark) {
    state.tr.removeStoredMark(markType);
  }
}

/**
 * Quiet link mark extending `@tiptap/extension-link` with Obsidian-style
 * `[[Page]]` / `[[Page|Alias]]` wiki-link support:
 * - Preserves `wikiTarget` (`data-wiki-target`) so wiki-links round-trip as `[[...]]`
 *   while standard `[label](href)` links continue to serialize unchanged.
 * - Converts typed `[[Page]]` on closing `]]` via InputRule and pasted `[[Page]]`
 *   via PasteRule into clickable internal link marks (skipped inside code).
 */
export const QuietLinkExtension = Link.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      wikiTarget: {
        default: null,
        parseHTML: (el) => el.getAttribute("data-wiki-target") || null,
        renderHTML: (attrs) => {
          const target = typeof attrs.wikiTarget === "string" ? attrs.wikiTarget.trim() : "";
          return target ? { "data-wiki-target": target } : {};
        },
      },
    };
  },

  addInputRules() {
    return [
      ...(this.parent?.() ?? []),
      new InputRule({
        find: WIKI_LINK_INPUT_RE,
        handler: ({ state, range, match }) =>
          applyWikiLinkReplacement(state, range, match[1] ?? "", this.type, true),
      }),
    ];
  },

  addPasteRules() {
    return [
      ...(this.parent?.() ?? []),
      new PasteRule({
        find: WIKI_LINK_PASTE_RE,
        handler: ({ state, range, match }) =>
          applyWikiLinkReplacement(state, range, match[1] ?? "", this.type, false),
      }),
    ];
  },
});
