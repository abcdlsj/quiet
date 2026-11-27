import type { PastedFileAsset } from "@quiet/editor-canvas";
import { api } from "../api";

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|svg|avif|bmp|tiff?|ico)$/i;

export function isImageFile(file: File): boolean {
  return file.type.startsWith("image/") || IMAGE_EXT_RE.test(file.name);
}

export function isTiffFile(file: File): boolean {
  return file.type === "image/tiff" || /\.tiff?$/i.test(file.name);
}

export function inferImageExt(file: File): string {
  const fromName = file.name.split(".").pop()?.toLowerCase();
  if (fromName && /^(png|jpe?g|webp|gif|svg|avif|bmp|tiff?)$/.test(fromName)) {
    return fromName === "jpeg" ? "jpg" : fromName;
  }
  switch (file.type) {
    case "image/png":
      return "png";
    case "image/jpeg":
      return "jpg";
    case "image/webp":
      return "webp";
    case "image/gif":
      return "gif";
    case "image/svg+xml":
      return "svg";
    case "image/avif":
      return "avif";
    case "image/tiff":
      return "tiff";
    default:
      return "png";
  }
}

export function extractClipboardImageFiles(data: DataTransfer | null | undefined): File[] {
  if (!data) return [];
  const files: File[] = [];
  const seen = new Set<string>();
  const push = (f: File | null) => {
    if (!f || !isImageFile(f)) return;
    const key = `${f.name}:${f.size}:${f.type}`;
    if (seen.has(key)) return;
    seen.add(key);
    files.push(f);
  };
  for (const item of Array.from(data.items ?? [])) {
    if (item.kind === "file") {
      push(item.getAsFile());
    }
  }
  for (const file of Array.from(data.files ?? [])) {
    push(file);
  }
  return files;
}

/**
 * Inserts Markdown image syntax for one or more canonical asset paths into a
 * plain `<textarea>` value at `[selectionStart, selectionEnd]`.
 */
export function spliceMarkdownImages(
  value: string,
  selectionStart: number,
  selectionEnd: number,
  relPaths: string[]
): { nextValue: string; nextCaret: number } {
  const start = Math.max(0, Math.min(selectionStart, value.length));
  const end = Math.max(start, Math.min(selectionEnd, value.length));
  const before = value.slice(0, start);
  const after = value.slice(end);
  const block = relPaths.map((p) => `![](${p})`).join("\n");
  const prefix = before.length > 0 && !before.endsWith("\n") ? "\n" : "";
  const suffix = after.length > 0 && !after.startsWith("\n") ? "\n" : "";
  const inserted = `${prefix}${block}${suffix}`;
  return {
    nextValue: `${before}${inserted}${after}`,
    nextCaret: before.length + inserted.length,
  };
}

/**
 * Reads an image from the native OS clipboard and saves it into `assets/`.
 * Returns the canonical `assets/<shard>/<hash>.png` path, or `null` when the
 * clipboard does not contain an image.
 */
export async function readNativeClipboardImage(): Promise<string | null> {
  const res = await api.pasteClipboardImage();
  return res?.rel_path ?? null;
}

/**
 * Reads files from the native OS clipboard (e.g. macOS Finder Cmd+C) and saves
 * them into `assets/`. Returns an empty list if no file URLs are on the clipboard.
 */
export async function readNativeClipboardFiles(): Promise<PastedFileAsset[]> {
  const items = await api.pasteClipboardFiles();
  return items.map((item) => ({
    relPath: item.rel_path,
    name: item.name,
    byteSize: item.byte_size,
    ext: item.ext,
    isImage: item.is_image,
  }));
}

/** Uploads any binary image or attachment file into workspace `assets/`. */
export async function uploadWorkspaceAsset(bytes: Uint8Array, ext: string): Promise<string> {
  const res = await api.uploadImageAsset(bytes, ext);
  return res.rel_path;
}

/** Opens a stored workspace attachment (`assets/...`) in the OS default app or Finder. */
export function openWorkspaceAttachment(relPath: string, reveal = false): void {
  void api.openAssetFile(relPath, reveal).catch((err) => {
    console.error("Failed to open attachment:", err);
  });
}

/**
 * Handles a `paste` event on a plain-text Markdown `<textarea>` (e.g. Quick Capture).
 * Returns `true` synchronously when an image paste is claimed and handled asynchronously.
 */
export function handleTextareaImagePaste(
  evt: { clipboardData: DataTransfer | null; preventDefault: () => void },
  onUploaded: (relPaths: string[]) => void,
  onUploadingChange?: (uploading: boolean) => void
): boolean {
  const imageFiles = extractClipboardImageFiles(evt.clipboardData);

  if (imageFiles.length > 0) {
    evt.preventDefault();
    onUploadingChange?.(true);
    const work = imageFiles.every(isTiffFile)
      ? readNativeClipboardImage().then((p) => (p ? [p] : []))
      : Promise.all(
          imageFiles.map(async (file) => {
            const bytes = new Uint8Array(await file.arrayBuffer());
            const res = await api.uploadImageAsset(bytes, inferImageExt(file));
            return res.rel_path;
          })
        );
    void work
      .then((paths) => {
        if (paths.length > 0) onUploaded(paths);
      })
      .catch((err) => {
        console.error("Failed to paste image into textarea:", err);
      })
      .finally(() => {
        onUploadingChange?.(false);
      });
    return true;
  }

  const plainText = evt.clipboardData?.getData("text/plain") ?? "";
  const htmlText = evt.clipboardData?.getData("text/html") ?? "";
  const hasOnlyImageHtml = Boolean(htmlText) && /<img\b/i.test(htmlText);
  if (!plainText && (!htmlText || hasOnlyImageHtml)) {
    evt.preventDefault();
    onUploadingChange?.(true);
    void readNativeClipboardImage()
      .then((relPath) => {
        if (relPath) onUploaded([relPath]);
      })
      .catch((err) => {
        console.error("Failed to read clipboard image:", err);
      })
      .finally(() => {
        onUploadingChange?.(false);
      });
    return true;
  }

  return false;
}
