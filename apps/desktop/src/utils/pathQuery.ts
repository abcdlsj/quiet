import type { PageTreeNode } from "../types";

const MARKDOWN_EXT = /\.(md|markdown)$/i;
const WINDOWS_DRIVE_PATH = /^[a-zA-Z]:[\\/]/;

/**
 * Strips Windows extended-length verbatim path prefixes (`\\?\C:\...` -> `C:\...`,
 * `\\?\UNC\server\share` -> `\\server\share`). Leaves POSIX and normal paths untouched.
 */
export function stripWindowsVerbatimPrefix(path: string): string {
  if (path.startsWith("\\\\?\\UNC\\")) {
    return `\\\\${path.slice("\\\\?\\UNC\\".length)}`;
  }
  if (path.startsWith("\\\\?\\")) {
    const rest = path.slice("\\\\?\\".length);
    if (/^[a-zA-Z]:/.test(rest)) {
      return rest;
    }
  }
  return path;
}

/** Splits a POSIX or Windows path into non-empty path segments. */
export function splitPathSegments(path: string): string[] {
  return stripWindowsVerbatimPrefix(path).split(/[\\/]+/).filter(Boolean);
}

/** True when a Cmd+K query should be treated as a filesystem path. */
export function looksLikeFilePath(query: string): boolean {
  const q = query.trim();
  return (
    q.startsWith("/") ||
    q.startsWith("~") ||
    q.startsWith("./") ||
    q.startsWith("../") ||
    q.startsWith(".\\") ||
    q.startsWith("..\\") ||
    q.startsWith("\\\\") ||
    WINDOWS_DRIVE_PATH.test(q) ||
    MARKDOWN_EXT.test(q)
  );
}

/** True when the query names a Markdown file explicitly (ends with .md / .markdown). */
export function endsWithMarkdownExt(query: string): boolean {
  return MARKDOWN_EXT.test(query.trim());
}

export interface PagePathMatch {
  node: PageTreeNode;
}

/**
 * Matches workspace-relative page paths such as `pages/novel/ch1` (with or
 * without `.md`; the `pages/` prefix is optional) against the page tree, by
 * case-insensitive prefix. Only applies to queries containing `/` or ending
 * with `.md` that are not absolute / home / dot-relative paths.
 */
export function matchPagePaths(
  tree: PageTreeNode[],
  query: string,
  limit = 8
): PagePathMatch[] {
  const q = query.trim();
  if (
    !q ||
    q.startsWith("/") ||
    q.startsWith("~") ||
    q.startsWith(".") ||
    q.startsWith("\\\\") ||
    WINDOWS_DRIVE_PATH.test(q)
  ) {
    return [];
  }
  if (!q.includes("/") && !MARKDOWN_EXT.test(q)) return [];

  const needle = q.replace(MARKDOWN_EXT, "").toLowerCase();
  const candidates = [needle];
  if (!needle.startsWith("pages/") && !needle.startsWith("thread/")) {
    candidates.push(`pages/${needle}`);
  }

  const out: PagePathMatch[] = [];
  const visit = (nodes: PageTreeNode[]) => {
    for (const node of nodes) {
      if (out.length >= limit) return;
      const rel = node.rel_path.replace(MARKDOWN_EXT, "").toLowerCase();
      if (candidates.some((c) => rel.startsWith(c))) out.push({ node });
      visit(node.children);
    }
  };
  visit(tree);
  return out;
}

/** Last path segment (directory names keep no trailing slash; supports POSIX and Windows). */
export function baseName(path: string): string {
  const cleaned = stripWindowsVerbatimPrefix(path);
  const trimmed = cleaned.replace(/[\\/]+$/, "");
  const idx = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  return idx >= 0 ? trimmed.slice(idx + 1) : trimmed;
}
