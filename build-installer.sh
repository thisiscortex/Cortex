#!/usr/bin/env bash
#
# Build a double-clickable, W3I-branded macOS installer (.app in a .dmg).
# The .app is a small native Swift/Cocoa front-end: a dark window with the W3I
# logo and an emerald gradient progress bar. It runs the embedded W3I installer and
# advances the bar one notch per "▶ <phase>" marker the installer prints.
#
set -euo pipefail

# ---- Config -----------------------------------------------------------------
APP_NAME="Install W3I"
DMG_VOLNAME="W3I Installer"
HERE="$(cd "$(dirname "$0")" && pwd)"
OFFICIAL_REPO="$(node "$HERE/scripts/release-repository.mjs")"
INSTALL_REPO="${INSTALL_REPO:-$OFFICIAL_REPO}"
INSTALL_URL="${INSTALL_URL:-https://raw.githubusercontent.com/$INSTALL_REPO/main/install.sh}"
INSTALL_TAG="${INSTALL_TAG:-}"
INSTALL_PIN="${INSTALL_PIN:-}"
BUNDLE_ID="com.appfactory123.w3i.installer"
SWIFT_SRC="$HERE/installer/CortexInstaller.swift"
PREFLIGHT_SRC="$HERE/installer/runtime-preflight.sh"
LOGO_SRC="$HERE/assets/icon.png"
OUT_DIR="${INSTALLER_OUT_DIR:-$HERE/dist}"
# Signing identity: an explicitly set SIGN_ID wins, including an empty value
# that requests ad-hoc signing. When it is unset, auto-detect Developer ID.
if [[ "${SIGN_ID+x}" != x ]]; then
  SIGN_ID="$(security find-identity -v -p codesigning 2>/dev/null \
    | sed -n 's/.*"\(Developer ID Application: .*\)"/\1/p' | head -1)"
