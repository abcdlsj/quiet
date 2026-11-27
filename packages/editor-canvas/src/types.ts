export type ViewBadgeColor = "gray" | "amber" | "green" | "blue" | "purple" | "rose";

export interface ViewColumnDef {
  key: string;
  label: string;
  type?: "text" | "badge" | "number" | "date" | "tags";
  width?: number;
}

export interface ViewBadgeValue {
  text: string;
  color?: ViewBadgeColor;
}

export interface ViewQuerySpec {
  kind?: "stream" | "page";
  tag?: string;
  parent_id?: string;
  agent_processed?: boolean;
  order_by?: "updated_desc" | "created_desc" | "title_asc" | "chars_desc";
  limit?: number;
}

export interface ViewBlockSpec {
  id: string;
  title?: string;
  mode?: "inline" | "query";
  layout?: "table" | "gallery";
  updated_by?: string;
  updated_at?: string;
  columns?: ViewColumnDef[];
  rows?: Record<string, unknown>[];
  query?: ViewQuerySpec;
}

export type AssetUploadHandler = (
  bytes: Uint8Array,
  extension: string,
  mimeType: string
) => Promise<string>;

export type ViewQueryHandler = (
  spec: ViewQuerySpec
) => Promise<Record<string, unknown>[]>;

export type AssetUrlResolver = (canonicalSrc: string) => string;

export interface EditorCanvasProps {
  /** Stable identifier of the open document (resets editor state when changed). */
  documentId: string;
  /** Latest Markdown body (without YAML frontmatter) from disk / store. */
  markdown: string;
  /** Read-only mode (e.g., right-side split reference pane). */
  readOnly?: boolean;
  /** Optional placeholder shown when the document is empty. */
  placeholder?: string;
  /** Debounce interval in ms before calling `onSave`. Defaults to 450ms. */
  saveDebounceMs?: number;
  /** Called with clean serialized Markdown when the user edits the document. */
  onSave?: (markdown: string) => Promise<void> | void;
  /** Called on image paste/drop with raw binary bytes (never base64). */
  onUploadImage?: AssetUploadHandler;
  /**
   * Optional native clipboard fallback (e.g. Tauri Rust clipboard reader) used when
   * WebView `clipboardData` omits OS screenshot / TIFF image bytes. Returns the
   * canonical `assets/...` path if an image was read and saved, or `null`.
   */
  onReadClipboardImage?: () => Promise<string | null>;
  /** Called for `mode: query` declarative view blocks. */
  onQueryView?: ViewQueryHandler;
  /** Converts canonical `assets/<shard>/<hash>.<ext>` into display URL (e.g. `quiet-asset://localhost/...`). */
  resolveAssetUrl?: AssetUrlResolver;
  /** Called when the user interacts inside the editor (for calm typing focus mode). */
  onTypingActivity?: () => void;
  /** Optional callback invoked when editor loses focus after flushing pending saves. */
  onBlur?: () => void;
  /**
   * Opens a link externally (system browser / mail client). Called on
   * Cmd+click (macOS) or Ctrl+click with an already-filtered http(s) or mailto
   * URL; plain clicks keep editing. Without it, links never open.
   */
  onOpenLink?: (url: string) => void;
  /**
   * Opens an internal workspace Markdown link (e.g. `[Subpage](pages/Foo/Bar.md)`).
   * Called on Cmd/Ctrl+click (or plain click in read-only mode); `openInPeek` is
   * true when Option/Alt is also held.
   */
  onOpenInternalLink?: (href: string, openInPeek: boolean) => void;
  /** Optional autoFocus flag (defaults to false to honor DESIGN.md §7.1). */
  autoFocus?: boolean;
}
