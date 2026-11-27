import { InputRule, Node } from "@tiptap/core";
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from "@tiptap/react";
import {
  Info,
  Lightbulb,
  MessageSquareWarning,
  OctagonAlert,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import { CALLOUT_KINDS, matchCalloutMarker, type CalloutKind } from "../markdown";

export const CALLOUT_META: Record<CalloutKind, { label: string; Icon: LucideIcon }> = {
  note: { label: "Note", Icon: Info },
  tip: { label: "Tip", Icon: Lightbulb },
  important: { label: "Important", Icon: MessageSquareWarning },
  warning: { label: "Warning", Icon: TriangleAlert },
  caution: { label: "Caution", Icon: OctagonAlert },
};

function normalizeKind(value: unknown): CalloutKind {
  const kind = String(value ?? "").toLowerCase();
  return (CALLOUT_KINDS as readonly string[]).includes(kind) ? (kind as CalloutKind) : "note";
}

function CalloutView({ node }: NodeViewProps) {
  const kind = normalizeKind(node.attrs.kind);
  const { label, Icon } = CALLOUT_META[kind];
  return (
    <NodeViewWrapper className="quiet-callout" data-callout={kind}>
      <div className="quiet-callout-title" contentEditable={false}>
        <Icon size={16} strokeWidth={1.75} aria-hidden="true" />
        <span>{label}</span>
      </div>
      <NodeViewContent className="quiet-callout-body" />
    </NodeViewWrapper>
  );
}

/**
 * GitHub-style alert (`> [!NOTE]` ... `> [!CAUTION]`). Stored on disk as plain
 * GitHub blockquote syntax (see `markdown.ts`); in the editor it is a wrapping
 * block node whose children edit like blockquote content.
 */
export const CalloutExtension = Node.create({
  name: "callout",
  group: "block",
  content: "block+",
  defining: true,

  addAttributes() {
    return {
      kind: {
        default: "note",
        parseHTML: (el) => normalizeKind(el.getAttribute("data-callout")),
        renderHTML: (attrs) => ({ "data-callout": normalizeKind(attrs.kind) }),
      },
      /** Marker spelling from the source file (`NOTE`, `note`), for byte-exact round-trips. */
      marker: { default: "", rendered: false },
    };
  },

  parseHTML() {
    return [{ tag: "div[data-callout]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", { ...HTMLAttributes, class: "quiet-callout" }, 0];
  },

  addNodeView() {
    return ReactNodeViewRenderer(CalloutView);
  },

  addInputRules() {
    return [
      // `> ` already became a blockquote; finishing `[!TIP]` on its first line
      // turns the blockquote into a callout, exactly as GitHub would render it.
      new InputRule({
        find: /^\[!([A-Za-z]+)\]$/,
        handler: ({ state, range, match }) => {
          const marker = matchCalloutMarker(match[0]);
          if (!marker) return null;
          const $from = state.doc.resolve(range.from);
          const quoteDepth = $from.depth - 1;
          if (quoteDepth < 0) return null;
          const quote = $from.node(quoteDepth);
          if (quote.type.name !== "blockquote" || $from.index(quoteDepth) !== 0) return null;
          state.tr
            .delete(range.from, range.to)
            .setNodeMarkup($from.before(quoteDepth), this.type, marker);
        },
      }),
    ];
  },

  addKeyboardShortcuts() {
    return {
      // Backspace at the very start of a callout drops the `[!KIND]` marker,
      // leaving a plain blockquote (a second Backspace lifts out as usual).
      Backspace: ({ editor }) => {
        const { selection } = editor.state;
        const { $from, empty } = selection;
        if (!empty || $from.parentOffset !== 0 || $from.depth < 2) return false;
        const depth = $from.depth - 1;
        const parent = $from.node(depth);
        if (parent.type.name !== this.name || $from.index(depth) !== 0) return false;
        const blockquote = editor.schema.nodes.blockquote;
        if (!blockquote) return false;
        return editor.commands.command(({ tr }) => {
          tr.setNodeMarkup($from.before(depth), blockquote);
          return true;
        });
      },
    };
  },
});
