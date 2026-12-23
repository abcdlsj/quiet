import { describe, expect, it } from "vitest";
import {
  joinLeadingHeading,
  matchCalloutMarker,
  markdownToTiptap,
  mergeExternalViewUpdates,
  splitLeadingHeading,
  tiptapToMarkdown,
} from "./markdown";

const FIXTURES: Array<{ name: string; markdown: string }> = [
  {
    name: "headings and inline marks",
    markdown: `# Eclipse Observatory

## Chapter Notes

Lin Ce reviewed **orbital logs**, *shadow drift*, ~~old theory~~, ==key clue==, and \`telemetry.rs\` via [Archive](https://quiet.local).

### Subheading
`,
  },
  {
    name: "nested lists and task lists",
    markdown: `- Top bullet
  - Nested bullet A
  - Nested bullet B
- Second bullet

1. First step
2. Second step

- [ ] Review chapter outline
- [x] Export SQLite FTS5 index
`,
  },
  {
    name: "blockquote, code block, horizontal rule",
    markdown: `> Silence is not emptiness; it is breathing room for thought.

\`\`\`rust
fn main() {
    println!("quiet");
}
\`\`\`

---
`,
  },
  {
    name: "GFM table with inline code",
    markdown: `| Module | Responsibility | Target |
| --- | --- | --- |
| \`quiet-core\` | SQLite FTS5 & watcher | < 5ms |
| \`editor-canvas\` | Tiptap v3 WYSIWYG | 120Hz |
`,
  },
  {
    name: "canonical asset images mapped through runtime resolver",
    markdown: `Visual reference below:

![Observatory Map](assets/7f/7f83b1657ff1fc53b92dc18148a1d65dfc2d4b1fa3d677284addd200126d9069.png)
`,
  },
  {
    name: "Agent-written Markdown with declarative view block",
    markdown: `# 日食之影：角色总览

人类手写的第一段说明文字，不能被外部 Agent 破坏。

\`\`\`view
id: character-status
title: Core Character Status
layout: table
updated_by: agent
columns:
  - key: name
    label: Character
    type: text
    width: 140
  - key: faction
    label: Faction
    type: badge
  - key: mentions
    label: Mentions
    type: number
rows:
  - name: 林测
    faction:
      text: Observatory
      color: blue
    mentions: 148
  - name: 周烬
    faction:
      text: Old Council
      color: amber
    mentions: 63
\`\`\`

人类手写的收尾段落。
`,
  },
  {
    name: "GitHub-style callouts (all five kinds, multi-paragraph, lower-case marker)",
    markdown: `> [!NOTE]
> Useful information that users should know.

> [!TIP]
> Helpful advice with **bold** and a [link](https://github.com).

> [!IMPORTANT]
> Key information.
>
> - first point
> - second point

> [!WARNING]
> Urgent info
> on two lines.

> [!caution]
> Lower-case markers stay lower-case.

> [!NOTE]

> Plain quote stays a blockquote.
`,
  },
];

describe("clean Markdown <-> Tiptap round-trip serializer", () => {
  for (const fixture of FIXTURES) {
    it(`round-trips cleanly: ${fixture.name}`, () => {
      const resolveUrl = (src: string) =>
        src.startsWith("assets/")
          ? `quiet-asset://localhost/${src.slice("assets/".length)}`
          : src;

      const doc = markdownToTiptap(fixture.markdown, resolveUrl);
      const serialized = tiptapToMarkdown(doc);

      // Must never leak raw HTML tags
      expect(serialized).not.toMatch(/<\/?(p|div|span|strong|em|table|tr|td|img)[\s>]/i);
      expect(serialized).toBe(fixture.markdown);

      // Second pass must be strictly idempotent
      const secondPass = tiptapToMarkdown(markdownToTiptap(serialized, resolveUrl));
      expect(secondPass).toBe(serialized);
    });
  }

  it("normalizes Windows WebView2 http://quiet-asset.localhost/ image URLs back to assets/", () => {
    const doc = markdownToTiptap("![demo](assets/ab/cd.png)\n", (src) =>
      src.startsWith("assets/")
        ? `http://quiet-asset.localhost/${src.slice("assets/".length)}`
        : src
    );
    expect(tiptapToMarkdown(doc)).toBe("![demo](assets/ab/cd.png)\n");
  });
});

