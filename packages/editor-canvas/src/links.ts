/** URL schemes Quiet hands to the system (browser / mail client). */
const OPENABLE_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);

/**
 * Returns the normalized URL when `href` is an absolute http(s) or mailto URL,
 * otherwise `null` (relative paths, `javascript:`, `data:`, `file:`, ...).
 * Uses the WHATWG parser, so obfuscations like `java\tscript:` or leading
 * spaces resolve to their real scheme before the check.
 */
export function toOpenableUrl(href: string | null | undefined): string | null {
  if (!href) return null;
  let url: URL;
  try {
    url = new URL(href.trim());
  } catch {
    return null;
  }
  if (!OPENABLE_PROTOCOLS.has(url.protocol)) return null;
  if (url.protocol !== "mailto:" && !url.hostname) return null;
  return url.href;
}

export function isOpenableUrl(href: string | null | undefined): boolean {
  return toOpenableUrl(href) !== null;
}

/**
 * Returns `true` when `href` is a local/workspace Markdown link (e.g.
 * `pages/Archive/Shopee.md`, `./subpage.md`, `Notes.markdown#section`),
 * rejecting anchors and all explicit URI schemes (`http:`, `javascript:`, ...).
 */
export function isInternalMarkdownHref(href: string | null | undefined): boolean {
  if (!href) return false;
  const trimmed = href.trim();
  if (!trimmed || trimmed.startsWith("#")) return false;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) return false;
  const pathPart = trimmed.split("#")[0].split("?")[0].trim().toLowerCase();
  return pathPart.endsWith(".md") || pathPart.endsWith(".markdown");
}

/** null means a regular link. An invalid Quiet id must never fall back to a namesake. */
export function noteLinkId(href: string): string | null {
  if (!isInternalMarkdownHref(href)) return null;
  const fragment = href.indexOf("#quiet=");
  if (fragment < 0) return null;
  try {
    return decodeURIComponent(href.slice(fragment + 7));
  } catch {
    return "";
  }
}

/** `true` on macOS (Cmd is the link modifier there, Ctrl elsewhere). */
export function isMacPlatform(nav: Pick<Navigator, "platform" | "userAgent"> | undefined =
  typeof navigator === "undefined" ? undefined : navigator): boolean {
  if (!nav) return false;
  return /Mac|iPhone|iPad|iPod/i.test(nav.platform || nav.userAgent || "");
}

type ModifierState = Pick<MouseEvent, "metaKey" | "ctrlKey">;

/** Cmd (macOS) or Ctrl (Windows/Linux) is held: the "open link" gesture. */
export function hasLinkModifier(event: ModifierState, mac: boolean = isMacPlatform()): boolean {
  return mac ? event.metaKey : event.ctrlKey;
}

/** The key whose press/release arms link opening (`KeyboardEvent.key`). */
export function linkModifierKey(mac: boolean = isMacPlatform()): "Meta" | "Control" {
  return mac ? "Meta" : "Control";
}

/** Short hint shown in the link status pill ("⌘-click to open"). */
export function linkOpenHint(mac: boolean = isMacPlatform()): string {
  return mac ? "⌘-click to open" : "Ctrl+click to open";
}
