#!/bin/bash
# CallBot — verified prebuilt macOS release installer.
#
# Cortex runs this bundled copy after the App Store subscription gate. The
# script downloads only an immutable release manifest and its exact app archive
# for this Mac's architecture (Apple Silicon arm64 or Intel x64) from a fixed
# public distribution repository. Xcode, source checkout,
# npm install, and native compilation are deliberately absent from this path.
#
# Pre-release testing: CALLBOT_LOCAL_RELEASE_DIR may point at a directory made
# by the CallBot repository's `npm run build-macos-release -- <dir>`. The
# manifest and archive are then read from that directory instead of GitHub;
# every manifest, digest, bundle, and native-payload check below still applies.

set -euo pipefail

PUBLIC_REPO="${CALLBOT_PUBLIC_REPO:-thisiscortex/callbot-dist}"
VERSION="${CALLBOT_VERSION:-}"
EXPECTED_APP_NAME="${CALLBOT_EXPECTED_APP_NAME:-CallBot}"
EXPECTED_BUNDLE_ID="${CALLBOT_EXPECTED_BUNDLE_ID:-com.agentsmarketcap.callbot}"
EXPECTED_QUALIFICATION="${CALLBOT_EXPECTED_QUALIFICATION:-prebuilt}"
NODE_BIN="${CALLBOT_NODE_BIN:-$(command -v node || true)}"
DATA_DIR="${CALLBOT_INSTALLER_DATA_DIR:-$HOME/Library/Application Support/CallBot-installer}"
LOCAL_RELEASE_DIR="${CALLBOT_LOCAL_RELEASE_DIR:-}"

mkdir -p "$DATA_DIR"
LOG_FILE="$DATA_DIR/install.log"
exec > >(tee "$LOG_FILE") 2>&1
echo "CallBot verified release installer — $(date)"

ok() { printf '  \033[32m✓\033[0m %s\n' "$1"; }
step() { printf '\n\033[1m▶ %s\033[0m\n' "$1"; }
die() {
  printf '\033[31m✗ %s\033[0m\n' "$1" >&2
  printf '\033[31m  Full log: %s\033[0m\n' "$LOG_FILE" >&2
  exit 1
}

retry() {
  local attempts="$1"
  shift
  local n=1
  until "$@"; do
    if [[ "$n" -ge "$attempts" ]]; then return 1; fi
    n=$((n + 1))
    sleep $((n * 2))
  done
}

[[ "$(uname -s)" == "Darwin" ]] || die "CallBot currently supports macOS only"
# hw.optional.arm64 reports the hardware even when this script runs under
# Rosetta, where `uname -m` would claim x86_64 on an Apple Silicon Mac.
if [[ "$(/usr/sbin/sysctl -n hw.optional.arm64 2>/dev/null || true)" == "1" ]]; then
  RELEASE_TARGET="darwin-arm64"
  MANIFEST_NAME="callbot-release.json"
  EXPECTED_ARTIFACT="CallBot-arm64.zip"
  MACHO_ARCH="arm64"
elif [[ "$(uname -m)" == "x86_64" ]]; then
  RELEASE_TARGET="darwin-x64"
  MANIFEST_NAME="callbot-release-x64.json"
  EXPECTED_ARTIFACT="CallBot-x64.zip"
  MACHO_ARCH="x86_64"
else
  die "CallBot supports Apple Silicon (arm64) and Intel (x86_64) Macs only"