describe("mergeExternalViewUpdates", () => {
  it("merges CLI-updated view blocks without clobbering unsaved local prose", () => {
    const base = `# Cast\n\nInitial intro.\n\n\`\`\`view\nid: cast\ntitle: Old\nrows: []\n\`\`\`\n`;
    const local = `# Cast\n\nInitial intro plus unsaved human draft!\n\n\`\`\`view\nid: cast\ntitle: Old\nrows: []\n\`\`\`\n`;
    const external = `# Cast\n\nInitial intro.\n\n\`\`\`view\nid: cast\ntitle: Updated by Agent\nrows:\n  - name: Lin Ce\n\`\`\`\n`;

    const merged = mergeExternalViewUpdates(base, local, external);
    expect(merged).not.toBeNull();
    expect(merged).toContain("Initial intro plus unsaved human draft!");
    expect(merged).toContain("title: Updated by Agent");
    expect(merged).not.toContain("title: Old");
  });

  it("returns null if external prose also diverged from base", () => {
    const base = "# Doc\n\nBase line.\n";
    const local = "# Doc\n\nHuman line.\n";
    const external = "# Doc\n\nDifferent external prose.\n";
    expect(mergeExternalViewUpdates(base, local, external)).toBeNull();
  });
});

describe("GitHub-style callouts", () => {
  it("parses `> [!KIND]` blockquotes into callout nodes with their kind", () => {
    const doc = markdownToTiptap(
      "> [!TIP]\n> Use the CLI.\n\n> [!WARNING]\n> Careful.\n\n> Just a quote.\n"
    );
    const blocks = doc.content ?? [];
    expect(blocks.map((b) => b.type)).toEqual(["callout", "callout", "blockquote"]);
    expect(blocks[0].attrs).toEqual({ kind: "tip", marker: "TIP" });
    expect(blocks[0].content?.[0]).toEqual({
      type: "paragraph",
      content: [{ type: "text", text: "Use the CLI." }],
    });
    expect(blocks[1].attrs?.kind).toBe("warning");
  });

  it("only treats a lone, known marker on the first quote line as a callout", () => {
    const types = (md: string) => (markdownToTiptap(md).content ?? []).map((b) => b.type);
    expect(types("> [!NOTE] inline text\n")).toEqual(["blockquote"]);
    expect(types("> [!DANGER]\n> Unknown kind.\n")).toEqual(["blockquote"]);
    expect(types("> Intro\n> [!NOTE]\n")).toEqual(["blockquote"]);
    expect(types(">   [!Note]  \n> Mixed case.\n")).toEqual(["callout"]);
  });

  it("serializes edited callouts back to GitHub syntax", () => {
    const md = tiptapToMarkdown({
      type: "doc",
      content: [
        {
          type: "callout",
          attrs: { kind: "important", marker: "" },
          content: [
            { type: "paragraph", content: [{ type: "text", text: "First." }] },
            { type: "paragraph", content: [{ type: "text", text: "Second." }] },
          ],
        },
        { type: "callout", attrs: { kind: "bogus" }, content: [{ type: "paragraph" }] },
      ],
    });
    expect(md).toBe("> [!IMPORTANT]\n> First.\n>\n> Second.\n\n> [!NOTE]\n");
  });

  it("matchCalloutMarker accepts the GitHub set case-insensitively", () => {
    expect(matchCalloutMarker("[!CAUTION]")).toEqual({ kind: "caution", marker: "CAUTION" });
    expect(matchCalloutMarker(" [!tip] ")).toEqual({ kind: "tip", marker: "tip" });
    expect(matchCalloutMarker("[!INFO]")).toBeNull();
    expect(matchCalloutMarker("[NOTE]")).toBeNull();
    expect(matchCalloutMarker(undefined)).toBeNull();
  });

  it("round-trips standalone workspace file attachments cleanly", () => {
    const md = [
      "See the attached report:",
      "",
      '[Q4 Report.pdf](assets/7f/abcd1234.pdf "1.2 MB")',
      "",
      "[notes.zip](assets/9a/ef567890.zip)",
      "",
    ].join("\n");

    const doc = markdownToTiptap(md);
    const blocks = doc.content ?? [];
    expect(blocks.map((b) => b.type)).toEqual(["paragraph", "attachment", "attachment"]);
    expect(blocks[1].attrs).toEqual({
      src: "assets/7f/abcd1234.pdf",
      name: "Q4 Report.pdf",
      size: "1.2 MB",
      ext: "pdf",
    });
    expect(blocks[2].attrs).toEqual({
      src: "assets/9a/ef567890.zip",
      name: "notes.zip",
      size: "",
      ext: "zip",
    });

    expect(tiptapToMarkdown(doc)).toBe(md);
  });

  it("splits and reattaches a leading ATX H1 without affecting H2, hashtags, or mid-doc H1s", () => {
    expect(splitLeadingHeading("# My Title\n\nParagraph 1.\n")).toEqual({
      heading: "# My Title",
      body: "Paragraph 1.\n",
    });

    // Leading blank lines and CRLF are normalized cleanly.
    expect(splitLeadingHeading("\r\n\r\n# Title **Bold**\r\n\r\nBody.\r\n")).toEqual({
      heading: "# Title **Bold**",
      body: "Body.\n",
    });

    // H1-only document (such as a newly created page) yields an empty body.
    expect(splitLeadingHeading("# Untitled\n\n")).toEqual({
      heading: "# Untitled",
      body: "",
    });

    // Only the first H1 is split when multiple H1s exist.
    expect(splitLeadingHeading("# Doc Title\n\n# Part 1\n\nText.\n")).toEqual({
      heading: "# Doc Title",
      body: "# Part 1\n\nText.\n",
    });

    // H2+, #hashtags without whitespace, and mid-document H1s are left untouched.
    expect(splitLeadingHeading("## Section\n\nBody.\n")).toEqual({
      heading: null,
      body: "## Section\n\nBody.\n",
    });
    expect(splitLeadingHeading("#tag inline text\n")).toEqual({
      heading: null,
      body: "#tag inline text\n",
    });
    expect(splitLeadingHeading("Intro.\n\n# Later H1\n")).toEqual({
      heading: null,
      body: "Intro.\n\n# Later H1\n",
    });

    // Reattachment preserves canonical Markdown formatting.
    expect(joinLeadingHeading("# My Title", "Paragraph 1.\n")).toBe("# My Title\n\nParagraph 1.\n");
    expect(joinLeadingHeading("# Untitled", "")).toBe("# Untitled\n");
    expect(joinLeadingHeading(null, "Body.\n")).toBe("Body.\n");
  });
});

