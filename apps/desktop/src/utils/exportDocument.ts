import { api } from "../api";

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function sanitizeFilename(title: string): string {
  const cleaned = title
    .trim()
    .replace(/[\\/:*?"<>|\r\n]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  return cleaned || "untitled";
}

function collectDocumentStyles(): string {
  const chunks: string[] = [];
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      const rules = sheet.cssRules;
      if (!rules) continue;
      for (const rule of Array.from(rules)) {
        chunks.push(rule.cssText);
      }
    } catch {
      // Cross-origin or inaccessible stylesheet — skip safely.
    }
  }
  return chunks.join("\n");
}

async function inlineImages(root: HTMLElement): Promise<void> {
  const imgs = Array.from(root.querySelectorAll("img"));
  await Promise.all(
    imgs.map(async (img) => {
      const src = img.getAttribute("src") ?? "";
      if (!src || src.startsWith("data:") || src.startsWith("http://") || src.startsWith("https://")) {
        // Inline local quiet-asset://, http://quiet-asset.localhost/, blob:, or relative assets.
        if (!src.startsWith("http://quiet-asset.localhost/")) {
          return;
        }
      }
      try {
        const resp = await fetch(src);
        if (!resp.ok) return;
        const blob = await resp.blob();
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result ?? ""));
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(blob);
        });
        if (dataUrl) {
          img.setAttribute("src", dataUrl);
        }
      } catch {
        // Keep original src if fetch fails (e.g. unit test environment).
      }
    })
  );
}

const STRIP_SELECTORS = [
  ".quiet-mermaid-toolbar",
  ".quiet-mermaid-editor",
  ".quiet-mermaid-lightbox",
  ".quiet-math-toolbar",
  ".quiet-math-editor",
  ".quiet-view-copy-btn",
  ".quiet-bubble-menu",
  ".quiet-inline-menu",
  ".quiet-link-pill",
  ".quiet-attachment-actions",
].join(",");

/**
 * Builds a standalone, offline-readable HTML document from a live rendered
 * Quiet editor container. Preserves rendered Mermaid SVGs, KaTeX equations,
 * Callouts, syntax-highlighted code blocks, tables, and inlined local images.
 */
export async function buildStandaloneHtml(options: {
  title: string;
  contentRoot: HTMLElement;
}): Promise<string> {
  const { title, contentRoot } = options;
  const clone = contentRoot.cloneNode(true) as HTMLElement;

  // Strip interactive editor chrome so the exported file is pure reading HTML.
  for (const el of Array.from(clone.querySelectorAll(STRIP_SELECTORS))) {
    el.remove();
  }
  for (const el of Array.from(clone.querySelectorAll("[contenteditable]"))) {
    el.removeAttribute("contenteditable");
  }
  for (const el of Array.from(clone.querySelectorAll("[draggable]"))) {
    el.removeAttribute("draggable");
  }

  await inlineImages(clone);

  const theme = document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
  const styles = collectDocumentStyles();

  return `<!DOCTYPE html>
<html lang="en" data-theme="${theme}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title || "Untitled")}</title>
  <style>
${styles}
    html, body {
      margin: 0;
      padding: 0;
      height: auto !important;
      overflow: auto !important;
      background: var(--bg-canvas);
      color: var(--ink-primary);
      font-family: var(--font-content, var(--font-sans));
      -webkit-font-smoothing: antialiased;
    }
    .quiet-export-shell {
      max-width: 720px;
      margin: 0 auto;
      padding: 56px 28px 96px;
    }
    .quiet-export-title {
      margin: 0 0 28px;
      font-size: var(--text-doc-title, 30px);
      line-height: 1.25;
      font-weight: 700;
      letter-spacing: -0.02em;
      color: var(--ink-primary);
    }
    .quiet-prosemirror {
      min-height: 0 !important;
    }
    @media print {
      html, body {
        background: #ffffff !important;
        color: #1f1e1b !important;
      }
      .quiet-export-shell {
        max-width: none;
        padding: 0;
      }
      .quiet-mermaid-card,
      .quiet-math-block,
      .quiet-callout,
      pre {
        break-inside: avoid;
      }
    }
  </style>
</head>
<body>
  <article class="quiet-export-shell">
    <h1 class="quiet-export-title">${escapeHtml(title || "Untitled")}</h1>
    <div class="quiet-editor-root quiet-editor-root--readonly">
      ${clone.innerHTML}
    </div>
  </article>
</body>
</html>
`;
}

function downloadInBrowser(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function exportDocumentAsHtml(options: {
  title: string;
  contentRoot: HTMLElement | null;
}): Promise<string | null> {
  if (!options.contentRoot) return null;
  const html = await buildStandaloneHtml({
    title: options.title,
    contentRoot: options.contentRoot,
  });
  const stem = sanitizeFilename(options.title);
  try {
    return await api.saveExportFile(stem, "html", html);
  } catch {
    downloadInBrowser(`${stem}.html`, html, "text/html;charset=utf-8");
    return `${stem}.html`;
  }
}

export async function exportDocumentAsMarkdown(options: {
  title: string;
  markdown: string;
}): Promise<string | null> {
  const stem = sanitizeFilename(options.title);
  try {
    return await api.saveExportFile(stem, "md", options.markdown);
  } catch {
    downloadInBrowser(`${stem}.md`, options.markdown, "text/markdown;charset=utf-8");
    return `${stem}.md`;
  }
}

export function printDocument(): void {
  window.print();
}
