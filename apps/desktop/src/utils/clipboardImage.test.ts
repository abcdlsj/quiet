import { describe, expect, it } from "vitest";
import {
  extractClipboardImageFiles,
  inferImageExt,
  isImageFile,
  spliceMarkdownImages,
} from "./clipboardImage";

describe("clipboardImage helpers", () => {
  it("extracts deduplicated image files from both items and files", () => {
    const png = new File([new Uint8Array([1, 2, 3])], "shot.png", { type: "image/png" });
    const noMime = new File([new Uint8Array([4, 5])], "diagram.webp", { type: "" });
    const txt = new File(["hello"], "note.txt", { type: "text/plain" });

    const data = {
      items: [
        { kind: "file", type: "image/png", getAsFile: () => png },
        { kind: "string", type: "text/plain", getAsFile: () => null },
      ],
      files: [png, noMime, txt],
    } as unknown as DataTransfer;

    const extracted = extractClipboardImageFiles(data);
    expect(extracted).toHaveLength(2);
    expect(extracted[0].name).toBe("shot.png");
    expect(extracted[1].name).toBe("diagram.webp");
    expect(isImageFile(noMime)).toBe(true);
    expect(isImageFile(txt)).toBe(false);
    expect(inferImageExt(noMime)).toBe("webp");
  });

  it("splices Markdown image links cleanly at the caret", () => {
    const empty = spliceMarkdownImages("", 0, 0, ["assets/aa/11.png"]);
    expect(empty.nextValue).toBe("![](assets/aa/11.png)");

    const mid = spliceMarkdownImages("Hello world", 5, 5, ["assets/aa/11.png"]);
    expect(mid.nextValue).toBe("Hello\n![](assets/aa/11.png)\n world");
    expect(mid.nextCaret).toBe("Hello\n![](assets/aa/11.png)\n".length);
  });
});
