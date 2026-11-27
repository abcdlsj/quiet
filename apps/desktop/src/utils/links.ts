import { api } from "../api";

/**
 * Fire-and-forget external open for editor links and the context menu. The
 * URL is filtered again in `api.openExternalUrl` and by the opener scope.
 */
export function openLink(url: string): void {
  api.openExternalUrl(url).catch((err) => {
    console.warn(`Couldn't open ${url}:`, err);
  });
}
