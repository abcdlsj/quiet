import { useEffect, useRef, useState } from "react";
import {
  EditorCanvas,
  type EditorCanvasHandle,
  type MentionPageItem,
} from "@quiet/editor-canvas";
import type { FlushRegistry } from "../state/updateHandoff";
import { MODAL_EXIT_MS } from "../state/motion";
import { usePresence } from "../state/usePresence";
import { useDateFormat } from "../settings/dateFormat";
import { useFeedName } from "../settings/feedName";
import { useI18n } from "../i18n";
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
  flushRegistry?: FlushRegistry;
  restoredDraft?: { title: string; tags: string; body: string } | null;
  onConsumeRestoredDraft?: () => void;
  mentionPages?: MentionPageItem[];
  availableTags?: string[];
}

export function QuickCaptureModal({
  open,
  onClose,
  onSubmit,
  flushRegistry,
  restoredDraft,
  onConsumeRestoredDraft,
  mentionPages,
  availableTags,
}: QuickCaptureModalProps) {
  const feedName = useFeedName();
  const { t, locale } = useI18n();
  const presence = usePresence(open, MODAL_EXIT_MS);
  const [sessionId, setSessionId] = useState(0);
  const [content, setContent] = useState("");
  const contentRef = useRef("");
  const [title, setTitle] = useState("");
  const titleRef = useRef("");
  const [tagsText, setTagsText] = useState("");
  const tagsRef = useRef("");
  tagsRef.current = tagsText;
  const openRef = useRef(open);
  openRef.current = open;
  const editorHandleRef = useRef<EditorCanvasHandle | null>(null);
  const dateFormat = useDateFormat();
  const [initialMarkdown, setInitialMarkdown] = useState("");
  const [composing, setComposing] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (restoredDraft) {
      contentRef.current = restoredDraft.body;
      titleRef.current = restoredDraft.title;
      setContent(restoredDraft.body);
      setInitialMarkdown(restoredDraft.body);
      setTitle(restoredDraft.title);
      setTagsText(restoredDraft.tags);
      setComposing(false);
      setSessionId((n) => n + 1);
      onConsumeRestoredDraft?.();
      return;
    }
    contentRef.current = "";
    titleRef.current = "";
    setContent("");
    setInitialMarkdown("");
    setTitle("");
    setTagsText("");
    setComposing(false);
    setSessionId((n) => n + 1);
  }, [onConsumeRestoredDraft, open, restoredDraft]);

  useEffect(() => {
    if (!flushRegistry) return;
    return flushRegistry.register({
      id: "quick-capture-modal",
      getBlockingReason: () => {
        if (!openRef.current) return null;
        if (editorHandleRef.current?.isComposing()) return "IME composition in progress";
        if (editorHandleRef.current?.hasPendingUploads()) return "Uploading attachment";
        return null;
      },
      captureState: () => {
        if (!openRef.current) return {};
        const hasDraft = Boolean(
          contentRef.current.trim() || titleRef.current.trim() || tagsRef.current.trim()
        );
        if (!hasDraft) return {};
        return {
          quickCaptureDraft: {
            open: true,
            title: titleRef.current,
            tags: tagsRef.current,
            body: contentRef.current,
          },
        };
      },
    });
  }, [flushRegistry]);

  if (presence === "unmounted") return null;

  const submit = async (overrideMarkdown?: string) => {
    if (saving) return;
    if (overrideMarkdown === undefined) {
      // Allow blur-triggered IME compositionend microtask to commit into ProseMirror first.
      await Promise.resolve();
    }
    const liveMd =
      overrideMarkdown ?? editorHandleRef.current?.getMarkdown() ?? contentRef.current;
    const trimmed = liveMd.trim();
    if (!trimmed) return;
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
      aria-label={t.quickCapture.dialogAria}
    >
      <div className="capture-modal">
        <div className="capture-modal-editor">
          <EditorCanvas
            documentId={`quick-capture-${sessionId}`}
            markdown={initialMarkdown}
            compact
            autoFocus
            locale={locale}
            placeholder={t.quickCapture.placeholder(feedName)}
            onChange={(nextMd) => {
              contentRef.current = nextMd;
              setContent(nextMd);
            }}
            onCompositionChange={setComposing}
            onHandleReady={(h) => {
              editorHandleRef.current = h;
            }}
            onUploadImage={uploadWorkspaceAsset}
            onReadClipboardImage={readNativeClipboardImage}
            onReadClipboardFiles={readNativeClipboardFiles}
            onOpenAttachment={openWorkspaceAttachment}
            resolveAssetUrl={resolveDesktopAssetUrl}
            onOpenLink={openLink}
            mentionPages={mentionPages}
            availableTags={availableTags}
            dateFormat={dateFormat}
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
              key={`title-${sessionId}`}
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
              placeholder={t.stream.titleOptional}
              aria-label={t.stream.titleOptional}
            />
            <span className="capture-meta-sep" aria-hidden="true" />
            <input
              key={`tags-${sessionId}`}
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
              placeholder={t.stream.tagsOptional}
              aria-label={t.stream.tagsOptional}
            />
          </div>
          <div className="capture-actions">
            <button type="button" className="btn-ghost" onClick={onClose}>
              {t.common.cancel}
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={(!content.trim() && !composing) || saving}
              onClick={() => void submit()}
            >
              {saving ? (
                t.common.saving
              ) : (
                <>
                  <span>{t.stream.capture}</span>
                  <kbd className="btn-kbd" aria-hidden="true">⌘↵</kbd>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