describe("nested inline marks", () => {
  it("parses and round-trips bold links like `[**label**](url)`", () => {
    const md =
      "- **1-Bit 基础图标（免费 / 极低成本）**：[**1-Bit Pack (Kenney)**](https://kenney-assets.itch.io/1-bit-pack)（CC0 免费，1,000+ 精灵）、[**1-Bit Pixel Art RPG Icons (Snoblin)**](https://snoblin.itch.io/1-bit-icons)。\n";

    const doc = markdownToTiptap(md);
    const para = doc.content?.[0]?.content?.[0]?.content?.[0];
    const inline = para?.content ?? [];

    const kenney = inline.find((n) => n.text === "1-Bit Pack (Kenney)");
    expect(kenney).toEqual({
      type: "text",
      text: "1-Bit Pack (Kenney)",
      marks: [
        { type: "link", attrs: { href: "https://kenney-assets.itch.io/1-bit-pack" } },
        { type: "bold" },
      ],
    });

    const snoblin = inline.find((n) => n.text === "1-Bit Pixel Art RPG Icons (Snoblin)");
    expect(snoblin).toEqual({
      type: "text",
      text: "1-Bit Pixel Art RPG Icons (Snoblin)",
      marks: [
        { type: "link", attrs: { href: "https://snoblin.itch.io/1-bit-icons" } },
        { type: "bold" },
      ],
    });

    // No raw `**` should remain in parsed text nodes.
    expect(inline.every((n) => !(n.text ?? "").includes("**"))).toBe(true);
    expect(tiptapToMarkdown(doc)).toBe(md);
  });

  it("parses bold wrapping a link (`**[label](url)**`) into combined bold + link marks", () => {
    const doc = markdownToTiptap("**[1-Bit Pack (Kenney)](https://kenney-assets.itch.io/1-bit-pack)**\n");
    const inline = doc.content?.[0]?.content ?? [];

    expect(inline).toEqual([
      {
        type: "text",
        text: "1-Bit Pack (Kenney)",
        marks: [
          { type: "bold" },
          { type: "link", attrs: { href: "https://kenney-assets.itch.io/1-bit-pack" } },
        ],
      },
    ]);

    const serialized = tiptapToMarkdown(doc);
    expect(serialized).toBe("[**1-Bit Pack (Kenney)**](https://kenney-assets.itch.io/1-bit-pack)\n");
    expect(tiptapToMarkdown(markdownToTiptap(serialized))).toBe(serialized);
  });

  it("round-trips nested formatting combinations cleanly", () => {
    const cases = [
      "[See **bold** and *italic* here](https://example.com)\n",
      "**Check [docs](https://example.com) now**\n",
      "**[docs](https://example.com) and more**\n",
      "[**docs** and more](https://example.com)\n",
      "[`pixelfx`](https://github.com/patch-gg/pixelfx)\n",
      "**bold `code` bold**\n",
      "***bold italic***\n",
      "**bold *italic* bold**\n",
      "*italic **bold** italic*\n",
      "**bold *italic***\n",
      "*italic **bold***\n",
      "***italic* bold**\n",
      "***bold** italic*\n",
      "[~~**deprecated**~~](https://example.com)\n",
      "[==**important**==](https://example.com)\n",
      "[Angle](<https://example.com/a(b)>)\n",
    ];

    for (const md of cases) {
      const doc = markdownToTiptap(md);
      const serialized = tiptapToMarkdown(doc);
      expect(serialized).toBe(md);
      expect(tiptapToMarkdown(markdownToTiptap(serialized))).toBe(serialized);
    }

    // Outer strike / highlight wrapping a bold link normalize to canonical link-outermost form
    expect(tiptapToMarkdown(markdownToTiptap("~~[**deprecated**](https://example.com)~~\n"))).toBe(
      "[~~**deprecated**~~](https://example.com)\n"
    );
    expect(tiptapToMarkdown(markdownToTiptap("==[**important**](https://example.com)==\n"))).toBe(
      "[==**important**==](https://example.com)\n"
    );
  });

  it("handles balanced parens in URLs, math asterisks, and unclosed delimiters safely", () => {
    const wikiDoc = markdownToTiptap(
      "[**Rust**](https://en.wikipedia.org/wiki/Rust_(programming_language))\n"
    );
    expect(wikiDoc.content?.[0]?.content).toEqual([
      {
        type: "text",
        text: "Rust",
        marks: [
          {
            type: "link",
            attrs: { href: "https://en.wikipedia.org/wiki/Rust_(programming_language)" },
          },
          { type: "bold" },
        ],
      },
    ]);

    const mathDoc = markdownToTiptap("2 * 3 * 4 and **2 * 3 = 6**\n");
    expect(mathDoc.content?.[0]?.content).toEqual([
      { type: "text", text: "2 * 3 * 4 and " },
      { type: "text", text: "2 * 3 = 6", marks: [{ type: "bold" }] },
    ]);

    const unclosedDoc = markdownToTiptap("a ** unclosed [**link**](https://example.com) and ****\n");
    expect(unclosedDoc.content?.[0]?.content).toEqual([
      { type: "text", text: "a ** unclosed " },
      {
        type: "text",
        text: "link",
        marks: [{ type: "link", attrs: { href: "https://example.com" } }, { type: "bold" }],
      },
      { type: "text", text: " and ****" },
    ]);
  });

  it("unescapes CommonMark backslash-escaped ASCII punctuation outside code", () => {
    const doc = markdownToTiptap(
      [
        "# **1\\. 产品定位与核心设计红线**",
        "",
        "项目正式名称（下文统一以 \\<app-name\\> 代称），TypeScript \\+ Rust。",
        "",
        "Literal \\*not italic\\*, \\*\\*not bold\\*\\*, \\`not code\\`, \\[not link\\](https://example.com).",
        "",
        "**foo\\*** and *foo \\* bar* and \\\\*italic* and [a \\[b\\] c](https://example.com/\\(1\\))",
        "",
        "Keep `\\<app-name\\>` and C:\\Users\\name and trailing\\",
      ].join("\n")
    );

    const blocks = doc.content ?? [];
    expect(blocks[0]).toEqual({
      type: "heading",
      attrs: { level: 1 },
      content: [{ type: "text", text: "1. 产品定位与核心设计红线", marks: [{ type: "bold" }] }],
    });
    expect(blocks[1]).toEqual({
      type: "paragraph",
      content: [{ type: "text", text: "项目正式名称（下文统一以 <app-name> 代称），TypeScript + Rust。" }],
    });
    expect(blocks[2]).toEqual({
      type: "paragraph",
      content: [
        {
          type: "text",
          text: "Literal *not italic*, **not bold**, `not code`, [not link](https://example.com).",
        },
      ],
    });
    expect(blocks[3]).toEqual({
      type: "paragraph",
      content: [
        { type: "text", text: "foo*", marks: [{ type: "bold" }] },
        { type: "text", text: " and " },
        { type: "text", text: "foo * bar", marks: [{ type: "italic" }] },
        { type: "text", text: " and \\" },
        { type: "text", text: "italic", marks: [{ type: "italic" }] },
        { type: "text", text: " and " },
        {
          type: "text",
          text: "a [b] c",
          marks: [{ type: "link", attrs: { href: "https://example.com/(1)" } }],
        },
      ],
    });
    expect(blocks[4]).toEqual({
      type: "paragraph",
      content: [
        { type: "text", text: "Keep " },
        { type: "text", text: "\\<app-name\\>", marks: [{ type: "code" }] },
        { type: "text", text: " and C:\\Users\\name and trailing\\" },
      ],
    });
  });

  it("round-trips multi-color highlights while preserving ==default==", () => {
    const md =
      'Default ==yellow==, <mark data-color="blue">blue note</mark>, and <mark data-color="rose">**bold rose**</mark>.\n';
    const doc = markdownToTiptap(md);
    const para = doc.content?.[0];
    expect(para?.content).toEqual([
      { type: "text", text: "Default " },
      { type: "text", text: "yellow", marks: [{ type: "highlight" }] },
      { type: "text", text: ", " },
      { type: "text", text: "blue note", marks: [{ type: "highlight", attrs: { color: "blue" } }] },
      { type: "text", text: ", and " },
      {
        type: "text",
        text: "bold rose",
        marks: [{ type: "highlight", attrs: { color: "rose" } }, { type: "bold" }],
      },
      { type: "text", text: "." },
    ]);
    expect(tiptapToMarkdown(doc)).toBe(md);
  });

  it("round-trips collapsible <details><summary> toggle blocks with nested content", () => {
    const md = [
      "Before toggle.",
      "",
      "<details>",
      "<summary>Expandable **summary**</summary>",
      "",
      "Inner paragraph.",
      "",
      "- First bullet",
      "- Second bullet",
      "",
      "</details>",
      "",
      "After toggle.",
      "",
    ].join("\n");

    const doc = markdownToTiptap(md);
    expect(doc.content?.map((n) => n.type)).toEqual(["paragraph", "toggleBlock", "paragraph"]);
    expect(tiptapToMarkdown(doc)).toBe(md);
  });

  it("round-trips inline @(YYYY-MM-DD [HH:mm] [!]) date & reminder tokens while preserving code spans", () => {
    const md = [
      "Meeting on @(2026-12-05) with alert @(2026-12-05 16:30 !) and literal `@(2026-12-06 !)`.",
      "",
      "- [ ] Follow up @(2026-12-07 !)",
      "- [x] Shipped @(2026-12-04 09:00 !)",
      "",
    ].join("\n");

    const doc = markdownToTiptap(md);
    const firstPara = doc.content?.[0]?.content ?? [];
    expect(firstPara).toEqual([
      { type: "text", text: "Meeting on " },
      { type: "mentionDate", attrs: { date: "2026-12-05", time: null, reminder: false } },
      { type: "text", text: " with alert " },
      { type: "mentionDate", attrs: { date: "2026-12-05", time: "16:30", reminder: true } },
      { type: "text", text: " and literal " },
      { type: "text", text: "@(2026-12-06 !)", marks: [{ type: "code" }] },
      { type: "text", text: "." },
    ]);
    expect(tiptapToMarkdown(doc)).toBe(md);
  });

  it("parses and round-trips [[Page]] and [[Page|Alias]] wiki-links without disturbing standard links or code", () => {
    const md = [
      "See [[页面名]], [[Archive/Shopee|虾皮]], [[pages/Notes.md]], and **[[Bold Page]]**.",
      "",
      "Standard [页面名](pages/页面名.md) stays standard; `[[Code]]`, \\[\\[Escaped]], [[]], and [[   ]] stay literal.",
      "",
    ].join("\n");

    const doc = markdownToTiptap(md);
    const firstPara = doc.content?.[0]?.content ?? [];
    expect(firstPara).toEqual([
      { type: "text", text: "See " },
      {
        type: "text",
        text: "页面名",
        marks: [{ type: "link", attrs: { href: "pages/页面名.md", wikiTarget: "页面名" } }],
      },
      { type: "text", text: ", " },
      {
        type: "text",
        text: "虾皮",
        marks: [
          {
            type: "link",
            attrs: { href: "pages/Archive/Shopee.md", wikiTarget: "Archive/Shopee" },
          },
        ],
      },
      { type: "text", text: ", " },
      {
        type: "text",
        text: "pages/Notes.md",
        marks: [{ type: "link", attrs: { href: "pages/Notes.md", wikiTarget: "pages/Notes.md" } }],
      },
      { type: "text", text: ", and " },
      {
        type: "text",
        text: "Bold Page",
        marks: [
          { type: "bold" },
          { type: "link", attrs: { href: "pages/Bold Page.md", wikiTarget: "Bold Page" } },
        ],
      },
      { type: "text", text: "." },
    ]);

    const secondPara = doc.content?.[1]?.content ?? [];
    expect(secondPara).toContainEqual({
      type: "text",
      text: "页面名",
      marks: [{ type: "link", attrs: { href: "pages/页面名.md" } }],
    });
    expect(secondPara).toContainEqual({
      type: "text",
      text: "[[Code]]",
      marks: [{ type: "code" }],
    });

    expect(tiptapToMarkdown(doc)).toBe(
      [
        "See [[页面名]], [[Archive/Shopee|虾皮]], [[pages/Notes.md]], and **[[Bold Page]]**.",
        "",
        "Standard [页面名](pages/页面名.md) stays standard; `[[Code]]`, [[Escaped]], [[]], and [[   ]] stay literal.",
        "",
      ].join("\n")
    );
  });

  it("keeps [[label]](url) as a standard Markdown link instead of a wiki-link", () => {
    const md = "[[Bracketed]](https://example.com)\n";
    const doc = markdownToTiptap(md);
    expect(doc.content?.[0]?.content).toEqual([
      {
        type: "text",
        text: "[Bracketed]",
        marks: [{ type: "link", attrs: { href: "https://example.com" } }],
      },
    ]);
    expect(tiptapToMarkdown(doc)).toBe(md);
  });

  it("round-trips Mermaid diagram blocks verbatim", () => {
    const md = [
      "# Architecture",
      "",
      "```mermaid",
      "flowchart LR",
      "  A[Client] --> B[Core]",
      "```",
      "",
    ].join("\n");

    const doc = markdownToTiptap(md);
    expect(doc.content?.[1]).toEqual({
      type: "mermaidBlock",
      attrs: {
        code: "flowchart LR\n  A[Client] --> B[Core]",
      },
    });
    expect(tiptapToMarkdown(doc)).toBe(md);
  });

  it("round-trips display and inline LaTeX math while leaving currency untouched", () => {
    const md = [
      "Einstein wrote $E = mc^2$ in 1905, and coffee costs $10 and $20 today.",
      "",
      "$$",
      "\\int_0^\\infty e^{-x^2}\\,dx = \\frac{\\sqrt{\\pi}}{2}",
      "$$",
      "",
    ].join("\n");

    const doc = markdownToTiptap(md);
    expect(doc.content?.[0]?.content).toEqual([
      { type: "text", text: "Einstein wrote " },
      { type: "mathInline", attrs: { latex: "E = mc^2" } },
      { type: "text", text: " in 1905, and coffee costs $10 and $20 today." },
    ]);
    expect(doc.content?.[1]).toEqual({
      type: "mathBlock",
      attrs: {
        latex: "\\int_0^\\infty e^{-x^2}\\,dx = \\frac{\\sqrt{\\pi}}{2}",
      },
    });
    expect(tiptapToMarkdown(doc)).toBe(md);
  });
});

