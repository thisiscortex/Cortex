#!/usr/bin/env bash
# Install dependencies when @cortex/miniapp-cli-sdk (a private GitHub repository) cannot
# be downloaded: bun sends no token when it fetches a GitHub dependency, so
# `bun install` answers 404 while thisiscortex/cortex-miniapp-sdk is private.
#
# Usage: scripts/install-with-local-sdk.sh <path-to-cortex-miniapp-sdk-checkout>
#
# It installs the SDK from a local checkout instead, then puts package.json and
# bun.lock back exactly as committed, so nothing tracked changes. The checkout
# must be the very commit bun.lock pins and must be clean, so node_modules holds
# the same bytes a normal install would. Then run the release with
# CORTEX_RELEASE_SKIP_INSTALL=1 so release-macos-local.sh reuses node_modules.
set -euo pipefail

SDK_DIR="${1:-}"
[[ -n "$SDK_DIR" && -d "$SDK_DIR/.git" ]] || { echo "usage: $0 <path-to-cortex-miniapp-sdk-checkout>" >&2; exit 2; }
SDK_DIR="$(cd "$SDK_DIR" && pwd)"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

PINNED="$(grep -oE 'cortex-miniapp-sdk#[0-9a-f]{40}' bun.lock | head -1 | cut -d'#' -f2 || true)"
[[ -n "$PINNED" ]] || { echo "bun.lock does not pin a cortex-miniapp-sdk commit" >&2; exit 1; }
SDK_HEAD="$(git -C "$SDK_DIR" rev-parse HEAD)"
[[ "$SDK_HEAD" == "$PINNED" ]] || { echo "$SDK_DIR is at $SDK_HEAD but bun.lock pins $PINNED; check out the pinned commit" >&2; exit 1; }
[[ -z "$(git -C "$SDK_DIR" status --porcelain)" ]] || { echo "$SDK_DIR has local changes; it must be clean at $PINNED" >&2; exit 1; }
git diff --quiet -- package.json bun.lock || { echo "package.json/bun.lock have uncommitted changes" >&2; exit 1; }

BACKUP="$(mktemp)"
cp package.json "$BACKUP"
restore() { cp "$BACKUP" package.json; rm -f "$BACKUP"; git checkout -q -- bun.lock; }
trap restore EXIT

grep -q '"@cortex/miniapp-cli-sdk": "[^"]*"' package.json || { echo "package.json has no @cortex/miniapp-cli-sdk dependency" >&2; exit 1; }
sed -i '' "s#\"@cortex/miniapp-cli-sdk\": \"[^\"]*\"#\"@cortex/miniapp-cli-sdk\": \"file:$SDK_DIR\"#" package.json
PYAUTOGUI_PYTHON=/nonexistent bun install
restore
trap - EXIT

# bun links a file: dependency as symlinks, but the build copies the SDK's
# publish files and insists on regular files. Replace the link with a real copy
# of the pinned commit.
DEST="node_modules/@cortex/miniapp-cli-sdk"
rm -rf "$DEST"
mkdir -p "$DEST"
git -C "$SDK_DIR" archive "$PINNED" | tar -x -C "$DEST"
[[ -f "$DEST/package.json" && ! -L "$DEST/package.json" ]] || { echo "SDK copy failed" >&2; exit 1; }
git diff --quiet -- package.json bun.lock || { echo "package.json/bun.lock were not restored" >&2; exit 1; }
echo "dependencies installed; @cortex/miniapp-cli-sdk comes from $SDK_DIR ($PINNED)."
echo "Run the release with CORTEX_RELEASE_SKIP_INSTALL=1 to reuse node_modules."
