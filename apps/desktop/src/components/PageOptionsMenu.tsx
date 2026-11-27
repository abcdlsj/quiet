import { useEffect, useRef, useState } from "react";
import { Ellipsis } from "lucide-react";
import { ICON, ICON_STROKE } from "../ui/icons";
import { usePresence } from "../state/usePresence";
import { useFocusOnOpen } from "../state/useFocusOnOpen";
import {
  PAGE_FONTS,
  PAGE_FONT_LABELS,
  PAGE_WIDTHS,
  PAGE_WIDTH_LABELS,
  pageFontStack,
  type PageDisplay,
} from "../settings/pageDisplay";

/** Must match the `quiet-page-options-out` animation duration in app.css. */
const PAGE_OPTIONS_EXIT_MS = 110;

interface PageOptionsMenuProps {
  display: PageDisplay;
  onChange: (next: PageDisplay) => void;
  /** Hidden in the side peek, which has a fixed column. */
  showWidth?: boolean;
}

/**
 * "⋯" button in the page top bar with per-page display options (font, width).
 * Changes apply immediately; the caller persists them.
 */
export function PageOptionsMenu({ display, onChange, showWidth = true }: PageOptionsMenuProps) {
  const [open, setOpen] = useState(false);
  const presence = usePresence(open, PAGE_OPTIONS_EXIT_MS);
  const rootRef = useRef<HTMLDivElement>(null);
  const firstFocusRef = useRef<HTMLButtonElement>(null);
  // The "Default" tile previews the global content font. The page column
  // overrides `--font-content`, so read the root value when opening.
  const [globalFont, setGlobalFont] = useState("");

  useFocusOnOpen(firstFocusRef, open, presence);

  useEffect(() => {
    if (!open) return;
    setGlobalFont(
      getComputedStyle(document.documentElement).getPropertyValue("--font-content").trim()
    );
    const onPointerDown = (evt: PointerEvent) => {
      if (!rootRef.current?.contains(evt.target as Node)) setOpen(false);
    };
    const onKeyDown = (evt: KeyboardEvent) => {
      if (evt.key === "Escape") {
        // Keep the side peek open: Escape closes the innermost layer only.
        evt.preventDefault();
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

  return (
    <div className="page-options" ref={rootRef}>
      <button
        type="button"
        className={`icon-btn ${open ? "icon-btn--active" : ""}`}
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="Page options"
        title="Page options"
      >
        <Ellipsis size={ICON} strokeWidth={ICON_STROKE} />
      </button>

      {presence !== "unmounted" && (
        <div
          className="page-options-popover"
          role="dialog"
          aria-label="Page options"
          data-state={presence === "exiting" ? "closing" : "open"}
        >
          <div className="page-options-label" id="page-options-font">
            Font
          </div>
          <div className="page-font-tiles" role="radiogroup" aria-labelledby="page-options-font">
            {PAGE_FONTS.map((font) => {
              const selected = display.font === font;
              return (
                <button
                  key={font}
                  ref={selected ? firstFocusRef : undefined}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  className={`page-font-tile ${selected ? "page-font-tile--active" : ""}`}
                  onClick={() => onChange({ ...display, font })}
                >
                  <span
                    className="page-font-sample"
                    style={{ fontFamily: pageFontStack(font) ?? (globalFont || undefined) }}
                    aria-hidden="true"
                  >
                    Ag
                  </span>
                  <span className="page-font-name">{PAGE_FONT_LABELS[font]}</span>
                </button>
              );
            })}
          </div>

          {showWidth && (
            <>
              <div className="page-options-label" id="page-options-width">
                Page width
              </div>
              <div
                className="segmented page-width-segmented"
                role="radiogroup"
                aria-labelledby="page-options-width"
              >
                {PAGE_WIDTHS.map((width) => (
                  <button
                    key={width}
                    type="button"
                    role="radio"
                    aria-checked={display.width === width}
                    className={`segmented-btn ${
                      display.width === width ? "segmented-btn--active" : ""
                    }`}
                    onClick={() => onChange({ ...display, width })}
                  >
                    {PAGE_WIDTH_LABELS[width]}
                  </button>
                ))}
              </div>
            </>
          )}
          <div className="page-options-hint">
            Applies to this page only. Defaults follow Settings.
          </div>
        </div>
      )}
    </div>
  );
}
