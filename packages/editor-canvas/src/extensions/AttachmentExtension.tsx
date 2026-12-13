import { Node } from "@tiptap/core";
import {
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from "@tiptap/react";
import {
  ArrowUpRight,
  File,
  FileArchive,
  FileAudio,
  FileCode2,
  FileSpreadsheet,
  FileText,
  FileVideo,
  FolderOpen,
  type QuietIcon,
} from "../icons";

export interface AttachmentOptions {
  onOpenAttachment?: (canonicalSrc: string, reveal?: boolean) => void;
  resolveAssetUrl?: (canonicalSrc: string) => string;
}

const INLINE_VIDEO_EXTS = new Set(["mp4", "mov", "m4v", "webm"]);

export function isInlineVideoExt(ext: string): boolean {
  return INLINE_VIDEO_EXTS.has(ext.toLowerCase());
}

type AttachmentTone = "gray" | "blue" | "green" | "amber" | "purple" | "rose";

export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function inferAttachmentExt(name: string, src: string): string {
  const fromName = /\.([A-Za-z0-9]{1,8})$/.exec(name.trim())?.[1];
  if (fromName) return fromName.toLowerCase();
  const fromSrc = /\.([A-Za-z0-9]{1,8})$/.exec(src.trim())?.[1];
  if (fromSrc) return fromSrc.toLowerCase();
  return "";
}

function classifyAttachment(ext: string): {
  Icon: QuietIcon;
  tone: AttachmentTone;
  badge: string;
} {
  const lower = ext.toLowerCase();
  if (lower === "pdf") {
    return { Icon: FileText, tone: "rose", badge: "PDF" };
  }
  if (["doc", "docx", "rtf", "pages", "odt", "txt", "md", "markdown"].includes(lower)) {
    return { Icon: FileText, tone: "blue", badge: lower.toUpperCase() };
  }
  if (["xls", "xlsx", "csv", "tsv", "numbers"].includes(lower)) {
    return { Icon: FileSpreadsheet, tone: "green", badge: lower.toUpperCase() };
  }
  if (["zip", "tar", "gz", "tgz", "7z", "rar", "dmg", "pkg"].includes(lower)) {
    return { Icon: FileArchive, tone: "purple", badge: lower.toUpperCase() };
  }
  if (["mp3", "wav", "m4a", "flac", "ogg", "aac"].includes(lower)) {
    return { Icon: FileAudio, tone: "amber", badge: lower.toUpperCase() };
  }
  if (["mp4", "mov", "mkv", "webm", "avi"].includes(lower)) {
    return { Icon: FileVideo, tone: "amber", badge: lower.toUpperCase() };
  }
  if (
    [
      "json",
      "yaml",
      "yml",
      "toml",
      "xml",
      "html",
      "css",
      "js",
      "ts",
      "tsx",
      "jsx",
      "rs",
      "py",
      "go",
      "sh",
      "sql",
      "c",
      "cpp",
      "h",
      "java",
      "swift",
    ].includes(lower)
  ) {
    return { Icon: FileCode2, tone: "blue", badge: lower.toUpperCase() };
  }
  return {
    Icon: File,
    tone: "gray",
    badge: lower ? lower.toUpperCase() : "FILE",
  };
}

function AttachmentNodeView({ node, selected, extension, editor }: NodeViewProps) {
  const src = String(node.attrs.src ?? "");
  const name = String(node.attrs.name ?? "").trim() || src.split("/").pop() || "Attachment";
  const size = String(node.attrs.size ?? "").trim();
  const ext = String(node.attrs.ext ?? "").trim() || inferAttachmentExt(name, src);
  const { Icon, tone, badge } = classifyAttachment(ext);
  const opts = extension.options as AttachmentOptions;
  const onOpen = opts.onOpenAttachment;
  const resolvedSrc = src ? (opts.resolveAssetUrl?.(src) ?? src) : "";
  const isVideo = isInlineVideoExt(ext) && Boolean(resolvedSrc);
  const isReadOnly = !editor.isEditable;

  const blurEditor = () => {
    if (editor.isFocused) {
      editor.commands.blur();
    }
    const active = document.activeElement as HTMLElement | null;
    if (active && active.isContentEditable) {
      active.blur();
    }
  };

  const openFile = (reveal = false) => {
    blurEditor();
    if (!src || !onOpen) return;
    onOpen(src, reveal);
  };

  if (isVideo) {
    return (
      <NodeViewWrapper
        className={`quiet-attachment-wrap quiet-video-wrap ${selected ? "is-selected" : ""}`}
        contentEditable={false}
      >
        <div className="quiet-video-card" role="group" aria-label={`Video ${name}`}>
          <video
            className="quiet-video-player"
            src={resolvedSrc}
            controls
            playsInline
            preload="metadata"
            onPointerDown={blurEditor}
            onTouchStart={blurEditor}
            onPlay={blurEditor}
          />
          <div className="quiet-video-footer" onMouseDown={(e) => e.preventDefault()}>
            <div className="quiet-video-meta">
              <FileVideo size={14} strokeWidth={1.75} className="quiet-video-icon" aria-hidden="true" />
              <span className="quiet-video-name" title={name}>
                {name}
              </span>
              <span className="quiet-attachment-dot" aria-hidden="true">·</span>
              <span className="quiet-attachment-ext">{badge}</span>
              {size && (
                <>
                  <span className="quiet-attachment-dot" aria-hidden="true">·</span>
                  <span className="tabular-nums">{size}</span>
                </>
              )}
            </div>
            {onOpen && (
              <div className="quiet-attachment-actions quiet-video-actions">
                <button
                  type="button"
                  className="quiet-attachment-btn"
                  title="Reveal in Finder"
                  aria-label={`Reveal ${name} in Finder`}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={(e) => {
                    e.stopPropagation();
                    openFile(true);
                  }}
                >
                  <FolderOpen size={14} strokeWidth={1.75} />
                </button>
                <button
                  type="button"
                  className="quiet-attachment-btn"
                  title="Open in default player"
                  aria-label={`Open ${name}`}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={(e) => {
                    e.stopPropagation();
                    openFile(false);
                  }}
                >
                  <ArrowUpRight size={14} strokeWidth={1.75} />
                </button>
              </div>
            )}
          </div>
        </div>
      </NodeViewWrapper>
    );
  }

  return (
    <NodeViewWrapper
      className={`quiet-attachment-wrap ${selected ? "is-selected" : ""}`}
      contentEditable={false}
    >
      <div
        className={`quiet-attachment-card ${onOpen ? "quiet-attachment-card--clickable" : ""}`}
        data-tone={tone}
        role="group"
        aria-label={`Attachment ${name}`}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          blurEditor();
          if (isReadOnly) openFile(false);
        }}
        onDoubleClick={() => openFile(false)}
      >
        <div className="quiet-attachment-icon" data-tone={tone} aria-hidden="true">
          <Icon size={18} strokeWidth={1.75} />
        </div>

        <div className="quiet-attachment-info">
          <div className="quiet-attachment-name" title={name}>
            {name}
          </div>
          <div className="quiet-attachment-meta tabular-nums">
            <span className="quiet-attachment-ext">{badge}</span>
            {size && (
              <>
                <span className="quiet-attachment-dot" aria-hidden="true">
                  ·
                </span>
                <span>{size}</span>
              </>
            )}
            <span className="quiet-attachment-dot" aria-hidden="true">
              ·
            </span>
            <span>Attachment</span>
          </div>
        </div>

        {onOpen && (
          <div className="quiet-attachment-actions">
            <button
              type="button"
              className="quiet-attachment-btn"
              title="Reveal in Finder"
              aria-label={`Reveal ${name} in Finder`}
              onClick={(e) => {
                e.stopPropagation();
                openFile(true);
              }}
            >
              <FolderOpen size={14} strokeWidth={1.75} />
            </button>
            <button
              type="button"
              className="quiet-attachment-btn"
              title="Open file"
              aria-label={`Open ${name}`}
              onClick={(e) => {
                e.stopPropagation();
                openFile(false);
              }}
            >
              <ArrowUpRight size={14} strokeWidth={1.75} />
            </button>
          </div>
        )}
      </div>
    </NodeViewWrapper>
  );
}

