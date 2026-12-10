#!/bin/bash
# Mini app installer (macOS), published beside the DMG of every release.
#
#   curl -fsSL https://github.com/<owner>/<repo>/releases/download/<tag>/install.sh | MINIAPP_PUBLIC_REPO=<owner>/<repo> MINIAPP_VERSION=<tag> bash
#
# Downloads the release's DMG, copies the app to /Applications and opens it.
# The build is ad-hoc signed, not notarized: the quarantine flag is cleared so
# Gatekeeper does not block it. Safe to re-run.
#
# Env:
#   MINIAPP_PUBLIC_REPO   owner/name of a public release repository
#   MINIAPP_SOURCE_REPO   owner/name of a private release repository (needs GH_TOKEN)
#   MINIAPP_VERSION       release tag to install (default: latest)
#   MINIAPP_INSTALL_DIR   where to put the app (default /Applications)
#   GH_TOKEN / GITHUB_TOKEN   read access to a private repository

set -euo pipefail

REPO="${MINIAPP_SOURCE_REPO:-${MINIAPP_PUBLIC_REPO:-}}"
VERSION="${MINIAPP_VERSION:-latest}"
TOKEN="${GH_TOKEN:-${GITHUB_TOKEN:-}}"
API="https://api.github.com/repos/$REPO/releases"
WORK="$(mktemp -d)"
MOUNT=""

step() { printf '\n\033[1m▶ %s\033[0m\n' "$1"; }
ok()   { printf '  \033[32m✓\033[0m %s\n' "$1"; }
die()  { printf '\033[31m✗ %s\033[0m\n' "$1" >&2; exit 1; }
cleanup() {
  [ -z "$MOUNT" ] || hdiutil detach "$MOUNT" -quiet >/dev/null 2>&1 || true
  rm -rf "$WORK"
}
trap cleanup EXIT

[ "$(uname -s)" = "Darwin" ] || die "This installer is for macOS."
printf '%s' "$REPO" | grep -Eq '^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$' || die "Set MINIAPP_PUBLIC_REPO (or MINIAPP_SOURCE_REPO for a private repository) to owner/name."
printf '%s' "$VERSION" | grep -Eq '^(latest|[A-Za-z0-9._-]+)$' || die "Invalid MINIAPP_VERSION."

case "$(uname -m)" in
  arm64) ARCH="arm64" ;;
  *) ARCH="x64" ;;
esac

github() {
  if [ -n "$TOKEN" ]; then
    curl -fsSL -H "Authorization: Bearer $TOKEN" -H "Accept: application/vnd.github+json" "$@"
  else
    curl -fsSL -H "Accept: application/vnd.github+json" "$@"
  fi
}

step "Finding the release"
if [ "$VERSION" = "latest" ]; then
  RELEASE="$(github "$API/latest")" || die "Could not read the latest release of $REPO."
else
  RELEASE="$(github "$API/tags/$VERSION")" || die "Could not read release $VERSION of $REPO."
fi

# Asset ids and names, one per line: "<id> <name>". Works with and without jq.
ASSETS="$(printf '%s' "$RELEASE" | tr -d '\n' | grep -o '"url": *"https://api.github.com/repos/[^"]*/releases/assets/[0-9]*"[^}]*"name": *"[^"]*"' \
  | sed -E 's#.*/assets/([0-9]+)".*"name": *"([^"]*)"#\1 \2#' || true)"
pick() { printf '%s\n' "$ASSETS" | awk -v re="$1" '$2 ~ re { print; exit }'; }
LINE="$(pick "-mac-$ARCH\\.dmg\$")"
[ -n "$LINE" ] || LINE="$(pick "\\.dmg\$")"
[ -n "$LINE" ] || die "This release has no macOS installer."
ID="${LINE%% *}"
NAME="${LINE#* }"
TAG="$(printf '%s' "$RELEASE" | tr -d '\n' | grep -o '"tag_name": *"[^"]*"' | head -1 | sed -E 's/.*"([^"]*)"$/\1/')"
ok "${TAG:-$VERSION}: $NAME"

step "Downloading"
if [ -n "$TOKEN" ]; then
  curl -fL --progress-bar -H "Authorization: Bearer $TOKEN" -H "Accept: application/octet-stream" "$API/assets/$ID" -o "$WORK/$NAME"
else
  curl -fL --progress-bar -H "Accept: application/octet-stream" "$API/assets/$ID" -o "$WORK/$NAME"
fi
ok "$NAME"

step "Installing"
MOUNT="$(hdiutil attach "$WORK/$NAME" -nobrowse -readonly -noverify | awk -F'\t' '/\/Volumes\// { print $NF; exit }')"
[ -n "$MOUNT" ] || die "Could not open the installer image."
APP="$(find "$MOUNT" -maxdepth 1 -name '*.app' -print -quit)"
[ -n "$APP" ] || die "The installer image has no app."
APP_NAME="$(basename "$APP")"
INSTALL_DIR="${MINIAPP_INSTALL_DIR:-/Applications}"
DEST="$INSTALL_DIR/$APP_NAME"
[ -w "$INSTALL_DIR" ] || die "Administrator access is required: this account cannot write to $INSTALL_DIR."

bundle_id() { /usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$1/Contents/Info.plist" 2>/dev/null || true; }
if [ -e "$DEST" ]; then
  # The app is named after itself, so never replace another app that has the same name.
  NEW_ID="$(bundle_id "$APP")"
  printf '%s' "$NEW_ID" | grep -Eq '^app\.cortex\.miniapp\.[a-z0-9-]+$' && [ "$(bundle_id "$DEST")" = "$NEW_ID" ] \
    || die "$DEST is a different app. Move it away, or set MINIAPP_INSTALL_DIR."
  osascript -e "tell application id \"$NEW_ID\" to quit" >/dev/null 2>&1 || true
  rm -rf "$DEST"
fi
ditto "$APP" "$DEST"
xattr -dr com.apple.quarantine "$DEST" 2>/dev/null || true
ok "$DEST"

[ -n "${MINIAPP_NO_OPEN:-}" ] || open "$DEST"
printf '\n\033[32mInstalled %s.\033[0m\n' "${APP_NAME%.app}"
