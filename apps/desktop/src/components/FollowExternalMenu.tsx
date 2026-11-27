import { useEffect, useRef, useState } from "react";
import { BookmarkCheck, BookmarkPlus, BookmarkX, Inbox } from "lucide-react";
import { ICON_SM, ICON_STROKE } from "../ui/icons";
import { usePresence } from "../state/usePresence";

const POPOVER_EXIT_MS = 110;

interface FollowExternalMenuProps {
  /** Whether this external path is already pinned as a read-only link in Inbox. */
  isFollowed: boolean;
  /** Copies the file into `pages/Inbox/` and indexes it into the workspace. */
  onCopyToInbox: () => Promise<void>;
  /** Pins the external file in the sidebar Inbox without copying. */
  onFollowInPlace: () => Promise<void>;
  /** Removes a pinned external link from the sidebar Inbox. */
  onUnfollow: () => Promise<void>;
}

/**
 * Compact top-right action shown only while viewing a temporary external file.
 * Lets the user decide whether to copy the file into the workspace Inbox (full
 * indexing & editing) or keep it pinned as a read-only link in sidebar Inbox.
 */
export function FollowExternalMenu({
  isFollowed,
  onCopyToInbox,
  onFollowInPlace,
  onUnfollow,
}: FollowExternalMenuProps) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const presence = usePresence(open, POPOVER_EXIT_MS);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (evt: PointerEvent) => {
      if (!rootRef.current?.contains(evt.target as Node)) setOpen(false);
    };
    const onKeyDown = (evt: KeyboardEvent) => {
      if (evt.key === "Escape") {
        evt.preventDefault();
        evt.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const runAction = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
      setOpen(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="titlebar-popover-anchor" ref={rootRef}>
      <button
        type="button"
        className={`titlebar-follow-btn ${
          isFollowed ? "titlebar-follow-btn--active" : ""
        } ${open ? "titlebar-follow-btn--open" : ""}`}
        onClick={() => setOpen((prev) => !prev)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={isFollowed ? "Following in Inbox" : "Follow to Inbox"}
        title={isFollowed ? "Following in sidebar Inbox" : "Follow and add to sidebar Inbox"}
      >
        {isFollowed ? (
          <BookmarkCheck size={ICON_SM} strokeWidth={ICON_STROKE} />
        ) : (
          <BookmarkPlus size={ICON_SM} strokeWidth={ICON_STROKE} />
        )}
        <span>{isFollowed ? "Following" : "Follow"}</span>
      </button>

      {presence !== "unmounted" && (
        <div
          className="follow-popover"
          role="dialog"
          aria-label="Follow file to Inbox"
          data-state={presence === "exiting" ? "closing" : "open"}
        >
          <div className="follow-popover-header">
            <span className="follow-popover-title">Add to Inbox</span>
            <span className="follow-popover-desc">
              Temporary preview — the original file is never modified.
            </span>
          </div>

          <button
            type="button"
            className="follow-option"
            disabled={busy}
            onClick={() => void runAction(onCopyToInbox)}
          >
            <Inbox size={ICON_SM} strokeWidth={ICON_STROKE} className="follow-option-icon" />
            <div className="follow-option-body">
              <span className="follow-option-title">Copy to Inbox</span>
              <span className="follow-option-hint">
                Save a copy into workspace Inbox, index for search, and edit freely.
              </span>
            </div>
          </button>

          {isFollowed ? (
            <button
              type="button"
              className="follow-option"
              disabled={busy}
              onClick={() => void runAction(onUnfollow)}
            >
              <BookmarkX size={ICON_SM} strokeWidth={ICON_STROKE} className="follow-option-icon" />
              <div className="follow-option-body">
                <span className="follow-option-title">Unfollow</span>
                <span className="follow-option-hint">
                  Remove this file link from the sidebar Inbox.
                </span>
              </div>
            </button>
          ) : (
            <button
              type="button"
              className="follow-option"
              disabled={busy}
              onClick={() => void runAction(onFollowInPlace)}
            >
              <BookmarkPlus
                size={ICON_SM}
                strokeWidth={ICON_STROKE}
                className="follow-option-icon"
              />
              <div className="follow-option-body">
                <span className="follow-option-title">Pin in Inbox (read-only)</span>
                <span className="follow-option-hint">
                  Keep at its current location without copying; reopen from sidebar Inbox.
                </span>
              </div>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
