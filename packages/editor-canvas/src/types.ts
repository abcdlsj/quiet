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

export interface PastedFileAsset {
  relPath: string;
  name: string;
  byteSize: number;
  ext: string;
  isImage: boolean;
}

export type ViewQueryHandler = (
  spec: ViewQuerySpec
) => Promise<Record<string, unknown>[]>;

export type AssetUrlResolver = (canonicalSrc: string) => string;

export interface EditorSelectionRange {
  from: number;
  to: number;
}

export interface MentionPageItem {
  id: string;
  title: string;
  relPath: string;
  parentTitle?: string;
}

export interface CreatedSubpageResult {
  id: string;
  title: string;
  relPath: string;
}

export interface EditorCanvasHandle {
  isComposing: () => boolean;
  hasPendingUploads: () => boolean;
  /** Flushes any debounced edit and awaits save completion. */
  flushSave: () => Promise<void>;
  /** Returns the latest full serialized Markdown (including any hidden leading H1). */
  getMarkdown: () => string;
  getSelection: () => EditorSelectionRange | null;
  restoreSelection: (range: EditorSelectionRange) => void;
}

export interface EditorCanvasProps {
  /** Stable identifier of the open document (resets editor state when changed). */
  documentId: string;
  /** Latest Markdown body (without YAML frontmatter) from disk / store. */
  markdown: string;
  /**
   * When true, hides a leading ATX H1 (`# ...`) from rendering in the editor
   * body while preserving it verbatim when saving edits back to Markdown.
   */
  hideLeadingHeading?: boolean;
  /** Read-only mode (e.g., right-side split reference pane). */
  readOnly?: boolean;
  /** Compact height/spacing preset for inline & modal quick capture inputs. */
  compact?: boolean;
  /** Optional placeholder shown when the document is empty. */
  placeholder?: string;
  /** Interface language for editor menus and tooltips (`"en"` | `"zh"`). Defaults to `"en"`. */
  locale?: "en" | "zh";
  /** Debounce interval in ms before calling `onSave`. Defaults to 450ms. */
  saveDebounceMs?: number;
  /** Called immediately on every local edit with the latest serialized Markdown. */
  onChange?: (markdown: string) => void;
  /** Called with clean serialized Markdown when the user edits the document. */
  onSave?: (markdown: string) => Promise<void> | void;
  /** Called on image/file paste or drop with raw binary bytes (never base64). */
  onUploadImage?: AssetUploadHandler;
  /** Optional explicit handler for non-image attachment uploads (defaults to `onUploadImage`). */
  onUploadAsset?: AssetUploadHandler;
  /**
   * Optional native clipboard fallback (e.g. Tauri Rust clipboard reader) used when
   * WebView `clipboardData` omits OS screenshot / TIFF image bytes. Returns the
   * canonical `assets/...` path if an image was read and saved, or `null`.
   */
  onReadClipboardImage?: () => Promise<string | null>;
  /**
   * Optional native clipboard file reader (e.g. macOS Finder Cmd+C on files).
   * Returns persisted `assets/...` entries with filename, size, and image flag.
   */
  onReadClipboardFiles?: () => Promise<PastedFileAsset[]>;
  /** Called when the user opens or reveals a file attachment card. */
  onOpenAttachment?: (canonicalSrc: string, reveal?: boolean) => void;
  /** Called when the user presses Cmd/Ctrl+Enter inside the editor. */
  onSubmitShortcut?: (markdown: string) => void;
  /** Called when the user presses Escape inside the editor. */
  onEscape?: () => void;
  /** Called for `mode: query` declarative view blocks. */
  onQueryView?: ViewQueryHandler;
  /** Converts canonical `assets/<shard>/<hash>.<ext>` into display URL (e.g. `quiet-asset://localhost/...`). */
  resolveAssetUrl?: AssetUrlResolver;
  /** Called when the user interacts inside the editor (for calm typing focus mode). */
  onTypingActivity?: () => void;
  /** Optional callback invoked when editor loses focus after flushing pending saves. */
  onBlur?: () => void;
  /** Optional callback invoked when IME composition starts or ends. */
  onCompositionChange?: (composing: boolean) => void;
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
  /** Hides the desktop hover/selection bubble menu (e.g. iOS uses native keyboard toolbar). */
  hideBubbleMenu?: boolean;
  /** Opens links on plain click/tap without requiring Cmd/Ctrl (for touch devices). */
  openLinksOnTap?: boolean;
  /** Workspace pages available for `/link` page picker completion. */
  mentionPages?: MentionPageItem[];
  /** Workspace tags available for inline `#tag` autocomplete. */
  availableTags?: string[];
  /** User-configured date & time display/input pattern (e.g. `YYYY-MM-DD HH:mm`, `YYMMDD HH:mm`). */
  dateFormat?: string;
  /**
   * Creates a child page from the `/` slash command (`/page`) and returns its
   * metadata so the editor can insert an internal Markdown link in place.
   */
  onCreateSubpage?: (title?: string) => Promise<CreatedSubpageResult | null> | CreatedSubpageResult | null;
  /** Exposes the underlying Tiptap editor instance for host integrations (e.g. iOS native toolbar). */
  onEditorReady?: (editor: import("@tiptap/core").Editor | null) => void;
  /** Exposes imperative flush / selection / IME-guard helpers for zero-data-loss restarts. */
  onHandleReady?: (handle: EditorCanvasHandle | null) => void;
}
