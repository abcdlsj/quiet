import { useEffect, useState } from "react";
import type { Editor } from "@tiptap/core";
import { Bold, Code, Highlighter, Italic, Link2, Strikethrough } from "lucide-react";

interface SelectionBubbleMenuProps {
  editor: Editor | null;
}

interface MenuCoords {
  top: number;
  left: number;
}

/**
 * Minimal selection-only floating format menu (`DESIGN.md` §6.4):
 * Invisible at rest; appears centered above non-empty text selections.
 */
export function SelectionBubbleMenu({ editor }: SelectionBubbleMenuProps) {
  const [coords, setCoords] = useState<MenuCoords | null>(null);

  useEffect(() => {
    if (!editor || !editor.isEditable) {
      setCoords(null);
      return;
    }

    const update = () => {
      if (!editor.isFocused) {
        setCoords(null);
        return;
      }
      const { selection } = editor.state;
      if (selection.empty || selection.from === selection.to) {
        setCoords(null);
        return;
      }
      // Hide inside code blocks or atomic node selections
      if (editor.isActive("codeBlock") || editor.isActive("viewBlock")) {
        setCoords(null);
        return;
      }

      try {
        const start = editor.view.coordsAtPos(selection.from);
        const end = editor.view.coordsAtPos(selection.to);
        const midX = (start.left + end.left) / 2;
        const top = Math.max(12, Math.min(start.top, end.top) - 44);
        setCoords({ top, left: midX });
      } catch {
        setCoords(null);
      }
    };

    editor.on("selectionUpdate", update);
    editor.on("blur", () => setCoords(null));
    return () => {
      editor.off("selectionUpdate", update);
    };
  }, [editor]);

  if (!editor || !coords) return null;

  const toggleLink = () => {
    if (editor.isActive("link")) {
      editor.chain().focus().unsetLink().run();
      return;
    }
    const url = window.prompt("Enter link URL:");
    if (url && url.trim()) {
      editor.chain().focus().setLink({ href: url.trim() }).run();
    }
  };

  return (
    <div
      className="quiet-bubble-menu"
      style={{ top: `${coords.top}px`, left: `${coords.left}px` }}
      onMouseDown={(e) => e.preventDefault()}
      role="toolbar"
      aria-label="Text formatting"
    >
      <button
        type="button"
        className={`quiet-bubble-btn ${editor.isActive("bold") ? "is-active" : ""}`}
        onClick={() => editor.chain().focus().toggleBold().run()}
        title="Bold (⌘B)"
      >
        <Bold size={16} strokeWidth={1.75} />
      </button>
      <button
        type="button"
        className={`quiet-bubble-btn ${editor.isActive("italic") ? "is-active" : ""}`}
        onClick={() => editor.chain().focus().toggleItalic().run()}
        title="Italic (⌘I)"
      >
        <Italic size={16} strokeWidth={1.75} />
      </button>
      <button
        type="button"
        className={`quiet-bubble-btn ${editor.isActive("strike") ? "is-active" : ""}`}
        onClick={() => editor.chain().focus().toggleStrike().run()}
        title="Strikethrough"
      >
        <Strikethrough size={16} strokeWidth={1.75} />
      </button>
      <button
        type="button"
        className={`quiet-bubble-btn ${editor.isActive("code") ? "is-active" : ""}`}
        onClick={() => editor.chain().focus().toggleCode().run()}
        title="Inline code"
      >
        <Code size={16} strokeWidth={1.75} />
      </button>
      <button
        type="button"
        className={`quiet-bubble-btn ${editor.isActive("link") ? "is-active" : ""}`}
        onClick={toggleLink}
        title="Link"
      >
        <Link2 size={16} strokeWidth={1.75} />
      </button>
      <button
        type="button"
        className={`quiet-bubble-btn ${editor.isActive("highlight") ? "is-active" : ""}`}
        onClick={() => editor.chain().focus().toggleHighlight().run()}
        title="Highlight"
      >
        <Highlighter size={16} strokeWidth={1.75} />
      </button>
    </div>
  );
}
