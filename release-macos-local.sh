#!/usr/bin/env bash
# Build and publish the dual-architecture macOS release for a pushed tag.
# Usage: ./release-macos-local.sh w3i-v1.2.3
#
# The release starts as a draft release candidate before the build, shared with
# release-windows-local.ps1. It is published only when every platform in
# CORTEX_RELEASE_REQUIRE has uploaded; the last platform to finish publishes it.
#
# W3I publishes to the public repository selected by products/w3i/profile.json.
# Builder keeps its own explicit distribution channel.
#
# Direct release defaults (override any of them in the environment):
#   CORTEX_RELEASE_PRERELEASE=false  SIGNED=1  BUILD_DMG=1
#   CORTEX_SIGNING_DIR=$HOME/signing NODE_OPTIONS=--max-old-space-size=8192
#   CORTEX_RELEASE_REQUIRE=macos,windows
#   SDKROOT = the SDK of the selected developer directory (matched linker)
# Optional: PUBLISH_REPO, SOURCE_REPO, PUBLISH_TARGET, GITHUB_TOKEN,
#           CORTEX_SOURCE_DIR, CORTEX_INSTALL_SCRIPT, CORTEX_DMG_BUILDER_SCRIPT,
#           CORTEX_MACOS_PARALLEL_PACKAGING=0 (package arm64 then x64),
#           CORTEX_RELEASE_SKIP_SENTRY=1 (explicit owner-requested source-map skip),
#           CORTEX_RELEASE_SKIP_INSTALL=1 (reuse node_modules from scripts/install-with-local-sdk.sh)

set -euo pipefail
# A local source-map credential must not appear in a shell xtrace or flow into
# dependency installers, the Next build, Electron packaging or release assets.
set +x
SENTRY_UPLOAD_TOKEN="${SENTRY_AUTH_TOKEN:-}"
unset SENTRY_AUTH_TOKEN
export -n SENTRY_UPLOAD_TOKEN

