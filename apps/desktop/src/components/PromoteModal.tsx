import { useEffect, useMemo, useRef, useState } from "react";
import type { DocumentRecord, PageTreeNode } from "../types";
import { MODAL_EXIT_MS } from "../state/motion";
import { usePresence } from "../state/usePresence";
import { useFocusOnOpen } from "../state/useFocusOnOpen";
import { useFeedName } from "../settings/feedName";

interface PromoteModalProps {
  open: boolean;
  entry: DocumentRecord | null;
  pageTree: PageTreeNode[];
  onClose: () => void;
  onPromote: (streamId: string, title: string, parentId: string | null) => Promise<void>;
}

interface FlatPageOption {
  id: string;
  label: string;
}

function flattenPages(nodes: PageTreeNode[], depth = 0): FlatPageOption[] {
  const out: FlatPageOption[] = [];
  for (const node of nodes) {
    const prefix = depth > 0 ? `${"— ".repeat(depth)}` : "";
    out.push({ id: node.id, label: `${prefix}${node.title}` });
    if (node.children.length > 0) {
      out.push(...flattenPages(node.children, depth + 1));
    }
  }
  return out;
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
  const presence = usePresence(open, MODAL_EXIT_MS);
  const [title, setTitle] = useState("");
  const [parentId, setParentId] = useState<string>("");
  const [submitting, setSubmitting] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const pageOptions = useMemo(() => flattenPages(pageTree), [pageTree]);

  useEffect(() => {
    if (!open || !entry) return;
    const defaultTitle =
      entry.title ||
      entry.excerpt.split("\n")[0]?.trim().slice(0, 40) ||
      "Untitled Page";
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
      aria-label={`Promote entry from ${feedName} to page`}
    >
      <form className="promote-modal" onSubmit={(e) => void handleSubmit(e)}>
        <h2 className="promote-modal-title">Promote to Page Tree</h2>
        <p className="promote-modal-desc">
          Moves this entry from {feedName} physically into <code>pages/</code> while preserving its immutable ID.
        </p>

        <label className="promote-field">
          <span className="promote-label">Page title</span>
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

        <label className="promote-field">
          <span className="promote-label">Destination parent</span>
          <select
            className="promote-select"
            value={parentId}
            onChange={(e) => setParentId(e.target.value)}
          >
            <option value="">Root (pages/)</option>
            {pageOptions.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>

        <div className="capture-actions promote-actions">
          <button type="button" className="btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button
            type="submit"
            className="btn-primary"
            disabled={!title.trim() || submitting}
          >
            {submitting ? "Promoting..." : "Promote"}
          </button>
        </div>
      </form>
    </div>
  );
}
