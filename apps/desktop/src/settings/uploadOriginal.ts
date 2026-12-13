/**
 * Setting to preserve original image resolution and quality when pasting or
 * dropping photos into Quiet instead of resizing/re-encoding to compact JPEG.
 */
export const UPLOAD_ORIGINAL_IMAGES_STORAGE_KEY = "quiet.uploadOriginalImages";
export const DEFAULT_UPLOAD_ORIGINAL_IMAGES = false;

type StorageLike = Pick<Storage, "getItem" | "setItem">;

export function loadUploadOriginalImages(
  storage: StorageLike = window.localStorage
): boolean {
  try {
    const raw = storage.getItem(UPLOAD_ORIGINAL_IMAGES_STORAGE_KEY);
    if (raw === "true") return true;
    if (raw === "false") return false;
    return DEFAULT_UPLOAD_ORIGINAL_IMAGES;
  } catch {
    return DEFAULT_UPLOAD_ORIGINAL_IMAGES;
  }
}

export function saveUploadOriginalImages(
  enabled: boolean,
  storage: StorageLike = window.localStorage
): void {
  try {
    storage.setItem(UPLOAD_ORIGINAL_IMAGES_STORAGE_KEY, enabled ? "true" : "false");
  } catch {
    // Ignore storage errors in private mode.
  }
}
