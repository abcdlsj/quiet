export type DesktopPlatform = "macos" | "windows" | "other";

export interface PlatformNavigatorLike {
  platform?: string;
  userAgent?: string;
}

function resolveNavigator(nav?: PlatformNavigatorLike): PlatformNavigatorLike {
  if (nav) return nav;
  if (typeof navigator !== "undefined") return navigator;
  return {};
}

export function detectPlatform(nav?: PlatformNavigatorLike): DesktopPlatform {
  const target = resolveNavigator(nav);
  const platform = target.platform ?? "";
  const userAgent = target.userAgent ?? "";
  if (/mac|darwin|iphone|ipad|ipod/i.test(platform) || /macintosh|mac os x/i.test(userAgent)) {
    return "macos";
  }
  if (/^win|windows/i.test(platform) || /windows/i.test(userAgent)) {
    return "windows";
  }
  return "other";
}

export function isWindowsPlatform(nav?: PlatformNavigatorLike): boolean {
  return detectPlatform(nav) === "windows";
}

export function isMacPlatform(nav?: PlatformNavigatorLike): boolean {
  return detectPlatform(nav) === "macos";
}