describe("image layout (text wrap)", () => {
  const src = "assets/7f/7f83b1657ff1fc53b92dc18148a1d65dfc2d4b1fa3d677284addd200126d9069.png";

  it("round-trips a floated image and keeps the paragraph beside it", () => {
    const md = `![Map](${src} "right 50%")\n\nText that wraps around the map.\n`;
    const doc = markdownToTiptap(md);
    const img = doc.content?.[0];
    expect(img?.type).toBe("image");
    expect(img?.attrs).toMatchObject({ canonicalSrc: src, align: "right", width: 50 });
    expect(tiptapToMarkdown(doc)).toBe(md);
  });

  it("gives a bare float a half width and turns a full-width float into its own line", () => {
    const floated = markdownToTiptap(`![](${src} "left")\n`).content?.[0];
    expect(floated?.attrs).toMatchObject({ align: "left", width: 50 });
    const full = markdownToTiptap(`![](${src} "left 100%")\n`).content?.[0];
    expect(full?.attrs).toMatchObject({ align: "center", width: 100 });
    expect(tiptapToMarkdown(markdownToTiptap(`![](${src} "left 100%")\n`))).toBe(
      `![](${src} "center 100%")\n`
    );
  });

  it("keeps ordinary titles and untitled images unchanged", () => {
    const titled = `![Map](${src} "Observatory at dusk")\n`;
    const doc = markdownToTiptap(titled);
    expect(doc.content?.[0]?.attrs).toMatchObject({ title: "Observatory at dusk" });
    expect(doc.content?.[0]?.attrs?.align).toBeUndefined();
    expect(tiptapToMarkdown(doc)).toBe(titled);
    const plain = `![Map](${src})\n`;
    expect(tiptapToMarkdown(markdownToTiptap(plain))).toBe(plain);
  });

  it("treats an out-of-range width as an ordinary title", () => {
    const doc = markdownToTiptap(`![](${src} "left 5%")\n`);
    expect(doc.content?.[0]?.attrs).toMatchObject({ title: "left 5%" });
  });
});
