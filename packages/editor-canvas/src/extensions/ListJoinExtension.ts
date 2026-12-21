import { Extension } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type Transaction } from "@tiptap/pm/state";

const listJoinKey = new PluginKey("quietListJoin");
const LIST_TYPES = new Set(["orderedList", "bulletList", "taskList"]);

/**
 * Merges sibling lists of the same type once an edit makes them adjacent
 * (e.g. deleting the empty paragraph left behind by removing a middle item),
 * so ordered lists renumber continuously like Notion / Typora and CommonMark.
 * Only joins around ranges the edit touched, so untouched parts of a file
 * keep their Markdown byte for byte.
 */
export const ListJoinExtension = Extension.create({
  name: "quietListJoin",

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: listJoinKey,
        appendTransaction(transactions, _oldState, newState) {
          if (!transactions.some((tr) => tr.docChanged)) return null;

          const ranges = changedRanges(transactions, newState.doc.content.size);
          if (ranges.length === 0) return null;

          const joins = new Set<number>();
          for (const [from, to] of ranges) {
            collectJoinPoints(newState.doc, from, to, joins);
          }
          if (joins.size === 0) return null;

          const tr = newState.tr;
          // Join from the end so earlier positions stay valid.
          for (const pos of [...joins].sort((a, b) => b - a)) {
            tr.join(pos);
          }
          return tr;
        },
      }),
    ];
  },
});

function changedRanges(transactions: readonly Transaction[], docSize: number): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  for (const tr of transactions) {
    // Map earlier ranges forward through this transaction, then add its own.
    for (let i = 0; i < ranges.length; i += 1) {
      ranges[i] = [tr.mapping.map(ranges[i][0], -1), tr.mapping.map(ranges[i][1], 1)];
    }
    tr.mapping.maps.forEach((map, index) => {
      const rest = tr.mapping.slice(index + 1);
      map.forEach((_oldStart, _oldEnd, newStart, newEnd) => {
        ranges.push([rest.map(newStart, -1), rest.map(newEnd, 1)]);
      });
    });
  }
  return ranges.map(([a, b]) => [Math.max(0, a), Math.min(docSize, b)]);
}

/** Adds the boundary position between two adjacent same-type lists near `[from, to]`. */
function collectJoinPoints(doc: PMNode, from: number, to: number, joins: Set<number>) {
  const $from = doc.resolve(from);
  const $to = doc.resolve(to);
  // Check every ancestor level around both ends of the change.
  for (const $pos of [$from, $to]) {
    for (let depth = $pos.depth; depth >= 0; depth -= 1) {
      const parent = $pos.node(depth);
      const index = $pos.index(depth);
      const start = $pos.start(depth);
      for (const i of [index - 1, index]) {
        if (i < 0 || i + 1 >= parent.childCount) continue;
        const a = parent.child(i);
        const b = parent.child(i + 1);
        if (a.type === b.type && LIST_TYPES.has(a.type.name)) {
          let pos = start;
          for (let k = 0; k <= i; k += 1) pos += parent.child(k).nodeSize;
          joins.add(pos);
        }
      }
    }
  }
}