/**
 * Block-level file attachment card (`[report.pdf](assets/7f/....pdf "1.2 MB")`).
 * Stored on disk as a clean, standard CommonMark link to `assets/` while
 * rendering as an unmistakable attachment card inside the WYSIWYG editor.
 */
export const AttachmentExtension = Node.create<AttachmentOptions>({
  name: "attachment",
  group: "block",
  atom: true,
  selectable: true,
  draggable: true,

  addOptions() {
    return {
      onOpenAttachment: undefined,
      resolveAssetUrl: undefined,
    };
  },

  addAttributes() {
    return {
      src: {
        default: "",
        parseHTML: (el) => el.getAttribute("data-attachment-src") ?? "",
        renderHTML: (attrs) => (attrs.src ? { "data-attachment-src": String(attrs.src) } : {}),
      },
      name: {
        default: "",
        parseHTML: (el) => el.getAttribute("data-attachment-name") ?? "",
        renderHTML: (attrs) => (attrs.name ? { "data-attachment-name": String(attrs.name) } : {}),
      },
      size: {
        default: "",
        parseHTML: (el) => el.getAttribute("data-attachment-size") ?? "",
        renderHTML: (attrs) => (attrs.size ? { "data-attachment-size": String(attrs.size) } : {}),
      },
      ext: {
        default: "",
        parseHTML: (el) => el.getAttribute("data-attachment-ext") ?? "",
        renderHTML: (attrs) => (attrs.ext ? { "data-attachment-ext": String(attrs.ext) } : {}),
      },
    };
  },

  parseHTML() {
    return [{ tag: "div[data-attachment-src]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", { ...HTMLAttributes, class: "quiet-attachment-wrap" }];
  },

  addNodeView() {
    return ReactNodeViewRenderer(AttachmentNodeView, {
      stopEvent: () => true,
    });
  },
});
