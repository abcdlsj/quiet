import { useEffect, useState } from "react";
import type { Editor } from "@tiptap/core";
import { Bold, Code, Highlighter, Italic, Link2, Strikethrough, X } from "lucide-react";
import { normalizeHighlightColor, type HighlightColor } from "../markdown";
import { getEditorMessages, type EditorLocale } from "../i18n";

interface SelectionBubbleMenuProps {
  editor: Editor | null;
  locale?: EditorLocale;
}

interface MenuCoords {
  top: number;
  left: number;
}

interface HighlightSwatch {
  id: HighlightColor | null;
  key: "default" | "amber" | "green" | "blue" | "purple" | "rose";
  tokenVar: string;
}

const HIGHLIGHT_SWATCHES: readonly HighlightSwatch[] = [
  { id: null, key: "default", tokenVar: "var(--highlight-bg)" },
  { id: "amber", key: "amber", tokenVar: "var(--highlight-amber-bg)" },
  { id: "green", key: "green", tokenVar: "var(--highlight-green-bg)" },
  { id: "blue", key: "blue", tokenVar: "var(--highlight-blue-bg)" },
  { id: "purple", key: "purple", tokenVar: "var(--highlight-purple-bg)" },
  { id: "rose", key: "rose", tokenVar: "var(--highlight-rose-bg)" },
];

/**
 * Minimal selection-only floating format menu (`DESIGN.md` §6.4):
 * Invisible at rest; appears centered above non-empty text selections.
 */
export function SelectionBubbleMenu({ editor, locale = "en" }: SelectionBubbleMenuProps) {
  const m = getEditorMessages(locale).bubble;
  const [coords, setCoords] = useState<MenuCoords | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);

  useEffect(() => {
    if (!editor || !editor.isEditable) {
      setCoords(null);
      setPaletteOpen(false);
      return;
    }

    const update = () => {
      if (!editor.isFocused) {
        setCoords(null);
        setPaletteOpen(false);
        return;
      }
      const { selection } = editor.state;
      if (selection.empty || selection.from === selection.to) {
        setCoords(null);
        setPaletteOpen(false);
        return;
      }
      // Hide inside code blocks or atomic node selections
      if (editor.isActive("codeBlock") || editor.isActive("viewBlock")) {
        setCoords(null);
        setPaletteOpen(false);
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

    const onBlur = () => {
      setCoords(null);
      setPaletteOpen(false);
    };

    editor.on("selectionUpdate", update);
    editor.on("blur", onBlur);
    return () => {
      editor.off("selectionUpdate", update);
      editor.off("blur", onBlur);
    };
  }, [editor]);

  if (!editor || !coords) return null;

  const isHighlighted = editor.isActive("highlight");
  const activeColor = isHighlighted
    ? normalizeHighlightColor(editor.getAttributes("highlight")?.color)
    : undefined;

  const toggleLink = () => {
    if (editor.isActive("link")) {
      editor.chain().focus().unsetLink().run();
      return;
    }
    const url = window.prompt(m.linkPrompt);
    if (url && url.trim()) {
      editor.chain().focus().setLink({ href: url.trim() }).run();
    }
  };

  const applyHighlightColor = (color: HighlightColor | null) => {
    if (isHighlighted && activeColor === color) {
      editor.chain().focus().unsetHighlight().run();
    } else if (color) {
      editor.chain().focus().setHighlight({ color }).run();
    } else {
      editor.chain().focus().setHighlight().run();
    }
    setPaletteOpen(false);
  };

  return (
    <div
      className="quiet-bubble-menu"
      style={{ top: `${coords.top}px`, left: `${coords.left}px` }}
      onMouseDown={(e) => e.preventDefault()}
      role="toolbar"
      aria-label={m.toolbarAria}
    >
      <button
        type="button"
        className={`quiet-bubble-btn ${editor.isActive("bold") ? "is-active" : ""}`}
        onClick={() => editor.chain().focus().toggleBold().run()}
        title={m.bold}
      >
        <Bold size={16} strokeWidth={1.75} />
      </button>
      <button
        type="button"
        className={`quiet-bubble-btn ${editor.isActive("italic") ? "is-active" : ""}`}
        onClick={() => editor.chain().focus().toggleItalic().run()}
        title={m.italic}
      >
        <Italic size={16} strokeWidth={1.75} />
      </button>
      <button
        type="button"
        className={`quiet-bubble-btn ${editor.isActive("strike") ? "is-active" : ""}`}
        onClick={() => editor.chain().focus().toggleStrike().run()}
        title={m.strike}
      >
        <Strikethrough size={16} strokeWidth={1.75} />
      </button>
      <button
        type="button"
        className={`quiet-bubble-btn ${editor.isActive("code") ? "is-active" : ""}`}
        onClick={() => editor.chain().focus().toggleCode().run()}
        title={m.code}
      >
        <Code size={16} strokeWidth={1.75} />
      </button>
      <button
        type="button"
        className={`quiet-bubble-btn ${editor.isActive("link") ? "is-active" : ""}`}
        onClick={toggleLink}
        title={m.link}
      >
        <Link2 size={16} strokeWidth={1.75} />
      </button>
      <div className="quiet-bubble-highlight-wrap">
        <button
          type="button"
          className={`quiet-bubble-btn ${isHighlighted || paletteOpen ? "is-active" : ""}`}
          onClick={() => setPaletteOpen((o) => !o)}
          title={m.highlightColor}
          aria-expanded={paletteOpen}
          aria-label={m.highlightColor}
        >
          <Highlighter size={16} strokeWidth={1.75} />
        </button>

        {paletteOpen && (
          <div
            className="quiet-bubble-palette"
            role="menu"
            aria-label={m.highlightColorsAria}
          >
            {HIGHLIGHT_SWATCHES.map((swatch) => {
              const selected = isHighlighted && activeColor === swatch.id;
              const swatchLabel = m.swatches[swatch.key];
              return (
                <button
                  key={swatch.id ?? "default"}
                  type="button"
                  role="menuitemradio"
                  aria-checked={selected}
                  aria-label={swatchLabel}
                  title={swatchLabel}
                  className={`quiet-bubble-swatch ${selected ? "is-selected" : ""}`}
                  style={{ background: swatch.tokenVar }}
                  onClick={() => applyHighlightColor(swatch.id)}
                />
              );
            })}
            {isHighlighted && (
              <button
                type="button"
                role="menuitem"
                aria-label={m.removeHighlight}
                title={m.removeHighlight}
                className="quiet-bubble-swatch quiet-bubble-swatch--clear"
                onClick={() => {
                  editor.chain().focus().unsetHighlight().run();
                  setPaletteOpen(false);
                }}
              >
                <X size={12} strokeWidth={2} />
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
