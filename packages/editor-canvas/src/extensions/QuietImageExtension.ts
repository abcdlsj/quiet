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
