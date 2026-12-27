import { closeHistory } from "@tiptap/pm/history";
import { TextSelection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { noteLinkId } from "./links";

/** Shared by paste and the iOS picker. Keep a selected phrase and its formatting intact. */
export function insertNoteLink(view: EditorView, { href, label }: { href: string; label: string }): boolean {
  if (!view.editable || view.composing || !label || !noteLinkId(href)) return false;
  const { state } = view;
  const { selection, schema } = state;
  const { $from, from, to, empty } = selection;
  const { code, link } = schema.marks;
  if (!(selection instanceof TextSelection) || !link || !$from.parent.type.allowsMarkType(link)) return false;
  const marks = state.storedMarks ?? $from.marks();
  if (code && (code.isInSet(marks) || state.doc.rangeHasMark(from, to, code))) return false;
  let blocked = false;
  state.doc.nodesBetween(from, to, (node) => {
    if (node.type.spec.code) blocked = true;
  });
  if (blocked) return false;

  const tr = closeHistory(state.tr);
  const mark = link.create({ href });
  if (empty) {
    tr.replaceSelectionWith(schema.text(label, mark.addToSet(marks)), false);
  } else {
    tr.addMark(from, to, mark);
    tr.setSelection(TextSelection.create(tr.doc, to));
  }
  tr.removeStoredMark(link);
  view.dispatch(tr.scrollIntoView());
  view.dispatch(closeHistory(view.state.tr));
  return true;
}
