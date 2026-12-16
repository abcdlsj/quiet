import { useCallback, useEffect, useRef, useState } from "react";
import { Node } from "@tiptap/core";
import {
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from "@tiptap/react";
import { Check, Code, Copy, Eye, Maximize2, X } from "../icons";

/**
 * Quiet editorial Mermaid theme palettes — warm paper + charcoal ink in light mode,
 * calm slate charcoal + parchment ink in dark mode. Avoids Mermaid's default
 * high-saturation purple/blue theme so diagrams feel native to Quiet's canvas.
 */
function getQuietMermaidConfig(dark: boolean) {
  return {
    startOnLoad: false,
    securityLevel: "strict" as const,
    htmlLabels: false,
    theme: "base" as const,
    fontFamily:
      '-apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Hiragino Sans GB", sans-serif',
    flowchart: {
      curve: "basis" as const,
      padding: 18,
      htmlLabels: false,
      useMaxWidth: true,
    },
    sequence: {
      diagramMarginX: 24,
      diagramMarginY: 16,
      actorMargin: 44,
      boxMargin: 8,
      messageMargin: 32,
      useMaxWidth: true,
    },
    themeVariables: dark
      ? {
          darkMode: true,
          background: "transparent",
          fontSize: "13px",
          primaryColor: "#262626",
          primaryTextColor: "#d4d4d4",
          primaryBorderColor: "#454542",
          secondaryColor: "#202020",
          secondaryTextColor: "#d4d4d4",
          secondaryBorderColor: "#3a3a38",
          tertiaryColor: "#2c2c2a",
          tertiaryTextColor: "#d4d4d4",
          tertiaryBorderColor: "#454542",
          lineColor: "#858480",
          textColor: "#d4d4d4",
          mainBkg: "#262626",
          nodeBorder: "#454542",
          clusterBkg: "#1c1c1b",
          clusterBorder: "#363634",
          titleColor: "#d4d4d4",
          edgeLabelBackground: "#202020",
          actorBkg: "#262626",
          actorBorder: "#4a4a47",
          actorTextColor: "#d4d4d4",
          actorLineColor: "#5c5b57",
          signalColor: "#9b9a97",
          signalTextColor: "#d4d4d4",
          labelBoxBkgColor: "#262626",
          labelBoxBorderColor: "#454542",
          labelTextColor: "#d4d4d4",
          noteBkgColor: "#33291f",
          noteBorderColor: "#5c4630",
          noteTextColor: "#e8d6c0",
          activationBorderColor: "#6e6d69",
          activationBkgColor: "#2f2f2c",
        }
      : {
          darkMode: false,
          background: "transparent",
          fontSize: "13px",
          primaryColor: "#ffffff",
          primaryTextColor: "#37352f",
          primaryBorderColor: "#d3d1cb",
          secondaryColor: "#f7f7f5",
          secondaryTextColor: "#37352f",
          secondaryBorderColor: "#d3d1cb",
          tertiaryColor: "#efefed",
          tertiaryTextColor: "#37352f",
          tertiaryBorderColor: "#d3d1cb",
          lineColor: "#8c8a85",
          textColor: "#37352f",
          mainBkg: "#ffffff",
          nodeBorder: "#d3d1cb",
          clusterBkg: "#f7f7f5",
          clusterBorder: "#dddbd5",
          titleColor: "#37352f",
          edgeLabelBackground: "#fbfbfa",
          actorBkg: "#ffffff",
          actorBorder: "#ccc9c2",
          actorTextColor: "#37352f",
          actorLineColor: "#c2c0b9",
          signalColor: "#787774",
          signalTextColor: "#37352f",
          labelBoxBkgColor: "#ffffff",
          labelBoxBorderColor: "#d3d1cb",
          labelTextColor: "#37352f",
          noteBkgColor: "#faebdd",
          noteBorderColor: "#e6c9a8",
          noteTextColor: "#37352f",
          activationBorderColor: "#b8b6af",
          activationBkgColor: "#f1f1ef",
        },
  };
}

let mermaidSeq = 0;
let lastInitDark: boolean | null = null;
let renderQueue: Promise<unknown> = Promise.resolve();
const svgCache = new Map<string, string>();
const MAX_SVG_CACHE = 64;

function cacheSvg(key: string, svg: string) {
  if (svgCache.size >= MAX_SVG_CACHE) {
    const firstKey = svgCache.keys().next().value;
    if (firstKey !== undefined) svgCache.delete(firstKey);
  }
  svgCache.set(key, svg);
}

/**
 * Serialized, lazy-loaded Mermaid SVG renderer.
 * Mermaid maintains module-global theme state, so renders are queued sequentially
 * to avoid theme race conditions when multiple diagrams mount simultaneously.
 */
export function renderMermaidSvg(code: string, dark: boolean): Promise<string> {
  const trimmed = code.trim();
  if (!trimmed) return Promise.resolve("");

  const cacheKey = `${dark ? "d" : "l"}:${trimmed}`;
  const cached = svgCache.get(cacheKey);
  if (cached) return Promise.resolve(cached);

  const task = renderQueue.then(async () => {
    const again = svgCache.get(cacheKey);
    if (again) return again;

    const mod = await import("mermaid");
    const mermaid = mod.default;

    if (lastInitDark !== dark) {
      mermaid.initialize(getQuietMermaidConfig(dark));
      lastInitDark = dark;
    }

    const id = `quiet-mermaid-${++mermaidSeq}`;
    try {
      const { svg } = await mermaid.render(id, trimmed);
      cacheSvg(cacheKey, svg);
      return svg;
    } catch (err) {
      // Mermaid leaves a detached error container in document.body on parse failure.
      if (typeof document !== "undefined") {
        document.getElementById(`d${id}`)?.remove();
        document.getElementById(id)?.remove();
      }
      throw err;
    }
  });

  renderQueue = task.catch(() => undefined);
  return task;
}

function readIsDarkTheme(): boolean {
  if (typeof document === "undefined") return false;
  return document.documentElement.getAttribute("data-theme") === "dark";
}

function useDocumentDarkTheme(): boolean {
  const [dark, setDark] = useState<boolean>(readIsDarkTheme);

  useEffect(() => {
    if (typeof document === "undefined" || typeof MutationObserver === "undefined") {
      return;
    }
    const sync = () => setDark(readIsDarkTheme());
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    return () => observer.disconnect();
  }, []);

  return dark;
}

/**
 * Native Mermaid diagram block (` ```mermaid `).
 * Serializes back to verbatim fenced ` ```mermaid ` Markdown with zero HTML pollution.
 */
export const MermaidBlockExtension = Node.create({
  name: "mermaidBlock",
  group: "block",
  atom: true,
  selectable: true,
  draggable: false,

  addAttributes() {
    return {
      code: {
        default: "",
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-quiet-mermaid="true"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", { ...HTMLAttributes, "data-quiet-mermaid": "true" }];
  },

  addNodeView() {
    return ReactNodeViewRenderer(MermaidBlockRenderer, {
      stopEvent: () => true,
    });
  },
});

function MermaidBlockRenderer({
  node,
  editor,
  selected,
  updateAttributes,
}: NodeViewProps) {
  const code = String(node.attrs.code ?? "");
  const editable = editor.isEditable;
  const dark = useDocumentDarkTheme();

  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(code);
  const [svg, setSvg] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [zoomOpen, setZoomOpen] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!editing) {
      setDraft(code);
    }
  }, [code, editing]);

  const activeSource = editing ? draft : code;

  useEffect(() => {
    let cancelled = false;
    const trimmed = activeSource.trim();
    if (!trimmed) {
      setSvg("");
      setError(null);
      return;
    }

    const timer = window.setTimeout(() => {
      void renderMermaidSvg(trimmed, dark)
        .then((rendered) => {
          if (cancelled) return;
          setSvg(rendered);
          setError(null);
        })
        .catch((err) => {
          if (cancelled) return;
          const msg = err instanceof Error ? err.message : String(err);
          setError(msg.split("\n")[0] || "Invalid Mermaid syntax");
        });
    }, editing ? 220 : 0);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [activeSource, dark, editing]);

  useEffect(() => {
    if (editing) {
      textareaRef.current?.focus();
    }
  }, [editing]);

  useEffect(() => {
    if (!zoomOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setZoomOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [zoomOpen]);

  const commitDraft = useCallback(
    (closeAfter = true) => {
      if (draft !== code) {
        updateAttributes({ code: draft });
      }
      if (closeAfter) {
        setEditing(false);
      }
    },
    [code, draft, updateAttributes]
  );

  const handleCopy = useCallback(() => {
    void navigator.clipboard?.writeText(activeSource).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    });
  }, [activeSource]);

  const rowCount = Math.min(18, Math.max(4, draft.split("\n").length + 1));

  return (
    <NodeViewWrapper
      className={`quiet-mermaid-card ${selected ? "quiet-mermaid-card--selected" : ""} ${
        editing ? "quiet-mermaid-card--editing" : ""
      }`}
      contentEditable={false}
      data-quiet-mermaid="true"
    >
      {/* Floating minimal controls — invisible at rest, revealed gently on hover/selection */}
      <div className="quiet-mermaid-toolbar" aria-label="Mermaid diagram actions">
        {editable && (
          <button
            type="button"
            className={`quiet-mermaid-tool-btn ${editing ? "quiet-mermaid-tool-btn--active" : ""}`}
            onClick={() => {
              if (editing) {
                commitDraft(true);
              } else {
                setDraft(code);
                setEditing(true);
              }
            }}
            title={editing ? "Preview (⌘↵)" : "Edit Mermaid source"}
            aria-label={editing ? "Preview" : "Edit Mermaid source"}
          >
            {editing ? <Eye size={13} strokeWidth={1.6} /> : <Code size={13} strokeWidth={1.6} />}
            <span>{editing ? "Preview" : "Code"}</span>
          </button>
        )}
        <button
          type="button"
          className="quiet-mermaid-tool-btn"
          onClick={handleCopy}
          title={copied ? "Copied" : "Copy Mermaid source"}
          aria-label="Copy Mermaid source"
        >
          {copied ? <Check size={13} strokeWidth={1.6} /> : <Copy size={13} strokeWidth={1.6} />}
        </button>
        {svg && (
          <button
            type="button"
            className="quiet-mermaid-tool-btn"
            onClick={() => setZoomOpen(true)}
            title="Expand diagram"
            aria-label="Expand diagram"
          >
            <Maximize2 size={13} strokeWidth={1.6} />
          </button>
        )}
      </div>

      {editing && editable && (
        <div className="quiet-mermaid-editor">
          <div className="quiet-mermaid-editor-head">
            <span className="quiet-mermaid-lang">mermaid</span>
            <span className="quiet-mermaid-hint">⌘↵ to preview</span>
          </div>
          <textarea
            ref={textareaRef}
            className="quiet-mermaid-textarea"
            value={draft}
            rows={rowCount}
            spellCheck={false}
            placeholder={"flowchart LR\n  A[Start] --> B[End]"}
            onChange={(e) => {
              const next = e.target.value;
              setDraft(next);
              updateAttributes({ code: next });
            }}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                e.preventDefault();
                commitDraft(true);
              } else if (e.key === "Escape") {
                e.preventDefault();
                commitDraft(true);
              } else if (e.key === "Tab") {
                e.preventDefault();
                const el = e.currentTarget;
                const start = el.selectionStart;
                const end = el.selectionEnd;
                const next = `${draft.slice(0, start)}  ${draft.slice(end)}`;
                setDraft(next);
                updateAttributes({ code: next });
                requestAnimationFrame(() => {
                  el.selectionStart = el.selectionEnd = start + 2;
                });
              }
            }}
          />
        </div>
      )}

      <div
        className="quiet-mermaid-canvas"
        onDoubleClick={() => {
          if (editable && !editing) {
            setDraft(code);
            setEditing(true);
          }
        }}
      >
        {svg ? (
          <div
            className="quiet-mermaid-svg"
            dangerouslySetInnerHTML={{ __html: svg }}
          />
        ) : !error ? (
          <pre className="quiet-mermaid-fallback">
            <code>{activeSource || "Empty Mermaid diagram"}</code>
          </pre>
        ) : null}

        {error && (
          <div className="quiet-mermaid-error" role="status">
            <span className="quiet-mermaid-error-label">Mermaid</span>
            <span className="quiet-mermaid-error-msg">{error}</span>
          </div>
        )}
      </div>

      {zoomOpen && svg && (
        <div
          className="quiet-mermaid-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label="Mermaid diagram preview"
          onClick={() => setZoomOpen(false)}
        >
          <button
            type="button"
            className="quiet-mermaid-lightbox-close"
            onClick={() => setZoomOpen(false)}
            aria-label="Close"
            title="Close (Esc)"
          >
            <X size={16} strokeWidth={1.6} />
          </button>
          <div
            className="quiet-mermaid-lightbox-surface"
            onClick={(e) => e.stopPropagation()}
            dangerouslySetInnerHTML={{ __html: svg }}
          />
        </div>
      )}
    </NodeViewWrapper>
  );
}
