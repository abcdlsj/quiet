import { describe, expect, it } from "vitest";
import { resolveDesktopAssetUrl } from "../components/DocumentView";
import { detectPlatform, isMacPlatform, isWindowsPlatform } from "./platform";

describe("platform detection", () => {
  it("detects macOS, Windows, and other platforms from navigator", () => {
    expect(detectPlatform({ platform: "MacIntel", userAgent: "" })).toBe("macos");
    expect(detectPlatform({ platform: "darwin", userAgent: "" })).toBe("macos");
    expect(isMacPlatform({ platform: "MacIntel", userAgent: "" })).toBe(true);
    expect(isWindowsPlatform({ platform: "MacIntel", userAgent: "" })).toBe(false);
    expect(isWindowsPlatform({ platform: "darwin", userAgent: "" })).toBe(false);

    expect(detectPlatform({ platform: "Win32", userAgent: "" })).toBe("windows");
    expect(isWindowsPlatform({ platform: "Win32", userAgent: "" })).toBe(true);
    expect(isMacPlatform({ platform: "Win32", userAgent: "" })).toBe(false);

    expect(
      detectPlatform({
        platform: "",
        userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
      })
    ).toBe("windows");

    expect(detectPlatform({ platform: "Linux x86_64", userAgent: "" })).toBe("other");
  });

  it("uses WebView2 http://quiet-asset.localhost/ URLs on Windows and quiet-asset:// on macOS", () => {
    expect(
      resolveDesktopAssetUrl("assets/ab/cd.png", { platform: "Win32", userAgent: "" })
    ).toBe("http://quiet-asset.localhost/ab/cd.png");
    expect(
      resolveDesktopAssetUrl("assets/ab/cd.png", { platform: "MacIntel", userAgent: "" })
    ).toBe("quiet-asset://localhost/ab/cd.png");
  });
});
