import { useEffect, useMemo, useState } from "react";
import { Node } from "@tiptap/core";
import {
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from "@tiptap/react";
import yaml from "js-yaml";
import { Check, Copy, Database, Table2 } from "../icons";
import type {
  ViewBadgeColor,
  ViewBadgeValue,
  ViewBlockSpec,
  ViewColumnDef,
  ViewQueryHandler,
} from "../types";

export interface ViewBlockOptions {
  onQueryView?: ViewQueryHandler;
}

/**
 * Read-only declarative ` ```view ` block node (`DESIGN.md` §3.2 & §6.4).
 * Stored as an atomic node carrying the verbatim YAML payload so human prose
 * editing around the block never alters Agent-maintained structured data.
 */
export const ViewBlockExtension = Node.create<ViewBlockOptions>({
  name: "viewBlock",
  group: "block",
  atom: true,
  selectable: true,
  draggable: false,

  addOptions() {
    return {
      onQueryView: undefined,
    };
  },

  addAttributes() {
    return {
      rawYaml: {
        default: "",
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-quiet-view="true"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", { ...HTMLAttributes, "data-quiet-view": "true" }];
  },

  addNodeView() {
    return ReactNodeViewRenderer(ViewBlockRenderer, {
      stopEvent: () => true,
    });
  },
});

const VALID_BADGE_COLORS = new Set<ViewBadgeColor>([
  "gray",
  "amber",
  "green",
  "blue",
  "purple",
  "rose",
]);

function parseViewSpec(rawYaml: string): { spec: ViewBlockSpec | null; error?: string } {
  try {
    const parsed = yaml.load(rawYaml);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { spec: null, error: "View block must be a YAML or JSON object." };
    }
    const obj = parsed as Record<string, unknown>;
    const id = typeof obj.id === "string" && obj.id.trim() ? obj.id.trim() : "view";
    return {
      spec: {
        id,
        title: typeof obj.title === "string" ? obj.title : undefined,
        mode: obj.mode === "query" ? "query" : "inline",
        layout: obj.layout === "gallery" ? "gallery" : "table",
        updated_by: typeof obj.updated_by === "string" ? obj.updated_by : undefined,
        updated_at: typeof obj.updated_at === "string" ? obj.updated_at : undefined,
        columns: Array.isArray(obj.columns)
          ? (obj.columns as ViewColumnDef[])
          : undefined,
        rows: Array.isArray(obj.rows)
          ? (obj.rows as Record<string, unknown>[])
          : undefined,
        query:
          obj.query && typeof obj.query === "object"
            ? (obj.query as ViewBlockSpec["query"])
            : undefined,
      },
    };
  } catch (err) {
    return {
      spec: null,
      error: err instanceof Error ? err.message : "Invalid YAML syntax",
    };
  }
}

function inferColumns(
  spec: ViewBlockSpec,
  rows: Record<string, unknown>[]
): ViewColumnDef[] {
  if (spec.columns && spec.columns.length > 0) {
    return spec.columns;
  }
  const first = rows[0];
  if (!first) return [];
  return Object.keys(first).map((key) => ({
    key,
    label: key,
    type: typeof first[key] === "number" ? "number" : "text",
  }));
}

function formatCellPlain(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "object" && !Array.isArray(value)) {
    const badge = value as Partial<ViewBadgeValue>;
    if (typeof badge.text === "string") return badge.text;
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return value.map(formatCellPlain).join(", ");
  }
  return String(value);
}

function toMarkdownTable(
  columns: ViewColumnDef[],
  rows: Record<string, unknown>[]
): string {
  if (columns.length === 0) return "";
  const header = `| ${columns.map((c) => c.label).join(" | ")} |`;
  const sep = `| ${columns.map(() => "---").join(" | ")} |`;
  const body = rows.map(
    (row) =>
      `| ${columns
        .map((c) => formatCellPlain(row[c.key]).replace(/\|/g, "\\|"))
        .join(" | ")} |`
  );
  return [header, sep, ...body].join("\n");
}

function ViewBlockRenderer({ node, extension }: NodeViewProps) {
  const rawYaml = String(node.attrs.rawYaml ?? "");
  const onQueryView = (extension.options as ViewBlockOptions).onQueryView;

  const { spec, error } = useMemo(() => parseViewSpec(rawYaml), [rawYaml]);
  const [queryRows, setQueryRows] = useState<Record<string, unknown>[]>([]);
  const [queryError, setQueryError] = useState<string | null>(null);
  const [copied, setCopied] = useState<"md" | "json" | null>(null);

  useEffect(() => {
    if (!spec || spec.mode !== "query" || !onQueryView) return;
    let cancelled = false;
    setQueryError(null);
    onQueryView(spec.query ?? {})
      .then((rows) => {
        if (!cancelled) setQueryRows(rows);
      })
      .catch((err) => {
        if (!cancelled) {
          setQueryError(err instanceof Error ? err.message : String(err));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [onQueryView, spec]);

  if (!spec) {
    return (
      <NodeViewWrapper className="quiet-view-block quiet-view-block--error" contentEditable={false}>
        <div className="quiet-view-error-title">Invalid view block</div>
        <pre className="quiet-view-error-msg">{error}</pre>
      </NodeViewWrapper>
    );
  }

  const rows = spec.mode === "query" ? queryRows : (spec.rows ?? []);
  const columns = inferColumns(spec, rows);

  const handleCopy = async (kind: "md" | "json") => {
    const payload =
      kind === "md"
        ? toMarkdownTable(columns, rows)
        : JSON.stringify({ id: spec.id, title: spec.title, columns, rows }, null, 2);
    try {
      await navigator.clipboard.writeText(payload);
      setCopied(kind);
      window.setTimeout(() => setCopied(null), 1400);
    } catch {
      // Clipboard may be unavailable in headless test environments
    }
  };

  return (
    <NodeViewWrapper
      className="quiet-view-block"
      contentEditable={false}
      data-view-id={spec.id}
    >
      <div className="quiet-view-header">
        <div className="quiet-view-title-group">
          {spec.mode === "query" ? (
            <Database size={16} strokeWidth={1.75} className="quiet-view-icon" />
          ) : (
            <Table2 size={16} strokeWidth={1.75} className="quiet-view-icon" />
          )}
          <span className="quiet-view-title">{spec.title || spec.id}</span>
        </div>

        {/* Hover-only subtle attribution + copy actions (DESIGN.md §6.4) */}
        <div className="quiet-view-actions">
          {(spec.updated_by || spec.updated_at) && (
            <span className="quiet-view-attribution tabular-nums">
              {spec.updated_by ? `by ${spec.updated_by}` : ""}
              {spec.updated_by && spec.updated_at ? " · " : ""}
              {spec.updated_at ?? ""}
            </span>
          )}
          <button
            type="button"
            className="quiet-view-action-btn"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => void handleCopy("md")}
            title="Copy as Markdown table"
          >
            {copied === "md" ? <Check size={12} strokeWidth={1.75} /> : <Copy size={12} strokeWidth={1.75} />}
            <span>Markdown</span>
          </button>
          <button
            type="button"
            className="quiet-view-action-btn"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => void handleCopy("json")}
            title="Copy as JSON"
          >
            {copied === "json" ? <Check size={12} strokeWidth={1.75} /> : <Copy size={12} strokeWidth={1.75} />}
            <span>JSON</span>
          </button>
        </div>
      </div>

      {queryError ? (
        <div className="quiet-view-empty">Query error: {queryError}</div>
      ) : rows.length === 0 ? (
        <div className="quiet-view-empty">No rows to display.</div>
      ) : spec.layout === "gallery" ? (
        <div className="quiet-view-gallery">
          {rows.map((row, rIdx) => {
            const primaryCol = columns[0];
            const secondaryCols = columns.slice(1);
            return (
              <div key={rIdx} className="quiet-view-card">
                {primaryCol && (
                  <div className="quiet-view-card-title">
                    {renderCellValue(row[primaryCol.key], primaryCol)}
                  </div>
                )}
                <div className="quiet-view-card-fields">
                  {secondaryCols.map((col) => (
                    <div key={col.key} className="quiet-view-card-field">
                      <span className="quiet-view-card-label">{col.label}</span>
                      <span className="quiet-view-card-value">
                        {renderCellValue(row[col.key], col)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="quiet-view-table-scroll">
          <table className="quiet-view-table">
            <thead>
              <tr>
                {columns.map((col) => (
                  <th
                    key={col.key}
                    style={col.width ? { width: `${col.width}px` } : undefined}
                    className={col.type === "number" ? "quiet-view-col-num" : undefined}
                  >
                    {col.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, rIdx) => (
                <tr key={rIdx}>
                  {columns.map((col) => (
                    <td
                      key={col.key}
                      className={
                        col.type === "number"
                          ? "quiet-view-col-num tabular-nums"
                          : undefined
                      }
                    >
                      {renderCellValue(row[col.key], col)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </NodeViewWrapper>
  );
}

function renderCellValue(value: unknown, col: ViewColumnDef) {
  if (value === null || value === undefined || value === "") {
    return <span className="quiet-view-null">—</span>;
  }

  if (col.type === "badge") {
    if (typeof value === "object" && !Array.isArray(value)) {
      const badge = value as Partial<ViewBadgeValue>;
      const color =
        badge.color && VALID_BADGE_COLORS.has(badge.color) ? badge.color : "gray";
      return (
        <span className="quiet-badge" data-color={color}>
          {badge.text ?? ""}
        </span>
      );
    }
    return (
      <span className="quiet-badge" data-color="gray">
        {String(value)}
      </span>
    );
  }

  if (col.type === "tags" && Array.isArray(value)) {
    return (
      <span className="quiet-view-tags">
        {value.map((tag, idx) => (
          <span key={idx} className="quiet-badge" data-color="gray">
            {String(tag)}
          </span>
        ))}
      </span>
    );
  }

  if (col.type === "number" && typeof value === "number") {
    return <span className="tabular-nums">{value.toLocaleString("en-US")}</span>;
  }

  return <span>{formatCellPlain(value)}</span>;
}
