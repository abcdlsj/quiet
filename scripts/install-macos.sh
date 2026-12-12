#!/usr/bin/env bash
# Build Quiet.app, install it into /Applications, and sign it with the local
# codesigning identity when one is available (see github.com/abcdlsj/macos-codesign), so
# macOS permissions survive rebuilds. Falls back to ad-hoc signing.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
APP_NAME="Quiet"
TARGET="/Applications/${APP_NAME}.app"
KEYCHAIN="${HOME}/Library/Keychains/login.keychain-db"

[[ "$(uname -s)" == "Darwin" ]] || { echo "install-macos.sh only runs on macOS" >&2; exit 1; }
# Use the CLI pinned by the project (@tauri-apps/cli) instead of whatever
# `cargo tauri` happens to be installed: an older cargo CLI rejects newer
# tauri.conf.json fields such as bundle.windows.nsis.displayLanguageSelector.
command -v pnpm >/dev/null || { echo "missing pnpm: corepack enable" >&2; exit 1; }

# Resolve a local code-signing identity without committing any identity name.
# Order: <APP>_SIGN_IDENTITY -> MACOS_SIGN_IDENTITY -> APPLE_SIGNING_IDENTITY ->
# ~/.config/macos-codesign/identity (written by abcdlsj/macos-codesign install.sh)
# -> ad-hoc "-". CI and fresh clones therefore stay ad-hoc.
resolve_sign_identity() {
  local override="${1:-}" cand=""
  [[ -n "$override" ]] && cand="$override"
  [[ -z "$cand" ]] && cand="${MACOS_SIGN_IDENTITY:-}"
  [[ -z "$cand" ]] && cand="${APPLE_SIGNING_IDENTITY:-}"
  if [[ -z "$cand" && -f "${HOME}/.config/macos-codesign/identity" ]]; then
    cand="$(sed -n '1p' "${HOME}/.config/macos-codesign/identity" | sed 's/\r$//')"
  fi
  if [[ -n "$cand" ]] && security find-identity -v -p codesigning "${KEYCHAIN}" 2>/dev/null | grep -Fq "\"${cand}\""; then
    printf '%s\n' "$cand"
    return 0
  fi
  printf '%s\n' "-"
}

SIGN_ID="$(resolve_sign_identity "${QUIET_SIGN_IDENTITY:-}")"

cd "$ROOT_DIR"
pnpm install --frozen-lockfile

# Bundle with an ad-hoc signature; the final signature is applied explicitly below.
APPLE_SIGNING_IDENTITY="-" pnpm --filter @quiet/desktop tauri build --bundles app

BUILT="${ROOT_DIR}/target/release/bundle/macos/${APP_NAME}.app"
[[ -d "$BUILT" ]] || BUILT="${ROOT_DIR}/apps/desktop/src-tauri/target/release/bundle/macos/${APP_NAME}.app"
[[ -d "$BUILT" ]] || { echo "bundle not found after build" >&2; exit 1; }

osascript -e "quit app \"${APP_NAME}\"" >/dev/null 2>&1 || true
pkill -x quiet-desktop 2>/dev/null || true
rm -rf "$TARGET"
ditto "$BUILT" "$TARGET"

if [[ -n "$SIGN_ID" ]]; then
  echo "Signing ${TARGET} with identity: ${SIGN_ID}"
  codesign --force --deep --keychain "$KEYCHAIN" --sign "$SIGN_ID" "$TARGET"
else
  echo "No local codesigning identity found; falling back to ad-hoc signing."
  echo "Run install.sh from abcdlsj/macos-codesign to set up a stable identity."
  codesign --force --deep --sign - "$TARGET"
fi
codesign --verify --deep --strict "$TARGET"

if [[ "${QUIET_NO_LAUNCH:-0}" != "1" ]]; then
  open "$TARGET"
fi
echo "Installed ${TARGET}"
