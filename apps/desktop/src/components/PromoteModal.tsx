import { useEffect, useRef, useState } from "react";
import type { DocumentRecord, PageTreeNode } from "../types";
import { MODAL_EXIT_MS } from "../state/motion";
import { usePresence } from "../state/usePresence";
import { useFocusOnOpen } from "../state/useFocusOnOpen";
import { useFeedName } from "../settings/feedName";
import { useT } from "../i18n";
import { PageTreePicker } from "./PageTreePicker";

interface PromoteModalProps {
  open: boolean;
  entry: DocumentRecord | null;
  pageTree: PageTreeNode[];
  onClose: () => void;
  onPromote: (streamId: string, title: string, parentId: string | null) => Promise<void>;
}

/**
 * `Cmd/Ctrl + Shift + P` modal to promote a stream entry into the `pages/` tree (DESIGN.md §7.3).
 */
export function PromoteModal({
  open,
  entry,
  pageTree,
  onClose,
  onPromote,
}: PromoteModalProps) {
  const feedName = useFeedName();
  const t = useT();
  const presence = usePresence(open, MODAL_EXIT_MS);
  const [title, setTitle] = useState("");
  const [parentId, setParentId] = useState<string>("");
  const [submitting, setSubmitting] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open || !entry) return;
    const defaultTitle =
      entry.title ||
      entry.excerpt.split("\n")[0]?.trim().slice(0, 40) ||
      t.common.untitledPage;
    setTitle(defaultTitle);
    setParentId("");
  }, [entry, open]);
  useFocusOnOpen(inputRef, open && Boolean(entry), presence, { select: true });

  if (presence === "unmounted" || !entry) return null;

  const handleSubmit = async (evt: React.FormEvent) => {
    evt.preventDefault();
    if (!title.trim() || submitting) return;
    setSubmitting(true);
    try {
      await onPromote(entry.id, title.trim(), parentId || null);
      onClose();
    } finally {
      setSubmitting(false);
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
      aria-label={t.promote.dialogAria(feedName)}
    >
      <form className="promote-modal" onSubmit={(e) => void handleSubmit(e)}>
        <h2 className="promote-modal-title">{t.promote.title}</h2>
        <p className="promote-modal-desc">
          {t.promote.descPrefix(feedName)}
          <code>pages/</code>
          {t.promote.descSuffix}
        </p>

        <label className="promote-field">
          <span className="promote-label">{t.promote.pageTitle}</span>
          <input
            ref={inputRef}
            type="text"
            className="promote-input"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") onClose();
            }}
          />
        </label>

        <div className="promote-field">
          <span className="promote-label" id="promote-parent-label">
            {t.promote.destinationParent}
          </span>
          <PageTreePicker
            id="promote-parent-picker"
            ariaLabelledBy="promote-parent-label"
            rootOption={{
              value: "",
              label: t.promote.root,
              hint: "pages/",
              icon: "root",
            }}
            pageTree={pageTree}
            value={parentId}
            onChange={setParentId}
            fullWidth
          />
        </div>

        <div className="capture-actions promote-actions">
          <button type="button" className="btn-ghost" onClick={onClose}>
            {t.common.cancel}
          </button>
          <button
            type="submit"
            className="btn-primary"
            disabled={!title.trim() || submitting}
          >
            {submitting ? t.promote.promoting : t.promote.promote}
          </button>
        </div>
      </form>
    </div>
  );
}