SCRIPT_ROOT="$(cd "$(dirname "$0")" && pwd)"
ROOT="${CORTEX_SOURCE_DIR:-$SCRIPT_ROOT}"
[[ "$ROOT" == /* && -d "$ROOT/.git" ]] || { echo "CORTEX_SOURCE_DIR must be an absolute Git workspace" >&2; exit 1; }
ROOT="$(cd "$ROOT" && pwd)"
if [[ "${CORTEX_BUILDER_RELEASE:-}" != 1 && "$ROOT" != "$SCRIPT_ROOT" ]]; then
  echo "direct releases must build the checkout containing release-macos-local.sh; CORTEX_SOURCE_DIR is reserved for Cortex Builder" >&2
  exit 1
fi
cd "$ROOT"
export NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=8192}"
PROFILE_ID="${APP_PRODUCT_ID:-w3i}"
[[ "$PROFILE_ID" == cortex || "$PROFILE_ID" == w3i ]] || { echo "APP_PRODUCT_ID must be cortex or w3i" >&2; exit 2; }
if [[ "${CORTEX_BUILDER_RELEASE:-}" == 1 ]]; then
  PROFILE_ID=cortex
  unset APP_PRODUCT_ID NEXT_PUBLIC_APP_PRODUCT_ID APP_BROWSER_PARTITION APP_BROWSER_NAME
else
  [[ "$PROFILE_ID" == w3i ]] || { echo "Direct releases on w3i-main require APP_PRODUCT_ID=w3i" >&2; exit 1; }
  export APP_PRODUCT_ID=w3i
fi
ASSET_PREFIX="$(node -p "require('./products/$PROFILE_ID/profile.json').productName")"
PROFILE_APP_ID="$(node -p "require('./products/$PROFILE_ID/profile.json').appId")"
TAG_PREFIX="$PROFILE_ID-v"
TAG="${1:-$(git describe --tags --exact-match HEAD 2>/dev/null || true)}"
RELEASE_ARCH=both
if [[ "${2:-}" == --arch ]]; then RELEASE_ARCH="${3:-}"; fi
[[ "$RELEASE_ARCH" == both || "$RELEASE_ARCH" == arm64 || "$RELEASE_ARCH" == x64 ]] || { echo "--arch must be both, arm64 or x64" >&2; exit 2; }
# Single-arch builds are debugging only; they cannot create an incomplete release.
[[ "$RELEASE_ARCH" == both ]] || export CORTEX_BUILD_ONLY=1
[[ "$TAG" =~ ^${TAG_PREFIX}[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "usage: $0 w3i-vX.Y.Z" >&2; exit 2; }
git diff --quiet && git diff --cached --quiet || { echo "tracked working tree is not clean" >&2; exit 1; }
# A product with a baked Sentry configuration ships telemetry, so its direct
# release must upload the exact build's source maps.
SENTRY_SOURCE_MAPS=0
[[ "${CORTEX_BUILDER_RELEASE:-}" == 1 || ! -f "products/$PROFILE_ID/observability.json" ]] || SENTRY_SOURCE_MAPS=1
[[ "${CORTEX_RELEASE_SKIP_SENTRY:-0}" == 0 || "${CORTEX_RELEASE_SKIP_SENTRY:-0}" == 1 ]] \
  || { echo "CORTEX_RELEASE_SKIP_SENTRY must be 0 or 1" >&2; exit 2; }
if [[ "${CORTEX_RELEASE_SKIP_SENTRY:-0}" == 1 ]]; then
  SENTRY_SOURCE_MAPS=0
  echo "Skipping exact-build Sentry source-map upload by explicit owner request."
fi
# An explicit SENTRY_AUTH_TOKEN wins; otherwise read this product's
# SENTRY_AUTH_TOKEN_<PRODUCT> from the gitignored .env.local, so switching
# branches needs no shell export. The line is read, never sourced.
SENTRY_TOKEN_KEY="SENTRY_AUTH_TOKEN_$(printf '%s' "$PROFILE_ID" | tr '[:lower:]-' '[:upper:]_')"
if [[ -z "$SENTRY_UPLOAD_TOKEN" && "$SENTRY_SOURCE_MAPS" == 1 && -f "$ROOT/.env.local" ]]; then
  SENTRY_UPLOAD_TOKEN="$(sed -n -E "s/^[[:space:]]*(export[[:space:]]+)?$SENTRY_TOKEN_KEY=[\"']?([^\"'[:space:]]*)[\"']?[[:space:]]*\$/\2/p" "$ROOT/.env.local" | tail -1)"
fi
if [[ "$SENTRY_SOURCE_MAPS" == 1 && "${CORTEX_BUILD_ONLY:-}" != 1 && -z "$SENTRY_UPLOAD_TOKEN" ]]; then
  echo "A Sentry token is required for a local $PROFILE_ID release source-map upload: add" >&2
  echo "  $SENTRY_TOKEN_KEY=<token>   to .env.local, or set SENTRY_AUTH_TOKEN for this run." >&2
  exit 1
fi

# A direct operator release must start from this branch's canonical W3I source
# identity. Cortex Builder packages only its separately customized Develop
# checkout and therefore keeps that deliberately separate development identity.
if [[ "${CORTEX_BUILDER_RELEASE:-}" == 1 ]]; then
  EXPECTED_APP_ID="com.local.cortex.development"
  EXPECTED_PRODUCT_NAME="Cortex Development"
  PACKAGED_APP_ID="$EXPECTED_APP_ID"
  PACKAGED_PRODUCT_NAME="$EXPECTED_PRODUCT_NAME"
  RELEASE_FLOW="Cortex Builder releases"
  RELEASE_PRERELEASE=true
  RELEASE_REQUIRE="${CORTEX_RELEASE_REQUIRE:-macos}"
else
  EXPECTED_APP_ID="com.local.cortex"
  EXPECTED_PRODUCT_NAME="Cortex"
  PACKAGED_APP_ID="$PROFILE_APP_ID"
  PACKAGED_PRODUCT_NAME="$ASSET_PREFIX"
  RELEASE_FLOW="direct releases"
  # The draft release candidate keeps a release from users until every
  # platform has uploaded, so a direct release is production by default.
  RELEASE_PRERELEASE="${CORTEX_RELEASE_PRERELEASE:-false}"
  RELEASE_REQUIRE="${CORTEX_RELEASE_REQUIRE:-macos,windows}"
  export SIGNED="${SIGNED:-1}" BUILD_DMG="${BUILD_DMG:-1}"
  [[ "$SIGNED" != 1 || -n "${CORTEX_SIGNING_DIR:-}" ]] || export CORTEX_SIGNING_DIR="$HOME/signing"
  export NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=8192}"
  # The SDK and linker must come from one toolchain. xcrun can resolve a newer
  # Command Line Tools SDK than the selected Xcode's linker accepts, so pin the
  # SDK that ships inside the selected developer directory.
  if [[ -z "${SDKROOT:-}" ]]; then
    DEVELOPER_ROOT="${DEVELOPER_DIR:-$(xcode-select -p)}"
    for sdk in "$DEVELOPER_ROOT/Platforms/MacOSX.platform/Developer/SDKs/MacOSX.sdk" "$DEVELOPER_ROOT/SDKs/MacOSX.sdk"; do
      if [[ -d "$sdk" ]]; then export SDKROOT="$(cd "$sdk" && pwd -P)"; break; fi
    done
  fi
  echo "CORTEX_RELEASE_TOOLCHAIN=${DEVELOPER_DIR:-$(xcode-select -p)} sdk=${SDKROOT:-<xcrun default>}"
fi
[[ "$RELEASE_REQUIRE" =~ ^(macos|windows|macos,windows|windows,macos)$ ]] && [[ "$RELEASE_REQUIRE" == *macos* ]] \
  || { echo "CORTEX_RELEASE_REQUIRE must be macos or macos,windows" >&2; exit 2; }
node -e '
  const build = require(process.argv[1]).build || {};
  if (build.appId !== process.argv[2] || build.productName !== process.argv[3]) {
    console.error(`${process.argv[4]} require appId=${process.argv[2]} and productName=${process.argv[3]}; got appId=${build.appId || "<missing>"} productName=${build.productName || "<missing>"}`);
    process.exit(1);
  }
' "$ROOT/package.json" "$EXPECTED_APP_ID" "$EXPECTED_PRODUCT_NAME" "$RELEASE_FLOW"

COMMIT="$(git rev-parse "$TAG^{commit}")"
[[ "$(git rev-parse HEAD)" == "$COMMIT" ]] || { echo "HEAD must point at $TAG" >&2; exit 1; }
echo "CORTEX_RELEASE_SOURCE=$ROOT@$COMMIT"

infer_github_repo() {
  local remote
  remote="$(git remote get-url origin 2>/dev/null || true)"
  case "$remote" in
    https://github.com/*) remote="${remote#https://github.com/}" ;;
    git@github.com:*) remote="${remote#git@github.com:}" ;;
    ssh://git@github.com/*) remote="${remote#ssh://git@github.com/}" ;;
    /*)
      # A release clone of a local checkout inherits that checkout's GitHub origin.
      [[ -d "$remote" ]] && remote="$(git -C "$remote" remote get-url origin 2>/dev/null)" || return 1
      case "$remote" in
        https://github.com/*) remote="${remote#https://github.com/}" ;;
        git@github.com:*) remote="${remote#git@github.com:}" ;;
        ssh://git@github.com/*) remote="${remote#ssh://git@github.com/}" ;;
        *) return 1 ;;
      esac ;;
    *) return 1 ;;
  esac
  printf '%s\n' "${remote%.git}"
}
INFERRED_SOURCE_REPO="$(infer_github_repo || true)"
SOURCE_REPO="${SOURCE_REPO:-$INFERRED_SOURCE_REPO}"
[[ "$SOURCE_REPO" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || { echo "set SOURCE_REPO=owner/repo or configure a GitHub origin remote" >&2; exit 1; }
if [[ "$PROFILE_ID" == w3i ]]; then
  DIST_REPO="$(node scripts/release-repository.mjs --check)"
  [[ -z "${PUBLISH_REPO:-}" || "$PUBLISH_REPO" == "$DIST_REPO" ]] || { echo "Conflicting W3I PUBLISH_REPO" >&2; exit 1; }
  PUBLISH_REPO="$DIST_REPO"
else
  PUBLISH_REPO="${PUBLISH_REPO:-$SOURCE_REPO}"
fi
[[ "$PUBLISH_REPO" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || { echo "set PUBLISH_REPO=owner/repo" >&2; exit 1; }
[[ "${PUBLISH_REPO%%/*}" != . && "${PUBLISH_REPO%%/*}" != .. && "${PUBLISH_REPO##*/}" != . && "${PUBLISH_REPO##*/}" != .. ]] || { echo "set PUBLISH_REPO=owner/repo" >&2; exit 1; }
if [[ "$PUBLISH_REPO" == "$SOURCE_REPO" ]]; then
  PUBLISH_TARGET="${PUBLISH_TARGET:-$COMMIT}"
else
  PUBLISH_TARGET="${PUBLISH_TARGET:-main}"
fi
[[ -n "$PUBLISH_TARGET" && ! "$PUBLISH_TARGET" =~ [[:space:]] ]] || { echo "set PUBLISH_TARGET to a branch or commit in PUBLISH_REPO" >&2; exit 1; }
# Skyreverse is Apple Silicon only and Developer-ID signed, so a signed arm64
# build must ship it. Check the toolchain now, before a draft release exists.
BUNDLE_SKYREVERSE=0
[[ "${SIGNED:-}" != 1 || "$RELEASE_ARCH" == x64 ]] || BUNDLE_SKYREVERSE=1
if [[ "$BUNDLE_SKYREVERSE" == 1 ]]; then
  command -v cargo >/dev/null 2>&1 || PATH="$HOME/.cargo/bin:$PATH"
  command -v cargo >/dev/null 2>&1 || { echo "cargo is required to build Skyreverse (install it from https://rustup.rs)" >&2; exit 1; }
fi
echo "CORTEX_BUILDER_PHASE=Verifying cua-driver install metadata"
bun run verify:cua-driver-installer
bun run verify:cua-driver-packaging
echo "CORTEX_BUILDER_PHASE=Verifying bundled DeskDive pin"
bun run verify:deskdive
INSTALL_ASSET="${CORTEX_INSTALL_SCRIPT:-$ROOT/install.sh}"
[[ "$INSTALL_ASSET" == /* && -f "$INSTALL_ASSET" && -r "$INSTALL_ASSET" ]] || { echo "CORTEX_INSTALL_SCRIPT must be an absolute readable file" >&2; exit 1; }
TOKEN="${GITHUB_TOKEN:-${GH_TOKEN:-}}"
[[ -n "$TOKEN" || "${CORTEX_BUILD_ONLY:-}" == 1 ]] || TOKEN="$(printf 'protocol=https\nhost=github.com\n\n' | git credential fill | sed -n 's/^password=//p')"
[[ -n "$TOKEN" || "${CORTEX_BUILD_ONLY:-}" == 1 ]] || { echo "set GITHUB_TOKEN or configure a GitHub Keychain credential" >&2; exit 1; }

# Fail before the long build when the token cannot publish, and learn whether the
# repository is private (it decides the DMG and the installer requirement below).
# The token is read from a 0600 curl config, never from a command line.
REPO_PRIVATE=false
if [[ "${CORTEX_BUILD_ONLY:-}" != 1 ]]; then
  command -v jq >/dev/null || { echo "jq is required to publish a release (brew install jq)" >&2; exit 1; }
  PRECHECK_CONFIG="$(mktemp)"
  chmod 600 "$PRECHECK_CONFIG"
  printf 'header = "Authorization: Bearer %s"\n' "$TOKEN" > "$PRECHECK_CONFIG"
  repo_probe="$(curl --fail --silent --show-error --location --config "$PRECHECK_CONFIG" -H 'X-GitHub-Api-Version: 2022-11-28' -H 'Accept: application/vnd.github+json' "https://api.github.com/repos/$PUBLISH_REPO")" \
    || { rm -f "$PRECHECK_CONFIG"; echo "cannot read $PUBLISH_REPO with this token (no access, wrong repository, or no network)" >&2; exit 1; }
  rm -f "$PRECHECK_CONFIG"
  [[ "$(jq -r '.permissions.push // false' <<<"$repo_probe")" == true ]] \
    || { echo "this token cannot write to $PUBLISH_REPO; it needs write access (repo scope / Contents: read and write)" >&2; exit 1; }
  REPO_PRIVATE="$(jq -r '.private' <<<"$repo_probe")"
  # A renamed repository answers its old name with a redirect that the release
  # API calls below (POST, uploads) do not follow. Use the canonical name from
  # here on, for the draft's source marker as well as the publish repository.
  CANONICAL_REPO="$(jq -r '.full_name // empty' <<<"$repo_probe")"
  if [[ "$PROFILE_ID" == w3i ]]; then
    jq -e --arg repo "$PUBLISH_REPO" --arg source "$SOURCE_REPO" \
      '.private == false and .default_branch == "main" and .full_name == $repo and (($repo|ascii_downcase) != ($source|ascii_downcase))' <<<"$repo_probe" >/dev/null \
      || { echo "Expected a separate public W3I distribution repository. Check owner and visibility." >&2; exit 1; }
  fi
  if [[ "$CANONICAL_REPO" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ && "$(printf '%s' "$CANONICAL_REPO" | tr '[:upper:]' '[:lower:]')" != "$(printf '%s' "$PUBLISH_REPO" | tr '[:upper:]' '[:lower:]')" ]]; then
    echo "note: $PUBLISH_REPO now lives at $CANONICAL_REPO; using the new name." >&2
    [[ "$SOURCE_REPO" != "$PUBLISH_REPO" ]] || SOURCE_REPO="$CANONICAL_REPO"
    PUBLISH_REPO="$CANONICAL_REPO"
  fi
fi
BUILD_DMG="${BUILD_DMG:-0}"
[[ "$BUILD_DMG" == 0 || "$BUILD_DMG" == 1 ]] || { echo "BUILD_DMG must be 0 or 1" >&2; exit 1; }
# Private repository: the DMG installer downloads anonymously, so it cannot work.
# Users install with `curl` plus a token instead, and the release does not wait for it.
RELEASE_INSTALLERS=true
if [[ "$REPO_PRIVATE" == true ]]; then
  [[ "$BUILD_DMG" == 0 ]] || echo "note: $PUBLISH_REPO is private, so the DMG installer is skipped (install with curl and a token, see install.sh)." >&2
  BUILD_DMG=0
  RELEASE_INSTALLERS=false
fi
MAKE_LATEST=true
DMG_BUILDER="${CORTEX_DMG_BUILDER_SCRIPT:-$ROOT/build-installer.sh}"

if [[ "$BUILD_DMG" == 0 && "$RELEASE_PRERELEASE" == false && "$RELEASE_INSTALLERS" == true && "${CORTEX_BUILD_ONLY:-}" != 1 ]]; then
  echo "warning: BUILD_DMG=0: the release candidate stays a draft until $ASSET_PREFIX-Installer.dmg is on it (the website links it)." >&2
fi
if [[ "$BUILD_DMG" == 1 ]]; then
  [[ "$DMG_BUILDER" == /* && -f "$DMG_BUILDER" && -r "$DMG_BUILDER" ]] || { echo "CORTEX_DMG_BUILDER_SCRIPT must be an absolute readable file" >&2; exit 1; }
  if [[ "${SIGNED:-}" == 1 ]]; then
    [[ "${CORTEX_SIGNING_DIR:-}" == /* && -d "${CORTEX_SIGNING_DIR:-}" ]] \
      || { echo "Signed DMG requires a signing folder selected in Cortex Builder" >&2; exit 1; }
  fi
fi

# The release-candidate protocol is Cortex's own code beside this script, never
# the build workspace's copy (CORTEX_SOURCE_DIR may be a user-chosen clone).
RC_SCRIPT="$SCRIPT_ROOT/scripts/release-candidate.mjs"
MAC_ASSET_NAMES="$ASSET_PREFIX-arm64.zip,$ASSET_PREFIX-x64.zip,install.sh,W3I-Installer.dmg"
# The token goes on stdin so no child process inherits it.
release_candidate() { printf '%s' "$TOKEN" | node "$RC_SCRIPT" "$@"; }
open_release_candidate() {
  release_candidate open --repo "$PUBLISH_REPO" --tag "$TAG" --target "$PUBLISH_TARGET" --source-repo "$SOURCE_REPO" \
    --commit "$COMMIT" --prerelease "$RELEASE_PRERELEASE" --platform macos --conflicts "$MAC_ASSET_NAMES"
}
if [[ "${CORTEX_BUILD_ONLY:-}" != 1 ]]; then
  [[ -f "$RC_SCRIPT" ]] || { echo "release candidate helper missing: $RC_SCRIPT" >&2; exit 1; }
  echo "CORTEX_BUILDER_PHASE=Opening release candidate"
  # Opening before the build fails fast on a tag that is already released, and
  # gives the Windows run the same draft to upload into.
  open_release_candidate >/dev/null
fi

VERSION_FILE="$ROOT/version.json"
VERSION_BACKUP="$(mktemp)"
PACKAGE_FILE="$ROOT/package.json"
CURL_CONFIG="$(mktemp)"
DMG_OUT=""
cp "$VERSION_FILE" "$VERSION_BACKUP"
chmod 600 "$CURL_CONFIG"
printf 'header = "Authorization: Bearer %s"\n' "$TOKEN" > "$CURL_CONFIG"
cleanup() {
  cp "$VERSION_BACKUP" "$VERSION_FILE"
  rm -f "$VERSION_BACKUP" "$CURL_CONFIG"
  [[ -z "$DMG_OUT" ]] || rm -rf "$DMG_OUT"
  unset SENTRY_UPLOAD_TOKEN
}
trap cleanup EXIT

if [[ "${CORTEX_BUILDER_RELEASE:-}" != 1 ]]; then
  bun scripts/configure-w3i-release-identity.ts "$PACKAGE_FILE"
fi

VERSION="${TAG#${PROFILE_ID}-}"
BUILT_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
# publishRepo pins the built app to the release channel it is published to, so
# a build released to one dist repository never offers itself another one's
# releases (lib/app-updater.ts).
node -e 'const fs=require("fs");fs.writeFileSync(process.argv[1],`${JSON.stringify({tag:process.argv[2],commit:process.argv[3],builtAt:process.argv[4],publishRepo:process.argv[5]},null,2)}\n`)' "$VERSION_FILE" "$VERSION" "$COMMIT" "$BUILT_AT" "$PUBLISH_REPO"

echo "CORTEX_BUILDER_PHASE=Installing dependencies"
# PyAutoGUI is an optional runtime fallback and importing it can wait on the
# macOS window server. A release build neither uses nor packages its generated
# venv, so remove only that managed directory and make setup skip reprovisioning
# it during bun's lifecycle hook.
PYAUTOGUI_VENV="$ROOT/scripts/computer-mcp/.venv"
if [[ -d "$PYAUTOGUI_VENV" && "$PYAUTOGUI_VENV" == "$ROOT/scripts/computer-mcp/.venv" ]]; then
  rm -rf "$PYAUTOGUI_VENV"
fi
# bun cannot download a private GitHub dependency (it sends no token). While
# @cortex/miniapp-cli-sdk is private, install first with
# scripts/install-with-local-sdk.sh and set CORTEX_RELEASE_SKIP_INSTALL=1 to reuse
# that node_modules instead of running the frozen install.
if [[ "${CORTEX_RELEASE_SKIP_INSTALL:-0}" == 1 ]]; then
  [[ -d "$ROOT/node_modules" ]] || { echo "CORTEX_RELEASE_SKIP_INSTALL=1 needs an installed node_modules (run scripts/install-with-local-sdk.sh)" >&2; exit 1; }
  echo "Skipping bun install by request (CORTEX_RELEASE_SKIP_INSTALL=1): reusing node_modules." >&2
else
  CI=1 PYAUTOGUI_PYTHON=/nonexistent bun install --frozen-lockfile
fi
# electron-builder silently skips Skyreverse when nothing is staged. Clear the
# stage first so a binary left by an earlier build can never ship.
rm -rf "$ROOT/build-resources/skyreverse"
if [[ "$BUNDLE_SKYREVERSE" == 1 ]]; then
  echo "CORTEX_BUILDER_PHASE=Building Skyreverse"
  "$ROOT/native/skyreverse/tools/build-release.sh" --locked
  node scripts/prepare-skyreverse.mjs --target mac-arm64 --bin "$ROOT/native/skyreverse/target/release/skyreverse"
fi
echo "CORTEX_BUILDER_PHASE=Building $PACKAGED_PRODUCT_NAME"
if [[ "${SIGNED:-}" == 1 ]]; then node scripts/build-macos-architectures.mjs --arch "$RELEASE_ARCH"; else CSC_IDENTITY_AUTO_DISCOVERY=false node scripts/build-macos-architectures.mjs --arch "$RELEASE_ARCH"; fi

if [[ "$SENTRY_SOURCE_MAPS" == 1 && -n "$SENTRY_UPLOAD_TOKEN" ]]; then
  echo "CORTEX_BUILDER_PHASE=Uploading exact-build Sentry source maps"
  SENTRY_AUTH_TOKEN="$SENTRY_UPLOAD_TOKEN" SENTRY_LOG_LEVEL=error bun run sentry:upload-sourcemaps --required
fi

echo "CORTEX_BUILDER_PHASE=Packaging release assets"
APP_ASSETS=()
for target_arch in arm64 x64; do
  [[ "$RELEASE_ARCH" == both || "$RELEASE_ARCH" == "$target_arch" ]] || continue
  outdir=mac
  [[ "$target_arch" == arm64 ]] && outdir=mac-arm64
  APP="dist-electron/$outdir/$PACKAGED_PRODUCT_NAME.app"
  [[ -d "$APP" ]] || { echo "no $target_arch app was produced at $APP" >&2; exit 1; }
  ACTUAL_APP_ID="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$APP/Contents/Info.plist")"
  [[ "$ACTUAL_APP_ID" == "$PACKAGED_APP_ID" ]] || { echo "unexpected packaged W3I/Develop identity: $ACTUAL_APP_ID" >&2; exit 1; }
  node scripts/verify-git-review-packaged.mjs "$APP" --expected-commit "$COMMIT"
  if [[ "$BUNDLE_SKYREVERSE" == 1 && "$target_arch" == arm64 ]]; then
    [[ -x "$APP/Contents/Resources/skyreverse/skyreverse" ]] || { echo "Skyreverse is missing from $APP" >&2; exit 1; }
  fi
  asset="$ASSET_PREFIX-$target_arch.zip"
  rm -f "$asset"
  ditto -c -k --keepParent "$APP" "$asset"
  APP_ASSETS+=("$asset")
  EMBEDDED_TAG="$(unzip -p "$asset" "$PACKAGED_PRODUCT_NAME.app/Contents/Resources/standalone/version.json" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).tag||""))')"
  EMBEDDED_COMMIT="$(unzip -p "$asset" "$PACKAGED_PRODUCT_NAME.app/Contents/Resources/standalone/version.json" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).commit||""))')"
  [[ "$EMBEDDED_TAG" == "$VERSION" ]] || { echo "$asset packaged tag is '$EMBEDDED_TAG', expected '$VERSION'" >&2; exit 1; }
  [[ "$EMBEDDED_COMMIT" == "$COMMIT" ]] || { echo "$asset packaged commit is '$EMBEDDED_COMMIT', expected '$COMMIT'" >&2; exit 1; }
done
[[ "${CORTEX_BUILD_ONLY:-}" != 1 ]] || { echo "Debug build complete; no release published."; exit 0; }
rm -f support.tar.gz
# The shared builder stages only tracked runtime inputs through the standalone
# copy policy and adds the runtime-only manifest, normalized lock and
# support-runtime.json that setup.command needs for its staged install. A plain
# tar of the working tree also shipped untracked local files such as the Pocket
# model weights, and setup then fell back to a full dependency install.
bun run verify:support-bundle
node scripts/build-support-bundle.mjs support.tar.gz

api() { curl --fail --silent --show-error --config "$CURL_CONFIG" -H 'X-GitHub-Api-Version: 2022-11-28' -H 'Accept: application/vnd.github+json' "$@"; }
repo_json="$(api "https://api.github.com/repos/$PUBLISH_REPO")"
DMG_PATH=""
if [[ "$BUILD_DMG" == 1 ]]; then
  [[ "$(jq -r '.private' <<<"$repo_json")" == false ]] || { echo "DMG installer publishing is supported only for public repositories" >&2; exit 1; }
  echo "CORTEX_BUILDER_PHASE=Building DMG installer"
  DMG_OUT="$(mktemp -d)"
  build_dmg_installer() {
    INSTALL_URL="https://github.com/$PUBLISH_REPO/releases/download/$TAG/install.sh" \
    INSTALL_REPO="$PUBLISH_REPO" \
    INSTALL_TAG="$TAG" \
    INSTALLER_OUT_DIR="$DMG_OUT" \
      /bin/bash "$DMG_BUILDER"
  }
  if [[ "${SIGNED:-}" == 1 ]]; then
    REQUIRE_NOTARIZATION=1 build_dmg_installer
  else
    SIGN_ID="" build_dmg_installer
  fi
  DMG_PATH="$DMG_OUT/W3I Installer.dmg"
  [[ -f "$DMG_PATH" ]] || { echo "DMG builder did not produce W3I Installer.dmg" >&2; exit 1; }
fi
DMG_ASSET_NAME=W3I-Installer.dmg
replace_asset() {
  local repo="$1" id="$2" file="$3" name="$4" label="${5:-}" asset_id response
  while IFS= read -r asset_id; do [[ -z "$asset_id" ]] || api -X DELETE "https://api.github.com/repos/$repo/releases/assets/$asset_id"; done < <(api "https://api.github.com/repos/$repo/releases/$id/assets" | jq -r --arg name "$name" '.[] | select(.name == $name) | .id')
  response="$(curl --fail --silent --show-error --config "$CURL_CONFIG" -X POST -H 'X-GitHub-Api-Version: 2022-11-28' -H 'Accept: application/vnd.github+json' -H 'Content-Type: application/octet-stream' --data-binary "@$file" "https://uploads.github.com/repos/$repo/releases/$id/assets?name=$name${label:+&label=$label}")"
  echo "uploaded $(jq -r '.browser_download_url' <<<"$response")" >&2
  printf '%s\n' "$response"
}

echo "CORTEX_BUILDER_PHASE=Uploading to release candidate"
candidate="$(open_release_candidate)"
release="$(jq -r '.id' <<<"$candidate")"
app_assets='{}'
for asset in "${APP_ASSETS[@]}"; do
  response="$(replace_asset "$PUBLISH_REPO" "$release" "$asset" "$asset")"
  app_assets="$(jq -c --arg name "$asset" --argjson asset "$response" '. + {($name):$asset}' <<<"$app_assets")"
done
# support.tar.gz is shared with Windows and built from this same commit (the
# release candidate verified the source marker): the first platform to upload
# it wins, and the other keeps it rather than swapping a bundle that installs or
# the Windows checksum list already use. Finalize matches that list to it.
support_asset="$(release_candidate asset --repo "$PUBLISH_REPO" --id "$release" --name support.tar.gz)"
if [[ "$support_asset" == null ]]; then
  support_asset="$(replace_asset "$PUBLISH_REPO" "$release" support.tar.gz support.tar.gz macos)"
else
  echo "kept existing $(jq -r '.browser_download_url' <<<"$support_asset")" >&2
fi
dmg_asset='null'
if [[ "$BUILD_DMG" == 1 ]]; then
  dmg_asset="$(replace_asset "$PUBLISH_REPO" "$release" "$DMG_PATH" "$DMG_ASSET_NAME")"
fi
# install.sh goes last: the release candidate treats it as "macOS finished".
install_asset="$(replace_asset "$PUBLISH_REPO" "$release" "$INSTALL_ASSET" install.sh)"
echo "CORTEX_BUILDER_PHASE=Publishing GitHub release"
status="$(release_candidate finalize --repo "$PUBLISH_REPO" --id "$release" --tag "$TAG" --product "$ASSET_PREFIX" \
  --require "$RELEASE_REQUIRE" --prerelease "$RELEASE_PRERELEASE" --installers "$RELEASE_INSTALLERS" --make-latest "$MAKE_LATEST")"
release_url="$(jq -r '.url' <<<"$status")"
result="$(jq -nc \
  --arg repo "$PUBLISH_REPO" \
  --arg sourceRepo "$SOURCE_REPO" \
  --arg tag "$TAG" \
  --arg commit "$COMMIT" \
  --arg releaseUrl "$release_url" \
  --argjson private "$(jq -r '.private' <<<"$repo_json")" \
  --argjson appAssets "$app_assets" \
  --argjson supportAsset "$support_asset" \
  --argjson installAsset "$install_asset" \
  --argjson dmgAsset "$dmg_asset" \
  --argjson status "$status" \
  '{repo:$repo,sourceRepo:$sourceRepo,tag:$tag,commit:$commit,releaseUrl:$releaseUrl,private:$private,published:$status.published,waitingFor:$status.waiting,assets:($appAssets + {support:$supportAsset,install:$installAsset,dmg:$dmgAsset})}')"
echo "$release_url"
echo "CORTEX_BUILDER_RESULT=$result"
