import { useEffect, useRef, useState } from "react";
import { EditorCanvas } from "@quiet/editor-canvas";
import { MODAL_EXIT_MS } from "../state/motion";
import { usePresence } from "../state/usePresence";
import { useFeedName } from "../settings/feedName";
import {
  openWorkspaceAttachment,
  readNativeClipboardFiles,
  readNativeClipboardImage,
  uploadWorkspaceAsset,
} from "../utils/clipboardImage";
import { openLink } from "../utils/links";
import { resolveDesktopAssetUrl } from "./DocumentView";

interface QuickCaptureModalProps {
  open: boolean;
  onClose: () => void;
  onSubmit: (content: string, tags: string[], title?: string) => Promise<void>;
}

export function QuickCaptureModal({
  open,
  onClose,
  onSubmit,
}: QuickCaptureModalProps) {
  const feedName = useFeedName();
  const presence = usePresence(open, MODAL_EXIT_MS);
  const [sessionId, setSessionId] = useState(0);
  const [content, setContent] = useState("");
  const contentRef = useRef("");
  const [title, setTitle] = useState("");
  const titleRef = useRef("");
  const [tagsText, setTagsText] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    contentRef.current = "";
    titleRef.current = "";
    setContent("");
    setTitle("");
    setTagsText("");
    setSessionId((n) => n + 1);
  }, [open]);

  if (presence === "unmounted") return null;

  const submit = async (overrideMarkdown?: string) => {
    const trimmed = (overrideMarkdown ?? contentRef.current).trim();
    if (!trimmed || saving) return;
    setSaving(true);
    try {
      const tags = tagsText
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);
      const cleanTitle = titleRef.current.trim() || undefined;
      await onSubmit(trimmed, tags, cleanTitle);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      data-state={presence === "exiting" ? "closing" : "open"}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Quick Capture"
    >
      <div className="capture-modal">
        <div className="capture-modal-editor">
          <EditorCanvas
            documentId={`quick-capture-${sessionId}`}
            markdown=""
            compact
            autoFocus
            placeholder={`Write a note to ${feedName}...`}
            onChange={(nextMd) => {
              contentRef.current = nextMd;
              setContent(nextMd);
            }}
            onUploadImage={uploadWorkspaceAsset}
            onReadClipboardImage={readNativeClipboardImage}
            onReadClipboardFiles={readNativeClipboardFiles}
            onOpenAttachment={openWorkspaceAttachment}
            resolveAssetUrl={resolveDesktopAssetUrl}
            onOpenLink={openLink}
            onSubmitShortcut={(latestMd) => {
              contentRef.current = latestMd;
              setContent(latestMd);
              void submit(latestMd);
            }}
            onEscape={onClose}
          />
        </div>
        <div className="capture-modal-footer">
          <div className="capture-meta-inputs">
            <input
              type="text"
              className="capture-title-input"
              value={title}
              onChange={(e) => {
                titleRef.current = e.target.value;
                setTitle(e.target.value);
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  onClose();
                } else if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                  e.preventDefault();
                  void submit();
                }
              }}
              placeholder="Title (optional)"
              aria-label="Title (optional)"
            />
            <span className="capture-meta-sep" aria-hidden="true" />
            <input
              type="text"
              className="capture-tags-input"
              value={tagsText}
              onChange={(e) => setTagsText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  onClose();
                } else if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                  e.preventDefault();
                  void submit();
                }
              }}
              placeholder="Tags (optional)"
              aria-label="Tags (optional)"
            />
          </div>
          <div className="capture-actions">
            <button type="button" className="btn-ghost" onClick={onClose}>
              Cancel
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={!content.trim() || saving}
              onClick={() => void submit()}
            >
              {saving ? "Saving..." : "Capture ⌘↵"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
