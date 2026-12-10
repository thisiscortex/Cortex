#!/bin/zsh
set -euo pipefail

SCRIPT_DIR=${0:A:h}
ROOT_DIR=${SCRIPT_DIR:h}
source "${SCRIPT_DIR}/release-policy.zsh"

pass_count=0
expect_accept() {
  local label=$1
  shift
  if ! "$@"; then
    print -u2 -- "Expected release policy acceptance: ${label}"
    exit 1
  fi
  (( pass_count += 1 ))
}

expect_reject() {
  local label=$1
  shift
  if "$@"; then
    print -u2 -- "Expected release policy rejection: ${label}"
    exit 1
  fi
  (( pass_count += 1 ))
}

TEAM='A1B2C3D4E5'
APP="Developer ID Application: Cortex Labs (${TEAM})"
INSTALLER="Developer ID Installer: Cortex Labs (${TEAM})"
GOOD_IDENTITIES=$'  1) AAA "'"${APP}"$'"\n  2) BBB "'"${INSTALLER}"$'"\n     2 valid identities found'
GOOD_DRIVER=$'Executable=/tmp/CortexCallAudio\nIdentifier=com.local.cortex.call-audio\nFormat=bundle with Mach-O thin (arm64)\nCodeDirectory v=20500 size=1 flags=0x10000(runtime) hashes=1+2 location=embedded\nAuthority='"${APP}"$'\nTimestamp=Aug 14, 2026 at 12:00:00\nTeamIdentifier='"${TEAM}"
GOOD_PACKAGE=$'Package "CortexCallAudio.pkg":\n   Status: signed by a certificate trusted by macOS\n   Certificate Chain:\n    1. '"${INSTALLER}"$'\n    2. Developer ID Certification Authority'

expect_accept 'valid application identity' cortex_release_valid_identity Application "${APP}" "${TEAM}"
expect_accept 'valid installer identity' cortex_release_valid_identity Installer "${INSTALLER}" "${TEAM}"
expect_accept 'exact identities in keychain listing' cortex_release_identity_listing_contains "${GOOD_IDENTITIES}" "${INSTALLER}"
expect_accept 'exact hardened driver signature' cortex_release_valid_driver_signature_report "${GOOD_DRIVER}" "${APP}" "${TEAM}" com.local.cortex.call-audio
expect_accept 'exact trusted package signature' cortex_release_valid_package_signature_report "${GOOD_PACKAGE}" "${INSTALLER}" "${TEAM}"
expect_accept 'accepted notarization' cortex_release_valid_notary_status Accepted

expect_reject 'empty application identity' cortex_release_valid_identity Application '' "${TEAM}"
expect_reject 'ad-hoc identity' cortex_release_valid_identity Application - "${TEAM}"
expect_reject 'wrong certificate role' cortex_release_valid_identity Application "${INSTALLER}" "${TEAM}"
expect_reject 'wrong identity team' cortex_release_valid_identity Application "${APP}" Z9Y8X7W6V5
expect_reject 'malformed team id' cortex_release_valid_team_id abc
expect_reject 'substring identity listing' cortex_release_identity_listing_contains "$GOOD_IDENTITIES" 'Developer ID Installer: Cortex'
expect_reject 'unsigned driver report' cortex_release_valid_driver_signature_report $'Identifier=com.local.cortex.call-audio\nTeamIdentifier=not set\nSignature=adhoc' "${APP}" "${TEAM}" com.local.cortex.call-audio
expect_reject 'driver missing hardened runtime' cortex_release_valid_driver_signature_report $'Identifier=com.local.cortex.call-audio\nflags=0x0(none)\nAuthority='"${APP}"$'\nTeamIdentifier='"${TEAM}" "${APP}" "${TEAM}" com.local.cortex.call-audio
expect_reject 'driver missing secure timestamp' cortex_release_valid_driver_signature_report $'Identifier=com.local.cortex.call-audio\nflags=0x10000(runtime)\nAuthority='"${APP}"$'\nTeamIdentifier='"${TEAM}" "${APP}" "${TEAM}" com.local.cortex.call-audio
expect_reject 'driver signed by wrong team' cortex_release_valid_driver_signature_report "${GOOD_DRIVER}" "Developer ID Application: Cortex Labs (Z9Y8X7W6V5)" Z9Y8X7W6V5 com.local.cortex.call-audio
expect_reject 'unsigned package report' cortex_release_valid_package_signature_report $'Package: unsigned' "${INSTALLER}" "${TEAM}"
expect_reject 'package signed by wrong installer' cortex_release_valid_package_signature_report "${GOOD_PACKAGE}" "Developer ID Installer: Other Labs (${TEAM})" "${TEAM}"
expect_reject 'rejected notarization' cortex_release_valid_notary_status Invalid

for required in \
  '--options runtime' \
  '--timestamp' \
  'CORTEX_CALL_AUDIO_LIVE_IO=1' \
  'CORTEX_CALL_AUDIO_RELEASE_VERSION=' \
  'CORTEX_CALL_AUDIO_BUILD_NUMBER=' \
  'pkgbuild' \
  '--component-plist' \
  'productsign' \
  'notarytool submit' \
  'stapler staple' \
  'stapler validate' \
  'spctl --assess --type install' \
  'security find-identity -v -p codesigning' \
  'security find-identity -v 2>&1' \
  'installerScripts": false' \
  'Cortex AI Voice' \
  'Cortex Phone Mic' \
  'Cortex Call Output' \
  'Cortex Call Capture'; do
  /usr/bin/grep -Fq -- "${required}" "${SCRIPT_DIR}/build-release.sh" || {
    print -u2 -- "Release pipeline is missing required gate or metadata: ${required}"
    exit 1
  }