fi
[[ "$PUBLIC_REPO" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || die "invalid CallBot distribution repository"
APP_NAME_RE='^[A-Za-z0-9._ -]{1,80}$'
[[ "$EXPECTED_APP_NAME" =~ $APP_NAME_RE ]] || die "invalid expected CallBot application name"
[[ "$EXPECTED_BUNDLE_ID" =~ ^[A-Za-z0-9.-]{1,160}$ ]] || die "invalid expected CallBot bundle id"
[[ "$EXPECTED_QUALIFICATION" == "prebuilt" || "$EXPECTED_QUALIFICATION" == "development" ]] \
  || die "invalid release qualification policy"
[[ -n "$NODE_BIN" && -x "$NODE_BIN" ]] || die "the Cortex-bundled JavaScript runtime is unavailable"
command -v curl >/dev/null 2>&1 || die "curl is required"
[[ -x /usr/bin/ditto && -x /usr/bin/shasum ]] || die "required macOS archive tools are unavailable"

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
MANIFEST="$WORK/$MANIFEST_NAME"
ARCHIVE="$WORK/$EXPECTED_ARTIFACT"

step "Resolving verified release"
if [[ -n "$LOCAL_RELEASE_DIR" ]]; then
  [[ "$LOCAL_RELEASE_DIR" == /* && -d "$LOCAL_RELEASE_DIR" && ! -L "$LOCAL_RELEASE_DIR" ]] \
    || die "CALLBOT_LOCAL_RELEASE_DIR must be an absolute path to a local release directory"
  LOCAL_MANIFEST="$LOCAL_RELEASE_DIR/$MANIFEST_NAME"
  [[ -f "$LOCAL_MANIFEST" && ! -L "$LOCAL_MANIFEST" ]] \
    || die "the local release has no $MANIFEST_NAME for $RELEASE_TARGET"
  # The local manifest names its own channel; it is still validated below
  # against the expected app identity, qualification, and artifact digest.
  LOCAL_CHANNEL="$("$NODE_BIN" -e 'const m=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.stdout.write(`${m.distributionRepo}\t${m.releaseTag}\n`)' "$LOCAL_MANIFEST")" \
    || die "the local CallBot release manifest is unreadable"
  IFS=$'\t' read -r PUBLIC_REPO TAG <<< "$LOCAL_CHANNEL"
  [[ "$PUBLIC_REPO" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || die "the local release names an invalid distribution repository"
elif [[ -n "$VERSION" ]]; then
  TAG="$VERSION"
else
  EFFECTIVE_URL="$(retry 3 curl -fsSL --proto '=https' --tlsv1.2 -o /dev/null -w '%{url_effective}' \
    "https://github.com/${PUBLIC_REPO}/releases/latest")" || die "could not resolve the latest CallBot release"
  TAG="${EFFECTIVE_URL##*/tag/}"
fi
[[ "$TAG" =~ ^callbot-v[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "the CallBot release tag is invalid"
if [[ -n "$LOCAL_RELEASE_DIR" ]]; then
  ok "LOCAL release $PUBLIC_REPO@$TAG ($RELEASE_TARGET) from $LOCAL_RELEASE_DIR"
else
  ok "release $PUBLIC_REPO@$TAG ($RELEASE_TARGET)"
fi

if [[ -n "$LOCAL_RELEASE_DIR" ]]; then
  step "Reading local release manifest"
  /bin/cp "$LOCAL_MANIFEST" "$MANIFEST" || die "could not read the local CallBot release manifest"
else
  step "Downloading release manifest"
  MANIFEST_URL="https://github.com/${PUBLIC_REPO}/releases/download/${TAG}/${MANIFEST_NAME}"
  retry 3 curl -fL --proto '=https' --tlsv1.2 --progress-bar \
    --connect-timeout 15 --speed-limit 1024 --speed-time 30 \
    "$MANIFEST_URL" -o "$MANIFEST" || die "could not download the CallBot release manifest ($MANIFEST_NAME); this release may not include a $RELEASE_TARGET build"
fi
[[ -f "$MANIFEST" && ! -L "$MANIFEST" ]] || die "the CallBot release manifest is unsafe"

cat > "$WORK/validate-manifest.js" <<'NODE'
'use strict';
const fs = require('fs');
function fail(message) { throw new Error(message); }
function exact(value, keys, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(`${label} must be an object`);
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) {
    fail(`${label} has unexpected fields`);
  }
}
const [manifestPath, repo, tag, appName, bundleId, expectedQualification, target, artifact] = process.argv.slice(2);
const raw = fs.readFileSync(manifestPath);
if (raw.length < 2 || raw.length > 64 * 1024) fail('manifest size is invalid');
const manifest = JSON.parse(raw.toString('utf8'));
exact(manifest, [
  'schemaVersion', 'productId', 'target', 'releaseTag', 'sourceCommit',
  'distributionRepo', 'qualification', 'app',
], 'manifest');
exact(manifest.app, ['artifact', 'bytes', 'sha256', 'bundleName', 'bundleId'], 'manifest app');
if (manifest.schemaVersion !== 1 || manifest.productId !== 'callbot' || manifest.target !== target) fail('manifest identity is invalid');
if (manifest.releaseTag !== tag || manifest.distributionRepo !== repo) fail('manifest release channel does not match the request');
if (!/^[a-f0-9]{40}$/.test(manifest.sourceCommit)) fail('manifest source commit is invalid');
if (!['prebuilt', 'development'].includes(manifest.qualification)) fail('manifest qualification is invalid');
if (manifest.qualification !== expectedQualification) fail('manifest qualification does not match the selected CallBot channel');
if (manifest.app.artifact !== artifact) fail('manifest app artifact is invalid');
if (!Number.isSafeInteger(manifest.app.bytes) || manifest.app.bytes < 1024 || manifest.app.bytes > 4 * 1024 * 1024 * 1024) fail('manifest app size is invalid');
if (!/^[a-f0-9]{64}$/.test(manifest.app.sha256)) fail('manifest app checksum is invalid');
if (manifest.app.bundleName !== appName || manifest.app.bundleId !== bundleId) fail('manifest app identity does not match the selected CallBot channel');
for (const value of [manifest.app.artifact, manifest.app.bundleName, manifest.app.bundleId]) {
  if (/\r|\n|\t/.test(value)) fail('manifest contains an unsafe string');
}
process.stdout.write([
  manifest.app.artifact,
  String(manifest.app.bytes),
  manifest.app.sha256,
  manifest.app.bundleName,
  manifest.app.bundleId,
  manifest.qualification,
].join('\t') + '\n');
NODE

SUMMARY="$WORK/manifest.tsv"
"$NODE_BIN" "$WORK/validate-manifest.js" "$MANIFEST" "$PUBLIC_REPO" "$TAG" \
  "$EXPECTED_APP_NAME" "$EXPECTED_BUNDLE_ID" "$EXPECTED_QUALIFICATION" \
  "$RELEASE_TARGET" "$EXPECTED_ARTIFACT" > "$SUMMARY" \
  || die "the CallBot release manifest failed validation"
IFS=$'\t' read -r ARTIFACT EXPECTED_BYTES EXPECTED_SHA APP_NAME BUNDLE_ID QUALIFICATION < "$SUMMARY"
[[ "$ARTIFACT" == "$EXPECTED_ARTIFACT" ]] || die "the CallBot release manifest is incomplete"
ok "manifest verified ($QUALIFICATION)"

if [[ -n "$LOCAL_RELEASE_DIR" ]]; then
  step "Reading local CallBot archive"
  LOCAL_ARCHIVE="$LOCAL_RELEASE_DIR/$ARTIFACT"
  [[ -f "$LOCAL_ARCHIVE" && ! -L "$LOCAL_ARCHIVE" ]] || die "the local release is missing $ARTIFACT"
  /bin/cp "$LOCAL_ARCHIVE" "$ARCHIVE" || die "could not read the local CallBot archive"
else
  step "Downloading prebuilt CallBot"
  ARCHIVE_URL="https://github.com/${PUBLIC_REPO}/releases/download/${TAG}/${ARTIFACT}"
  retry 3 curl -fL --proto '=https' --tlsv1.2 --progress-bar \
    --connect-timeout 15 --speed-limit 1024 --speed-time 30 \
    "$ARCHIVE_URL" -o "$ARCHIVE" || die "could not download the prebuilt CallBot application"
fi
[[ -f "$ARCHIVE" && ! -L "$ARCHIVE" ]] || die "the downloaded CallBot archive is unsafe"

step "Verifying release"
ACTUAL_BYTES="$(wc -c < "$ARCHIVE" | tr -d ' ')"
[[ "$ACTUAL_BYTES" == "$EXPECTED_BYTES" ]] || die "the CallBot archive has an unexpected size"
ACTUAL_SHA="$(/usr/bin/shasum -a 256 "$ARCHIVE" | awk '{print $1}')"
[[ "$ACTUAL_SHA" == "$EXPECTED_SHA" ]] || die "the CallBot archive failed SHA-256 verification"

mkdir -p "$WORK/app"
/usr/bin/ditto -x -k "$ARCHIVE" "$WORK/app" || die "could not extract the CallBot archive"
SOURCE_APP="$WORK/app/${APP_NAME}.app"
[[ -d "$SOURCE_APP" && ! -L "$SOURCE_APP" ]] || die "the release does not contain the expected ${APP_NAME}.app"
[[ "$(find "$WORK/app" -mindepth 1 -maxdepth 1 -type d -name '*.app' | wc -l | tr -d ' ')" == "1" ]] \
  || die "the CallBot archive contains an unexpected application layout"

INFO_PLIST="$SOURCE_APP/Contents/Info.plist"
PACKAGED_BUNDLE_ID="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$INFO_PLIST" 2>/dev/null || true)"
[[ "$PACKAGED_BUNDLE_ID" == "$BUNDLE_ID" ]] || die "the CallBot bundle id does not match the verified manifest"
APP_EXECUTABLE="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$INFO_PLIST" 2>/dev/null || true)"
[[ -n "$APP_EXECUTABLE" && "$APP_EXECUTABLE" != */* ]] || die "the CallBot application executable is invalid"
[[ -x "$SOURCE_APP/Contents/MacOS/$APP_EXECUTABLE" ]] || die "the CallBot application executable is missing"
/usr/bin/file -b "$SOURCE_APP/Contents/MacOS/$APP_EXECUTABLE" | grep -q "$MACHO_ARCH" \
  || die "the CallBot application was built for the wrong architecture"
RUNTIME_ROOT="$SOURCE_APP/Contents/Resources/app"
PROCESS_TAP="$RUNTIME_ROOT/native/coreaudio-process-tap/build/coreaudio-process-tap"
OUTPUT_PLAYER="$RUNTIME_ROOT/native/coreaudio-output-player/build/coreaudio-output-player"
DRIVER_SOURCE="$RUNTIME_ROOT/native/botmic-driver/build/WAAudioBridge.driver"
for helper in "$PROCESS_TAP" "$OUTPUT_PLAYER"; do
  [[ -f "$helper" && -x "$helper" && ! -L "$helper" ]] || die "the release is missing a prebuilt native audio helper"
  /usr/bin/file -b "$helper" | grep -q "$MACHO_ARCH" || die "the release contains a native helper for the wrong architecture"
done
[[ -d "$DRIVER_SOURCE" && ! -L "$DRIVER_SOURCE" ]] || die "the release is missing the prebuilt WA Audio Bridge driver"
DRIVER_INFO="$DRIVER_SOURCE/Contents/Info.plist"
DRIVER_EXECUTABLE="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$DRIVER_INFO" 2>/dev/null || true)"
[[ -n "$DRIVER_EXECUTABLE" && "$DRIVER_EXECUTABLE" != */* ]] || die "the prebuilt WA Audio Bridge driver is invalid"
[[ -x "$DRIVER_SOURCE/Contents/MacOS/$DRIVER_EXECUTABLE" ]] || die "the prebuilt WA Audio Bridge driver executable is missing"
/usr/bin/file -b "$DRIVER_SOURCE/Contents/MacOS/$DRIVER_EXECUTABLE" | grep -q "$MACHO_ARCH" \
  || die "the WA Audio Bridge driver was built for the wrong architecture"
ok "size, checksum, identity, driver, and $MACHO_ARCH native payload verified"

APP_PATH="/Applications/${APP_NAME}.app"
DRIVER_DEST="/Library/Audio/Plug-Ins/HAL/WAAudioBridge.driver"

# Everything that needs root runs as one block behind the standard macOS
# administrator prompt, so the user is asked exactly once. The block travels as
# an argument, never as a file another process could rewrite before it runs.
run_as_admin() {
  /usr/bin/osascript \
    -e 'on run argv' \
    -e 'do shell script "/bin/bash -c " & quoted form of (item 1 of argv) with prompt (item 2 of argv) with administrator privileges without altering line endings' \
    -e 'end run' "$1" "$2"
}
# Identical files that CoreAudio has already loaded need no swap and no restart.
driver_is_current() {
  [[ -d "$DRIVER_DEST" ]] || return 1
  /usr/bin/diff -rq "$DRIVER_SOURCE" "$DRIVER_DEST" >/dev/null 2>&1 || return 1
  [[ "$(system_profiler SPAudioDataType 2>/dev/null)" == *"WA Bot Mic 2ch"* ]]
}
# Chromium-based apps (Chrome/Meet, Slack, Electron) keep audio in a helper
# process that can stay silent after a CoreAudio restart; ending it, as the
# user, makes the app start a new one.
refresh_app_audio() {
  sleep 2
  pkill -u "$(id -u)" -f 'utility-sub-type=audio[.]mojom[.]AudioService' >/dev/null 2>&1 || true
}
finish_install() {
  local status=$?
  if [[ "$INSTALL_COMMITTED" != true ]]; then
    if [[ "$APP_SWAPPED" == true ]]; then rm -rf "$APP_PATH"; fi
    if [[ -d "$APP_BACKUP" ]]; then mv "$APP_BACKUP" "$APP_PATH"; fi
    if [[ "$DRIVER_SWAPPED" == true ]]; then rm -rf "$DRIVER_DEST"; fi
    if [[ -d "$DRIVER_BACKUP" ]]; then mv "$DRIVER_BACKUP" "$DRIVER_DEST"; fi
    if [[ "$DRIVER_SWAPPED" == true ]]; then killall coreaudiod >/dev/null 2>&1 || true; fi
  else
    rm -rf "$APP_BACKUP" "$DRIVER_BACKUP"
  fi
  rm -rf "$APP_STAGE" "$DRIVER_STAGE"
  return "$status"
}
# Runs as root. Stage on the destination volumes before touching the installed
# app/driver. A failed replacement restores both; runtime data lives outside.
install_as_root() {
  set -euo pipefail
  APP_STAGE="${APP_PATH}.cortex-new-$$"
  APP_BACKUP="${APP_PATH}.cortex-backup-$$"
  DRIVER_STAGE="${DRIVER_DEST}.cortex-new-$$"
  DRIVER_BACKUP="${DRIVER_DEST}.cortex-backup-$$"
  APP_SWAPPED=false
  DRIVER_SWAPPED=false
  INSTALL_COMMITTED=false
  for destination in "$APP_STAGE" "$APP_BACKUP" "$DRIVER_STAGE" "$DRIVER_BACKUP"; do
    [[ ! -e "$destination" && ! -L "$destination" ]] || die "a staging or recovery bundle already exists: $destination"
  done
  trap finish_install EXIT
  ditto "$SOURCE_APP" "$APP_STAGE" || die "could not stage the CallBot application"
  if [[ "$DRIVER_CURRENT" != true ]]; then
    ditto "$DRIVER_SOURCE" "$DRIVER_STAGE" || die "could not stage the audio driver"
    chown -R root:wheel "$DRIVER_STAGE" || die "could not set audio driver ownership"
    chmod -R go-w "$DRIVER_STAGE" || die "could not protect the audio driver"
  fi
  # This credential-free release channel removes quarantine only after verification.
  xattr -dr com.apple.quarantine "$APP_STAGE" 2>/dev/null || true

  step "Installing prebuilt ${APP_NAME}.app"
  if [[ -e "$APP_PATH" ]]; then mv "$APP_PATH" "$APP_BACKUP" || die "could not preserve the installed CallBot app"; fi
  mv "$APP_STAGE" "$APP_PATH" || die "could not replace the CallBot app"
  APP_SWAPPED=true
  ok "installed $APP_PATH"

  step "Installing prebuilt WA Audio Bridge driver"
  if [[ "$DRIVER_CURRENT" == true ]]; then
    INSTALL_COMMITTED=true
    ok "audio driver is already up to date; CoreAudio was not restarted"
  else
    if [[ -e "$DRIVER_DEST" ]]; then mv "$DRIVER_DEST" "$DRIVER_BACKUP" || die "could not preserve the audio driver"; fi
    mv "$DRIVER_STAGE" "$DRIVER_DEST" || die "could not replace the audio driver"
    DRIVER_SWAPPED=true
    killall coreaudiod >/dev/null 2>&1 || true
    [[ -d "$DRIVER_DEST" ]] || die "the WA Audio Bridge driver was not installed"
    INSTALL_COMMITTED=true
    ok "installed $DRIVER_DEST"
    ok "CoreAudio restarted; if an app has no sound, quit and reopen it"
  fi
}

DRIVER_CURRENT=false
if driver_is_current; then DRIVER_CURRENT=true; fi
/usr/bin/osascript -e "tell application \"${APP_NAME}\" to quit" >/dev/null 2>&1 || true
sleep 1
pkill -x "$APP_NAME" >/dev/null 2>&1 || true

ROOT_SCRIPT="$(
  declare -p APP_NAME APP_PATH DRIVER_DEST SOURCE_APP DRIVER_SOURCE DRIVER_CURRENT LOG_FILE
  declare -f step ok die finish_install install_as_root
  echo install_as_root
)"
step "Requesting administrator access (approve the macOS dialog)"
AUDIO_PID="$(pgrep -x coreaudiod || true)"
ADMIN_STATUS=0
run_as_admin "$ROOT_SCRIPT" "Cortex needs administrator access to install CallBot and its audio driver." \
  2>"$WORK/admin.err" || ADMIN_STATUS=$?
# A rollback restarts CoreAudio too, so check what happened rather than the plan.
if [[ "$(pgrep -x coreaudiod || true)" != "$AUDIO_PID" ]]; then refresh_app_audio; fi
if [[ "$ADMIN_STATUS" != 0 ]]; then
  if grep -q -- '(-128)' "$WORK/admin.err"; then
    echo "Administrator authorization was cancelled." >&2
    exit 87
  fi
  cat "$WORK/admin.err" >&2
  die "the CallBot installation failed; the previous version was left in place"
fi
# Swapping the bundle can drop the app from Spotlight until it is re-imported.
/usr/bin/mdimport "$APP_PATH" >/dev/null 2>&1 || true

step "CallBot installation complete"
cat <<EOF

${APP_NAME} ${TAG} is installed from a verified prebuilt release.
No source checkout, npm dependency install, Xcode, Swift compiler, or local
native build was used on this Mac.

Open ${APP_NAME} and follow its setup steps.
Full log: $LOG_FILE
EOF
