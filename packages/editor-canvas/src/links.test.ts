import { describe, expect, it } from "vitest";
import {
  hasLinkModifier,
  isMacPlatform,
  isOpenableUrl,
  linkModifierKey,
  toOpenableUrl,
} from "./links";

describe("toOpenableUrl", () => {
  it("accepts absolute http, https and mailto URLs", () => {
    expect(toOpenableUrl("https://example.com/a?b=1#c")).toBe("https://example.com/a?b=1#c");
    expect(toOpenableUrl("http://localhost:8080")).toBe("http://localhost:8080/");
    expect(toOpenableUrl("  HTTPS://Example.com  ")).toBe("https://example.com/");
    expect(toOpenableUrl("mailto:editor@example.com")).toBe("mailto:editor@example.com");
  });

  it("rejects script, data, file and other schemes, including obfuscated ones", () => {
    for (const href of [
      "javascript:alert(1)",
      "JavaScript:alert(1)",
      " javascript:alert(1)",
      "java\tscript:alert(1)",
      "java\nscript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "file:///etc/passwd",
      "vbscript:msgbox",
      "quiet-asset://localhost/ab/cd.png",
      "tel:+123",
      "ftp://example.com",
    ]) {
      expect(toOpenableUrl(href), href).toBeNull();
    }
  });

  it("rejects relative, empty and malformed hrefs", () => {
    for (const href of ["notes/today.md", "/abs/path", "#heading", "//example.com", "", null, undefined, "http://"]) {
      expect(isOpenableUrl(href), String(href)).toBe(false);
    }
  });
});

describe("link modifier", () => {
  const ev = (metaKey: boolean, ctrlKey: boolean) => ({ metaKey, ctrlKey });

  it("uses Cmd on macOS and Ctrl elsewhere", () => {
    expect(hasLinkModifier(ev(true, false), true)).toBe(true);
    expect(hasLinkModifier(ev(false, true), true)).toBe(false);
    expect(hasLinkModifier(ev(false, true), false)).toBe(true);
    expect(hasLinkModifier(ev(true, false), false)).toBe(false);
    expect(hasLinkModifier(ev(false, false), true)).toBe(false);
    expect(linkModifierKey(true)).toBe("Meta");
    expect(linkModifierKey(false)).toBe("Control");
  });

  it("detects the platform from navigator", () => {
    expect(isMacPlatform({ platform: "MacIntel", userAgent: "" })).toBe(true);
    expect(isMacPlatform({ platform: "Win32", userAgent: "" })).toBe(false);
    expect(isMacPlatform({ platform: "Linux x86_64", userAgent: "" })).toBe(false);
    expect(isMacPlatform({ platform: "", userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X)" })).toBe(true);
    expect(isMacPlatform(undefined)).toBe(false);
  });
});
