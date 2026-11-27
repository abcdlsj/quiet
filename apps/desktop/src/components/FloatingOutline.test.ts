import { describe, expect, it } from "vitest";
import { extractOutlineHeadings } from "./FloatingOutline";

describe("extractOutlineHeadings", () => {
  it("extracts headings while skipping fenced code blocks and cleaning inline markdown", () => {
    const md = [
      "# Main Title",
      "",
      "## [1143. 最长公共子序列](https://leetcode.cn/problems/lcs/)",
      "",
      "```python",
      "# comment inside code block should be ignored",
      "## also ignored",
      "```",
      "",
      "### **DP** `O(n^2)` 解法",
    ].join("\n");

    expect(extractOutlineHeadings(md)).toEqual([
      { index: 0, level: 1, text: "Main Title" },
      { index: 1, level: 2, text: "1143. 最长公共子序列" },
      { index: 2, level: 3, text: "DP O(n^2) 解法" },
    ]);
  });
});