fi
# Notarization creds (optional). Put them in signing/notary.env (gitignored),
# or point CORTEX_SIGNING_DIR at a user-selected folder:
#   NOTARY_P8=signing/AuthKey.p8
#   NOTARY_KEY_ID=XXXXXXXXXX
#   NOTARY_ISSUER_ID=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
SIGNING_DIR="${CORTEX_SIGNING_DIR:-$HERE/signing}"
if [[ -n "${CORTEX_SIGNING_DIR:-}" ]]; then
  [[ "$SIGNING_DIR" == /* && -d "$SIGNING_DIR" ]] \
    || { echo "CORTEX_SIGNING_DIR must be an absolute signing folder" >&2; exit 1; }
fi
NOTARY_ENV="$SIGNING_DIR/notary.env"
[ -f "$NOTARY_ENV" ] && . "$NOTARY_ENV"
REQUIRE_NOTARIZATION="${REQUIRE_NOTARIZATION:-0}"
[[ "$REQUIRE_NOTARIZATION" == 0 || "$REQUIRE_NOTARIZATION" == 1 ]] \
  || { echo "REQUIRE_NOTARIZATION must be 0 or 1" >&2; exit 1; }
# -----------------------------------------------------------------------------

[ -f "$SWIFT_SRC" ] || { echo "missing $SWIFT_SRC" >&2; exit 1; }
[ -f "$LOGO_SRC" ]  || { echo "missing $LOGO_SRC"  >&2; exit 1; }
[ -f "$PREFLIGHT_SRC" ] || { echo "missing $PREFLIGHT_SRC" >&2; exit 1; }
[[ "$INSTALL_URL" =~ ^https://github\.com/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+/releases/download/w3i-v[0-9]+\.[0-9]+\.[0-9]+/install\.sh$ \
   || "$INSTALL_URL" =~ ^https://raw\.githubusercontent\.com/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+/[A-Za-z0-9_.\/-]+/install\.sh$ ]] \
  || { echo "INSTALL_URL must be a trusted GitHub install.sh URL" >&2; exit 1; }
[[ "$INSTALL_REPO" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || { echo "INSTALL_REPO must be owner/repo" >&2; exit 1; }
[[ -z "$INSTALL_PIN" || "$INSTALL_PIN" == 1 ]] || { echo "INSTALL_PIN must be empty or 1" >&2; exit 1; }
[[ -z "$INSTALL_TAG" || "$INSTALL_TAG" =~ ^w3i-v[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "INSTALL_TAG must be w3i-vX.Y.Z" >&2; exit 1; }
[[ "$OUT_DIR" == /* ]] || { echo "INSTALLER_OUT_DIR must be an absolute path" >&2; exit 1; }

APP_DIR="$OUT_DIR/$APP_NAME.app"
MACOS_DIR="$APP_DIR/Contents/MacOS"
RES_DIR="$APP_DIR/Contents/Resources"
rm -rf "$OUT_DIR"
mkdir -p "$MACOS_DIR" "$RES_DIR"

# ---- 1. Compile the Swift front-end ----------------------------------------
# Inject the install URL into a temp copy so the source keeps a placeholder.
TMP_SWIFT="$(mktemp -t w3i-installer-XXXXXX).swift"
trap 'rm -f "$TMP_SWIFT"' EXIT
sed \
  -e "s|__INSTALL_URL__|$INSTALL_URL|g" \
  -e "s|__INSTALL_REPO__|$INSTALL_REPO|g" \
  -e "s|__INSTALL_TAG__|$INSTALL_TAG|g" \
  -e "s|__INSTALL_PIN__|$INSTALL_PIN|g" \
  "$SWIFT_SRC" > "$TMP_SWIFT"

echo "Compiling Swift front-end (universal: arm64 + x86_64)…"
# Build each arch separately, then lipo into one universal binary so it runs on
# both Apple Silicon and Intel Macs.
# The installer uses no Swift concurrency, so skip the back-deploy shims
# (libswiftCompatibility56/Concurrency): the Xcode 27 / macOS 27 SDK toolchain
# no longer ships their x86_64 slices, which breaks the Intel link for macOS 11.
xcrun swiftc -O -runtime-compatibility-version none -target arm64-apple-macos11  -framework Cocoa -o "$TMP_SWIFT.arm64"  "$TMP_SWIFT"
xcrun swiftc -O -runtime-compatibility-version none -target x86_64-apple-macos11 -framework Cocoa -o "$TMP_SWIFT.x86_64" "$TMP_SWIFT"
lipo -create "$TMP_SWIFT.arm64" "$TMP_SWIFT.x86_64" -output "$MACOS_DIR/W3IInstaller"
rm -f "$TMP_SWIFT.arm64" "$TMP_SWIFT.x86_64"
echo "  archs: $(lipo -archs "$MACOS_DIR/W3IInstaller")"

# ---- 2. Bundle the logo + use it as the app icon ---------------------------
cp "$LOGO_SRC" "$RES_DIR/w3i_logo.png"
# Node.js/Bun check that runs before install.sh downloads anything.
install -m 755 "$PREFLIGHT_SRC" "$RES_DIR/runtime-preflight.sh"
if [[ "$INSTALL_REPO" == "$OFFICIAL_REPO" ]]; then
  node "$HERE/scripts/release-repository.mjs" --check >/dev/null
  install -m 755 "$HERE/install.sh" "$RES_DIR/install.sh"
fi
# Generate an .icns from the logo so the .app/.dmg show W3I branding too.
ICONSET="$(mktemp -d)/AppIcon.iconset"; mkdir -p "$ICONSET"
for s in 16 32 64 128 256 512; do
  sips -z $s $s     "$LOGO_SRC" --out "$ICONSET/icon_${s}x${s}.png"      >/dev/null 2>&1
  sips -z $((s*2)) $((s*2)) "$LOGO_SRC" --out "$ICONSET/icon_${s}x${s}@2x.png" >/dev/null 2>&1
done
iconutil -c icns "$ICONSET" -o "$RES_DIR/AppIcon.icns" 2>/dev/null || true

# ---- 3. Info.plist ----------------------------------------------------------
cat > "$APP_DIR/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>$APP_NAME</string>
  <key>CFBundleDisplayName</key><string>$APP_NAME</string>
  <key>CFBundleIdentifier</key><string>$BUNDLE_ID</string>
  <key>CFBundleVersion</key><string>1.0</string>
  <key>CFBundleShortVersionString</key><string>1.0</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleExecutable</key><string>W3IInstaller</string>
  <key>CFBundleIconFile</key><string>AppIcon</string>
  <key>NSPrincipalClass</key><string>NSApplication</string>
  <key>LSMinimumSystemVersion</key><string>11.0</string>
  <key>NSHighResolutionCapable</key><true/>
</dict>
</plist>
PLIST

# Decide once whether we can notarize (Developer ID + all creds present).
NOTARIZE_OK=0
if [[ "$SIGN_ID" == "Developer ID Application:"* \
      && -n "${NOTARY_P8:-}" && -n "${NOTARY_KEY_ID:-}" && -n "${NOTARY_ISSUER_ID:-}" ]]; then
  NOTARIZE_OK=1
  P8_PATH="$NOTARY_P8"; [[ "$P8_PATH" = /* ]] || P8_PATH="$SIGNING_DIR/${P8_PATH#signing/}"
  [[ -f "$P8_PATH" && -r "$P8_PATH" ]] \
    || { echo "Notary API key is missing or unreadable: $P8_PATH" >&2; exit 1; }
fi
if [[ "$REQUIRE_NOTARIZATION" == 1 && "$NOTARIZE_OK" != 1 ]]; then
  echo "Signed DMG requires notarization. Choose a signing folder containing notary.env and AuthKey.p8." >&2
  exit 1
fi

# notarize <file> — submit to Apple and wait; returns notarytool's exit status.
notarize() {
  xcrun notarytool submit "$1" \
    --key "$P8_PATH" --key-id "$NOTARY_KEY_ID" --issuer "$NOTARY_ISSUER_ID" --wait
}

# ---- 4. Code sign -----------------------------------------------------------
# Resource forks/Finder metadata copied from a user-selected signing/build
# folder make an otherwise valid Developer ID signature fail strict Gatekeeper
# verification. Strip them before signing; never alter the signed bundle later.
/usr/bin/xattr -cr "$APP_DIR"
case "$SIGN_ID" in
  "Developer ID Application:"*)
    echo "Signing with: $SIGN_ID"
    codesign --force --deep --options runtime --timestamp --sign "$SIGN_ID" "$APP_DIR"
    codesign --verify --deep --strict "$APP_DIR" ;;
  "")
    echo "No Developer ID found — ad-hoc signature (Gatekeeper will warn)."
    codesign --force --deep --sign - "$APP_DIR" || true ;;
  *)
    echo "Signing with non-Developer-ID identity: $SIGN_ID (won't notarize)."
    codesign --force --deep --options runtime --sign "$SIGN_ID" "$APP_DIR" || true ;;
esac

# ---- 5. Notarize + staple the APP itself ------------------------------------
# Staple the ticket onto the .app (not just the DMG) so it still passes
# Gatekeeper after a user drags it out of the DMG, even offline.
if [[ "$NOTARIZE_OK" == 1 ]]; then
  echo "Notarizing the app (this can take a few minutes)…"
  APP_ZIP="$OUT_DIR/app-notarize.zip"
  /usr/bin/ditto -c -k --keepParent "$APP_DIR" "$APP_ZIP"
  if notarize "$APP_ZIP"; then
    xcrun stapler staple "$APP_DIR"
    xcrun stapler validate "$APP_DIR"
    echo "✅ app notarized + stapled"
  else
    echo "App notarization failed — see notarytool output above." >&2
    [[ "$REQUIRE_NOTARIZATION" != 1 ]] || exit 1
  fi
  rm -f "$APP_ZIP"
fi

# ---- 6. Build the DMG (around the now-stapled app) --------------------------
# HFS hybrid images synthesize FinderInfo records that appear as disallowed
# xattrs after mounting and invalidate an otherwise-correct app signature. A
# UDF image preserves the clean signed bundle and does not need to mount a
# temporary volume while building, so an already-mounted installer cannot block
# a retry.
DMG_PATH="$OUT_DIR/$DMG_VOLNAME.dmg"
STAGE="$OUT_DIR/stage"
UDF_BASE="$OUT_DIR/.installer-udf"
rm -rf "$STAGE" "$DMG_PATH" "$UDF_BASE.iso"; mkdir -p "$STAGE"
/usr/bin/ditto --noextattr --noqtn "$APP_DIR" "$STAGE/$APP_NAME.app"
hdiutil makehybrid -o "$UDF_BASE" -udf -udf-volume-name "$DMG_VOLNAME" "$STAGE" >/dev/null
hdiutil convert "$UDF_BASE.iso" -format UDZO -o "$DMG_PATH" >/dev/null
rm -rf "$STAGE" "$UDF_BASE.iso"

# Sign the disk image itself (before notarizing it) so the DMG also passes.
if [[ "$SIGN_ID" == "Developer ID Application:"* ]]; then
  codesign --force --timestamp --sign "$SIGN_ID" "$DMG_PATH"
fi

# ---- 7. Notarize + staple the DMG -------------------------------------------
if [[ "$NOTARIZE_OK" == 1 ]]; then
  echo "Notarizing $DMG_VOLNAME.dmg…"
  if notarize "$DMG_PATH"; then
    xcrun stapler staple "$DMG_PATH"
    xcrun stapler validate "$DMG_PATH"
    echo "✅ dmg notarized + stapled"
  else
    echo "DMG notarization failed — refusing to publish an unnotarized signed installer." >&2
    [[ "$REQUIRE_NOTARIZATION" != 1 ]] || exit 1
  fi
else
  echo "Skipping notarization (no creds in signing/notary.env, or not Developer-ID signed)."
fi

echo ""
echo "✅ Built: $DMG_PATH"
echo "   Double-click the .dmg → double-click \"$APP_NAME\" → branded progress UI."
