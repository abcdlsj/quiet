import { Extension } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";

/**
 * Keyboard block reordering (`Mod-Shift-ArrowUp` / `Mod-Shift-ArrowDown`)
 * replacing hovering drag handles (DESIGN.md §6.1).
 */
export const BlockMoveExtension = Extension.create({
  name: "quietBlockMove",

  addKeyboardShortcuts() {
    const moveTopLevelBlock = (direction: -1 | 1): boolean => {
      const { state, view } = this.editor;
      const { $from } = state.selection;
      if ($from.depth < 1) return false;

      const blockIndex = $from.index(0);
      const targetIndex = blockIndex + direction;
      const doc = state.doc;
      if (targetIndex < 0 || targetIndex >= doc.childCount) {
        return true;
      }

      const currentNode = doc.child(blockIndex);
      const siblingNode = doc.child(targetIndex);

      const currentStart = $from.before(1);
      const offsetWithinBlock = $from.pos - currentStart;

      const tr = state.tr;
      if (direction === -1) {
        const prevStart = currentStart - siblingNode.nodeSize;
        tr.delete(currentStart, currentStart + currentNode.nodeSize);
        tr.insert(prevStart, currentNode);
        const nextPos = Math.min(prevStart + offsetWithinBlock, tr.doc.content.size);
        tr.setSelection(TextSelection.near(tr.doc.resolve(nextPos)));
      } else {
        const nextEnd = currentStart + currentNode.nodeSize + siblingNode.nodeSize;
        tr.insert(nextEnd, currentNode);
        tr.delete(currentStart, currentStart + currentNode.nodeSize);
        const newBlockStart = currentStart + siblingNode.nodeSize;
        const nextPos = Math.min(newBlockStart + offsetWithinBlock, tr.doc.content.size);
        tr.setSelection(TextSelection.near(tr.doc.resolve(nextPos)));
      }

      view.dispatch(tr.scrollIntoView());
      return true;
    };

    return {
      "Mod-Shift-ArrowUp": () => moveTopLevelBlock(-1),
      "Mod-Shift-ArrowDown": () => moveTopLevelBlock(1),
    };
  },
});
