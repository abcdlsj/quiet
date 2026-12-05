import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { RotateCcw, X } from "lucide-react";
import { getEditorMessages, type EditorLocale } from "../i18n";

interface ImageLightboxProps {
  src: string | null;
  alt: string;
  onClose: () => void;
  locale?: EditorLocale;
}

/**
 * Full-screen dark-backdrop original image viewer (`DESIGN.md` §6.4)
 * supporting smooth scroll-wheel zoom for inspecting high-res assets.
 *
 * Rendered via a portal to `document.body` so opening an image from inside a
 * transformed container (such as the right-side SidePeek panel) always covers
 * the full app window rather than being trapped inside the side panel.
 */
export function ImageLightbox({ src, alt, onClose, locale = "en" }: ImageLightboxProps) {
  const m = getEditorMessages(locale).lightbox;
  const [scale, setScale] = useState(1);

  useEffect(() => {
    setScale(1);
  }, [src]);

  useEffect(() => {
    if (!src) return;
    const onKeyDown = (evt: KeyboardEvent) => {
      if (evt.key === "Escape") {
        evt.preventDefault();
        evt.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onClose, src]);

  if (!src) return null;

  return createPortal(
    <div
      className="quiet-lightbox"
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      onWheel={(e) => {
        e.preventDefault();
        const delta = e.deltaY < 0 ? 0.18 : -0.18;
        setScale((s) => Math.min(5, Math.max(0.5, Number((s + delta).toFixed(2)))));
      }}
      role="dialog"
      aria-modal="true"
      aria-label={m.dialogAria}
    >
      <div className="quiet-lightbox-bar">
        <span className="quiet-lightbox-meta tabular-nums">
          {alt || m.image} · {Math.round(scale * 100)}%
        </span>
        <div className="quiet-lightbox-actions">
          <button
            type="button"
            className="quiet-lightbox-btn"
            onClick={() => setScale(1)}
            title={m.resetZoom}
          >
            <RotateCcw size={16} strokeWidth={1.75} />
          </button>
          <button
            type="button"
            className="quiet-lightbox-btn"
            onClick={onClose}
            title={m.closeEsc}
          >
            <X size={16} strokeWidth={1.75} />
          </button>
        </div>
      </div>

      <img
        src={src}
        alt={alt}
        referrerPolicy="no-referrer"
        className="quiet-lightbox-img"
        style={{ transform: `scale(${scale})` }}
      />
    </div>,
    document.body
  );
}
