import { describe, expect, it } from "vitest";
import { buildStandaloneHtml } from "./exportDocument";

describe("buildStandaloneHtml", () => {
  it("preserves rendered Mermaid SVGs and KaTeX blocks while stripping editor chrome", async () => {
    const root = document.createElement("div");
    root.className = "quiet-prosemirror";
    root.setAttribute("contenteditable", "true");
    root.innerHTML = `
      <p>Intro paragraph</p>
      <div class="quiet-mermaid-card" data-quiet-mermaid="true">
        <div class="quiet-mermaid-toolbar"><button>Code</button></div>
        <div class="quiet-mermaid-editor"><textarea>graph TD; A-->B;</textarea></div>
        <div class="quiet-mermaid-canvas">
          <div class="quiet-mermaid-svg">
            <svg viewBox="0 0 100 40"><rect width="100" height="40" /></svg>
          </div>
        </div>
      </div>
      <div class="quiet-math-block" data-quiet-math="block">
        <div class="quiet-math-toolbar"><button>LaTeX</button></div>
        <div class="quiet-math-display">
          <div class="quiet-math-katex"><span class="katex">E=mc^2</span></div>
        </div>
      </div>
    `;

    const html = await buildStandaloneHtml({
      title: "Architecture & Math",
      contentRoot: root,
    });

    expect(html).toContain("<title>Architecture &amp; Math</title>");
    expect(html).toContain('<svg viewBox="0 0 100 40">');
    expect(html).toContain('<span class="katex">E=mc^2</span>');
    expect(html).not.toContain("quiet-mermaid-toolbar");
    expect(html).not.toContain("quiet-mermaid-editor");
    expect(html).not.toContain("quiet-math-toolbar");
    expect(html).not.toContain('contenteditable="true"');
  });
});
