import { useEffect, useState } from "react";
import { Node } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from "@tiptap/react";
import { ChevronRight } from "../icons";

/**
 * Editable summary line of a collapsible `<details>` toggle block.
 */
export const ToggleSummaryExtension = Node.create({
  name: "toggleSummary",
  content: "inline*",
  defining: true,
  isolating: true,

  parseHTML() {
    return [{ tag: "summary" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", { ...HTMLAttributes, class: "quiet-toggle-summary" }, 0];
  },

  addKeyboardShortcuts() {
    return {
      Enter: ({ editor }) => {
        const { $from } = editor.state.selection;
        if ($from.parent.type.name !== this.name) return false;
        const toggleDepth = $from.depth - 1;
        if (toggleDepth < 1 || $from.node(toggleDepth).type.name !== "toggleBlock") {
          return false;
        }
        const togglePos = $from.before(toggleDepth);
        const toggleNode = $from.node(toggleDepth);
        const summarySize = toggleNode.child(0).nodeSize;
        // Move caret into the first block inside `toggleContent` and ensure expanded.
        const contentFirstPos = togglePos + 1 + summarySize + 2;
        return editor.commands.command(({ tr, dispatch }) => {
          if (dispatch) {
            if (!toggleNode.attrs.open) {
              tr.setNodeMarkup(togglePos, undefined, { ...toggleNode.attrs, open: true });
            }
            const clamped = Math.min(contentFirstPos, tr.doc.content.size);
            tr.setSelection(TextSelection.near(tr.doc.resolve(clamped)));
          }
          return true;
        });
      },
      Backspace: ({ editor }) => {
        const { $from, empty } = editor.state.selection;
        if (!empty || $from.parentOffset !== 0 || $from.parent.type.name !== this.name) {
          return false;
        }
        // Only unwrap when the summary is completely empty.
        if ($from.parent.content.size > 0) return false;
        const toggleDepth = $from.depth - 1;
        if (toggleDepth < 1 || $from.node(toggleDepth).type.name !== "toggleBlock") {
          return false;
        }
        const togglePos = $from.before(toggleDepth);
        const toggleNode = $from.node(toggleDepth);
        const contentNode = toggleNode.childCount >= 2 ? toggleNode.child(1) : null;
        return editor.commands.command(({ tr, dispatch }) => {
          if (dispatch) {
            if (contentNode && contentNode.content.size > 0) {
              tr.replaceWith(togglePos, togglePos + toggleNode.nodeSize, contentNode.content);
            } else {
              const p = editor.schema.nodes.paragraph?.create();
              if (p) tr.replaceWith(togglePos, togglePos + toggleNode.nodeSize, p);
            }
          }
          return true;
        });
      },
    };
  },
});

/**
 * Collapsible body container of a `<details>` toggle block.
 */
export const ToggleContentExtension = Node.create({
  name: "toggleContent",
  content: "block+",
  defining: true,

  parseHTML() {
    return [{ tag: "div.quiet-toggle-content" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", { ...HTMLAttributes, class: "quiet-toggle-content" }, 0];
  },
});

function ToggleBlockView({ node }: NodeViewProps) {
  const [open, setOpen] = useState<boolean>(() => Boolean(node.attrs.open));

  useEffect(() => {
    if (node.attrs.open) {
      setOpen(true);
    }
  }, [node.attrs.open]);

  return (
    <NodeViewWrapper className="quiet-toggle" data-open={open ? "true" : "false"}>
      <button
        type="button"
        className="quiet-toggle-btn"
        contentEditable={false}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-label={open ? "Collapse toggle" : "Expand toggle"}
      >
        <ChevronRight size={15} strokeWidth={1.75} className="quiet-toggle-chevron" />
      </button>
      <NodeViewContent className="quiet-toggle-inner" />
    </NodeViewWrapper>
  );
}

/**
 * Notion-style collapsible toggle block serialized to/from standard Markdown
 * `<details><summary>...</summary>\n\n...\n\n</details>`.
 */
export const ToggleBlockExtension = Node.create({
  name: "toggleBlock",
  group: "block",
  content: "toggleSummary toggleContent",
  defining: true,

  addAttributes() {
    return {
      open: {
        default: true,
        parseHTML: (el) => el.hasAttribute("open"),
        renderHTML: (attrs) => (attrs.open ? { open: "true" } : {}),
      },
    };
  },

  parseHTML() {
    return [{ tag: "details" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["details", { ...HTMLAttributes, class: "quiet-toggle" }, 0];
  },

  addNodeView() {
    return ReactNodeViewRenderer(ToggleBlockView, {
      stopEvent: ({ event }) =>
        event.target instanceof Element && Boolean(event.target.closest(".quiet-toggle-btn")),
    });
  },
});
