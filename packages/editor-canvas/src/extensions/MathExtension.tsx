import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Node } from "@tiptap/core";
import {
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from "@tiptap/react";
import katex from "katex";
import { Check, Code, Copy, Eye } from "../icons";

function renderKatexHtml(latex: string, displayMode: boolean): { html: string; error: string | null } {
  const trimmed = latex.trim();
  if (!trimmed) {
    return { html: "", error: null };
  }
  try {
    const html = katex.renderToString(trimmed, {
      displayMode,
      throwOnError: true,
      strict: false,
      output: "html",
    });
    return { html, error: null };
  } catch (err) {
    const fallback = katex.renderToString(trimmed, {
      displayMode,
      throwOnError: false,
      strict: false,
      output: "html",
    });
    const msg = err instanceof Error ? err.message.replace(/^KaTeX parse error:\s*/i, "") : String(err);
    return { html: fallback, error: msg };
  }
}

/**
 * Display LaTeX math block (`$$\n...\n$$`).
 * Serializes back to standard Markdown `$$` blocks with zero HTML pollution.
 */
export const MathBlockExtension = Node.create({
  name: "mathBlock",
  group: "block",
  atom: true,
  selectable: true,
  draggable: false,

  addAttributes() {
    return {
      latex: {
        default: "",
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-quiet-math="block"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", { ...HTMLAttributes, "data-quiet-math": "block" }];
  },

  addNodeView() {
    return ReactNodeViewRenderer(MathBlockRenderer, {
      stopEvent: () => true,
    });
  },
});

function MathBlockRenderer({
  node,
  editor,
  selected,
  updateAttributes,
}: NodeViewProps) {
  const latex = String(node.attrs.latex ?? "");
  const editable = editor.isEditable;

  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(latex);
  const [copied, setCopied] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!editing) setDraft(latex);
  }, [latex, editing]);

  useEffect(() => {
    if (editing) textareaRef.current?.focus();
  }, [editing]);

  const activeLatex = editing ? draft : latex;
  const rendered = useMemo(() => renderKatexHtml(activeLatex, true), [activeLatex]);

  const commit = useCallback(() => {
    if (draft !== latex) {
      updateAttributes({ latex: draft });
    }
    setEditing(false);
  }, [draft, latex, updateAttributes]);

  const handleCopy = useCallback(() => {
    void navigator.clipboard?.writeText(activeLatex).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    });
  }, [activeLatex]);

  const rows = Math.min(10, Math.max(2, draft.split("\n").length));

  return (
    <NodeViewWrapper
      className={`quiet-math-block ${selected ? "quiet-math-block--selected" : ""} ${
        editing ? "quiet-math-block--editing" : ""
      }`}
      contentEditable={false}
      data-quiet-math="block"
    >
      <div className="quiet-math-toolbar" aria-label="Math block actions">
        {editable && (
          <button
            type="button"
            className={`quiet-mermaid-tool-btn ${editing ? "quiet-mermaid-tool-btn--active" : ""}`}
            onClick={() => {
              if (editing) {
                commit();
              } else {
                setDraft(latex);
                setEditing(true);
              }
            }}
            title={editing ? "Preview (⌘↵)" : "Edit LaTeX"}
            aria-label={editing ? "Preview" : "Edit LaTeX"}
          >
            {editing ? <Eye size={13} strokeWidth={1.6} /> : <Code size={13} strokeWidth={1.6} />}
            <span>{editing ? "Done" : "LaTeX"}</span>
          </button>
        )}
        <button
          type="button"
          className="quiet-mermaid-tool-btn"
          onClick={handleCopy}
          title={copied ? "Copied" : "Copy LaTeX"}
          aria-label="Copy LaTeX"
        >
          {copied ? <Check size={13} strokeWidth={1.6} /> : <Copy size={13} strokeWidth={1.6} />}
        </button>
      </div>

      {editing && editable && (
        <div className="quiet-math-editor">
          <div className="quiet-mermaid-editor-head">
            <span className="quiet-mermaid-lang">latex</span>
            <span className="quiet-mermaid-hint">⌘↵ to finish</span>
          </div>
          <textarea
            ref={textareaRef}
            className="quiet-mermaid-textarea"
            value={draft}
            rows={rows}
            spellCheck={false}
            placeholder="E = mc^2"
            onChange={(e) => {
              const next = e.target.value;
              setDraft(next);
              updateAttributes({ latex: next });
            }}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                e.preventDefault();
                commit();
              } else if (e.key === "Escape") {
                e.preventDefault();
                commit();
              }
            }}
          />
        </div>
      )}

      <div
        className="quiet-math-display"
        onDoubleClick={() => {
          if (editable && !editing) {
            setDraft(latex);
            setEditing(true);
          }
        }}
      >
        {rendered.html ? (
          <div
            className="quiet-math-katex"
            dangerouslySetInnerHTML={{ __html: rendered.html }}
          />
        ) : (
          <span className="quiet-math-placeholder">Empty equation</span>
        )}
        {rendered.error && editing && (
          <div className="quiet-mermaid-error" role="status">
            <span className="quiet-mermaid-error-label">LaTeX</span>
            <span className="quiet-mermaid-error-msg">{rendered.error}</span>
          </div>
        )}
      </div>
    </NodeViewWrapper>
  );
}

/**
 * Inline LaTeX math node (`$...$`).
 * Serializes back to `$...$` in Markdown.
 */
export const MathInlineExtension = Node.create({
  name: "mathInline",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      latex: {
        default: "",
      },
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-quiet-math="inline"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["span", { ...HTMLAttributes, "data-quiet-math": "inline" }];
  },

  addNodeView() {
    return ReactNodeViewRenderer(MathInlineRenderer, {
      as: "span",
      stopEvent: () => true,
    });
  },
});

function MathInlineRenderer({
  node,
  editor,
  selected,
  updateAttributes,
}: NodeViewProps) {
  const latex = String(node.attrs.latex ?? "");
  const editable = editor.isEditable;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(latex);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!editing) setDraft(latex);
  }, [latex, editing]);

  useEffect(() => {
    if (editing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [editing]);

  const rendered = useMemo(() => renderKatexHtml(latex, false), [latex]);

  const commit = useCallback(() => {
    if (draft !== latex) {
      updateAttributes({ latex: draft });
    }
    setEditing(false);
  }, [draft, latex, updateAttributes]);

  if (editing && editable) {
    return (
      <NodeViewWrapper as="span" className="quiet-math-inline quiet-math-inline--editing" contentEditable={false}>
        <input
          ref={inputRef}
          type="text"
          className="quiet-math-inline-input"
          value={draft}
          spellCheck={false}
          size={Math.max(4, draft.length + 1)}
          onChange={(e) => {
            setDraft(e.target.value);
            updateAttributes({ latex: e.target.value });
          }}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === "Escape") {
              e.preventDefault();
              commit();
            }
          }}
        />
      </NodeViewWrapper>
    );
  }

  return (
    <NodeViewWrapper
      as="span"
      className={`quiet-math-inline ${selected ? "quiet-math-inline--selected" : ""}`}
      contentEditable={false}
      data-quiet-math="inline"
      title={editable ? "Click to edit equation" : undefined}
      onClick={() => {
        if (editable) {
          setDraft(latex);
          setEditing(true);
        }
      }}
      dangerouslySetInnerHTML={{ __html: rendered.html || `$${latex}$` }}
    />
  );
}
