import { useEffect, useRef, useState } from "react";
import { MODAL_EXIT_MS } from "../state/motion";
import { usePresence } from "../state/usePresence";
import { useFocusOnOpen } from "../state/useFocusOnOpen";
import { useFeedName } from "../settings/feedName";
import {
  handleTextareaImagePaste,
  spliceMarkdownImages,
} from "../utils/clipboardImage";

interface QuickCaptureModalProps {
  open: boolean;
  onClose: () => void;
  onSubmit: (content: string, tags: string[]) => Promise<void>;
}

export function QuickCaptureModal({
  open,
  onClose,
  onSubmit,
}: QuickCaptureModalProps) {
  const feedName = useFeedName();
  const presence = usePresence(open, MODAL_EXIT_MS);
  const [content, setContent] = useState("");
  const [tagsText, setTagsText] = useState("");
  const [saving, setSaving] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!open) return;
    setContent("");
    setTagsText("");
  }, [open]);
  useFocusOnOpen(textareaRef, open, presence);

  if (presence === "unmounted") return null;

  const submit = async () => {
    const trimmed = content.trim();
    if (!trimmed || saving) return;
    setSaving(true);
    try {
      const tags = tagsText
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);
      await onSubmit(trimmed, tags);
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
        <textarea
          ref={textareaRef}
          className="capture-modal-textarea"
          value={content}
          onChange={(e) => setContent(e.target.value)}
          placeholder={`Write a note to ${feedName}...`}
          rows={5}
          onPaste={(e) => {
            const el = e.currentTarget;
            const start = el.selectionStart ?? content.length;
            const end = el.selectionEnd ?? start;
            handleTextareaImagePaste(e, (relPaths) => {
              setContent((prev) => {
                const { nextValue, nextCaret } = spliceMarkdownImages(prev, start, end, relPaths);
                requestAnimationFrame(() => {
                  el.setSelectionRange(nextCaret, nextCaret);
                });
                return nextValue;
              });
            });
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
        />
        <div className="capture-modal-footer">
          <input
            type="text"
            className="capture-tags-input"
            value={tagsText}
            onChange={(e) => setTagsText(e.target.value)}
            placeholder="Tags (comma separated, optional)"
          />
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
