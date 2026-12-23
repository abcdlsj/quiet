import Image from "@tiptap/extension-image";

export interface QuietImageOptions {
  onOpenLightbox?: (src: string, alt: string) => void;
}

/**
 * Extends Tiptap's Image node to preserve canonical workspace-relative paths
 * (`assets/<shard>/<hash>.<ext>`) separately from the runtime display URL
 * (`quiet-asset://localhost/...`) so Markdown serialization stays clean.
 */
export const QuietImageExtension = Image.extend<QuietImageOptions>({
  addOptions() {
    return {
      ...this.parent?.(),
      inline: false,
      allowBase64: false,
      HTMLAttributes: {
        class: "quiet-editor-image",
        referrerpolicy: "no-referrer",
      },
      onOpenLightbox: undefined,
    };
  },

  addAttributes() {
    return {
      ...this.parent?.(),
      // Text-wrap layout, stored in the Markdown title (`"right 50%"`).
      align: {
        default: "center",
        parseHTML: (el) => {
          const v = el.getAttribute("data-align");
          return v === "left" || v === "right" ? v : "center";
        },
        renderHTML: (attrs) =>
          attrs.align === "left" || attrs.align === "right"
            ? { "data-align": String(attrs.align) }
            : {},
      },
      // Percent of the text column; `null` keeps the natural size.
      width: {
        default: null,
        parseHTML: (el) => {
          const n = Number(el.getAttribute("data-width"));
          return Number.isFinite(n) && n > 0 ? n : null;
        },
        renderHTML: (attrs) => {
          const n = Number(attrs.width);
          if (!Number.isFinite(n) || n <= 0) return {};
          return { "data-width": String(n), style: `--quiet-image-width: ${n}%` };
        },
      },
      height: { default: null, renderHTML: () => ({}) },
      canonicalSrc: {
        default: null,
        parseHTML: (el) => el.getAttribute("data-canonical-src"),
        renderHTML: (attrs) =>
          attrs.canonicalSrc
            ? { "data-canonical-src": String(attrs.canonicalSrc) }
            : {},
      },
    };
  },
});