done

# Installer identities are not required to satisfy the code-signing policy.
# The production script must query them from the general valid-identity list,
# while the application identity is constrained to the code-signing list.
if [[ "$(/usr/bin/grep -Fc -- 'security find-identity -v -p codesigning' "${SCRIPT_DIR}/build-release.sh")" != 1 || \
      "$(/usr/bin/grep -Fc -- 'security find-identity -v 2>&1' "${SCRIPT_DIR}/build-release.sh")" != 1 ]]; then
  print -u2 -- 'Release pipeline must query application and installer identities with distinct appropriate policies.'
  exit 1
fi

/usr/bin/plutil -lint "${ROOT_DIR}/release/component.plist" >/dev/null
/usr/bin/plutil -convert xml1 -o /dev/null -- "${ROOT_DIR}/release/receipt.schema.json"
[[ "$(/usr/libexec/PlistBuddy -c 'Print :0:RootRelativeBundlePath' "${ROOT_DIR}/release/component.plist")" == 'CortexCallAudio.driver' ]]
[[ "$(/usr/libexec/PlistBuddy -c 'Print :0:BundleIsRelocatable' "${ROOT_DIR}/release/component.plist")" == 'false' ]]
[[ "$(/usr/libexec/PlistBuddy -c 'Print :0:BundleIsVersionChecked' "${ROOT_DIR}/release/component.plist")" == 'true' ]]
[[ "$(/usr/libexec/PlistBuddy -c 'Print :0:BundleHasStrictIdentifier' "${ROOT_DIR}/release/component.plist")" == 'true' ]]
[[ "$(/usr/libexec/PlistBuddy -c 'Print :0:BundleOverwriteAction' "${ROOT_DIR}/release/component.plist")" == 'upgrade' ]]

if /usr/bin/grep -Eq -- '(/usr/sbin/installer|/usr/bin/open|/bin/launchctl|/usr/bin/killall)([[:space:]]|$)' "${SCRIPT_DIR}/build-release.sh"; then
  print -u2 -- 'Release pipeline must not install, open, load, restart, or remove system state.'
  exit 1
fi

for endpoint in \
  com.local.cortex.call-audio.ai-voice \
  com.local.cortex.call-audio.phone-mic \
  com.local.cortex.call-audio.call-output \
  com.local.cortex.call-audio.call-capture; do
  /usr/bin/grep -Fq -- "${endpoint}" "${ROOT_DIR}/release/manifest.template.json" || {
    print -u2 -- "Release manifest template is missing endpoint: ${endpoint}"
    exit 1
  }
done

for identity in \
  'Cortex AI Voice' \
  'Cortex Phone Mic' \
  'Cortex Call Output' \
  'Cortex Call Capture' \
  com.local.cortex.call-audio.ai-voice \
  com.local.cortex.call-audio.phone-mic \
  com.local.cortex.call-audio.call-output \
  com.local.cortex.call-audio.call-capture; do
  /usr/bin/grep -Fq -- "${identity}" "${ROOT_DIR}/src/CortexCallAudio.c" || {
    print -u2 -- "Release identity does not exist in the driver source: ${identity}"
    exit 1
  }
done

for schema_identity in \
  '"schemaVersion": {"const": 1}' \
  '"identifier": {"const": "com.local.cortex.call-audio.pkg"}' \
  '"installPath": {"const": "/Library/Audio/Plug-Ins/HAL/CortexCallAudio.driver"}' \
  '"executableSha256"' \
  '"infoPlistSha256"' \
  '"installerScripts": {"const": false}' \
  '"minItems": 4' \
  '"maxItems": 4'; do
  /usr/bin/grep -Fq -- "${schema_identity}" "${ROOT_DIR}/release/receipt.schema.json" || {
    print -u2 -- "Release receipt schema is missing a pinned runtime-doctor field: ${schema_identity}"
    exit 1
  }
done

PREFLIGHT_OUTPUT="${TMPDIR:-/tmp}/cortex-call-audio-preflight-output.$$"
[[ ! -e "${PREFLIGHT_OUTPUT}" ]] || {
  print -u2 -- 'Credential-free preflight sentinel unexpectedly exists.'
  exit 1
}
CORTEX_CALL_AUDIO_RELEASE_VERSION=1.2.3 \
CORTEX_CALL_AUDIO_BUILD_NUMBER=42 \
CORTEX_CALL_AUDIO_TEAM_ID="${TEAM}" \
CORTEX_CALL_AUDIO_APPLICATION_IDENTITY="${APP}" \
CORTEX_CALL_AUDIO_INSTALLER_IDENTITY="${INSTALLER}" \
CORTEX_CALL_AUDIO_NOTARY_PROFILE=fixture-notary-profile \
CORTEX_CALL_AUDIO_RELEASE_DIR="${PREFLIGHT_OUTPUT}" \
  "${SCRIPT_DIR}/build-release.sh" --preflight >/dev/null
[[ ! -e "${PREFLIGHT_OUTPUT}" ]] || {
  print -u2 -- 'Credential-free preflight mutated its declared output path.'
  exit 1
}

print -- "PASS: ${pass_count} credential-free release-policy cases; unsafe/ad-hoc/unsigned/wrong-team paths reject deterministically."
