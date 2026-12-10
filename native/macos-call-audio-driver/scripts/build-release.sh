#!/bin/zsh
set -euo pipefail

# Production release boundary for CortexCallAudio.driver. This script only
# publishes an artifact after Developer ID signing, exact identity checks,
# notarization, stapling, and Gatekeeper validation all succeed. It never
# installs, updates, removes, or loads the driver on the current machine.

SCRIPT_DIR=${0:A:h}
ROOT_DIR=${SCRIPT_DIR:h}
source "${SCRIPT_DIR}/release-policy.zsh"

MODE=release
case "${1:-}" in
  '') ;;
  --preflight) MODE=preflight ;;
  *)
    print -u2 -- 'Usage: build-release.sh [--preflight]'
    exit 64
    ;;
esac
[[ $# -le 1 ]] || {
  print -u2 -- 'Usage: build-release.sh [--preflight]'
  exit 64
}

fail() {
  print -u2 -- "ERROR: $*"
  exit 64
}

require_env() {
  local name=$1
  [[ -n "${(P)name:-}" ]] || fail "${name} must be explicitly set."
}

json_escape() {
  local value=${1:-}
  value=${value//\\/\\\\}
  value=${value//\"/\\\"}
  value=${value//$'\n'/\\n}
  value=${value//$'\r'/\\r}
  value=${value//$'\t'/\\t}
  print -nr -- "${value}"
}

[[ "$(uname -s)" == 'Darwin' ]] || fail 'Production releases can only be built on macOS.'

for name in \
  CORTEX_CALL_AUDIO_RELEASE_VERSION \
  CORTEX_CALL_AUDIO_BUILD_NUMBER \
  CORTEX_CALL_AUDIO_TEAM_ID \
  CORTEX_CALL_AUDIO_APPLICATION_IDENTITY \
  CORTEX_CALL_AUDIO_INSTALLER_IDENTITY \
  CORTEX_CALL_AUDIO_NOTARY_PROFILE \
  CORTEX_CALL_AUDIO_RELEASE_DIR; do
  require_env "${name}"
done

RELEASE_VERSION=${CORTEX_CALL_AUDIO_RELEASE_VERSION}
BUILD_NUMBER=${CORTEX_CALL_AUDIO_BUILD_NUMBER}
TEAM_ID=${CORTEX_CALL_AUDIO_TEAM_ID}
APPLICATION_IDENTITY=${CORTEX_CALL_AUDIO_APPLICATION_IDENTITY}
INSTALLER_IDENTITY=${CORTEX_CALL_AUDIO_INSTALLER_IDENTITY}
NOTARY_PROFILE=${CORTEX_CALL_AUDIO_NOTARY_PROFILE}
RELEASE_DIR=${CORTEX_CALL_AUDIO_RELEASE_DIR:A}
PACKAGE_ID='com.local.cortex.call-audio.pkg'
BUNDLE_ID='com.local.cortex.call-audio'

typeset -a FINAL_PATHS=()
release_failure_cleanup() {
  local path
  for path in "${FINAL_PATHS[@]}"; do
    [[ -n "${path}" && -f "${path}" ]] && rm -f -- "${path}"
  done
}

cortex_release_valid_version "${RELEASE_VERSION}" || fail 'Release version must be a SemVer-compatible value.'
cortex_release_valid_build_number "${BUILD_NUMBER}" || fail 'Build number must be a positive decimal integer.'
cortex_release_valid_team_id "${TEAM_ID}" || fail 'Team ID must be exactly 10 uppercase ASCII letters or digits.'
cortex_release_valid_identity Application "${APPLICATION_IDENTITY}" "${TEAM_ID}" || fail 'Application identity must be an exact Developer ID Application identity for the declared Team ID.'
cortex_release_valid_identity Installer "${INSTALLER_IDENTITY}" "${TEAM_ID}" || fail 'Installer identity must be an exact Developer ID Installer identity for the declared Team ID.'
[[ "${NOTARY_PROFILE}" =~ '^[A-Za-z0-9._-]+$' ]] || fail 'Notary profile must be an explicit safe keychain profile name.'
case "${RELEASE_DIR}" in
  /|/System|/System/*|/Library|/Library/*|/usr|/usr/*|/bin|/bin/*|/sbin|/sbin/*|/Applications|/Applications/*|/private/var/db|/private/var/db/*)
    fail 'Refusing to publish into a system-owned path.'
    ;;
esac

for tool in /usr/bin/codesign /usr/bin/security /usr/bin/xcrun /usr/bin/pkgbuild /usr/bin/productsign /usr/sbin/pkgutil /usr/sbin/spctl /usr/bin/shasum /usr/bin/ditto /usr/libexec/PlistBuddy; do
  [[ -x "${tool}" ]] || fail "Required release tool is unavailable: ${tool}"
done

if [[ "${MODE}" == preflight ]]; then
  print -- 'PASS: release inputs, exact identity roles/team, version, output boundary, notary profile name, and toolchain are structurally valid.'
  print -- 'No keychain, network, build, signing, package, or filesystem mutation was performed.'
  exit 0
fi

CODE_SIGNING_IDENTITIES=$(/usr/bin/security find-identity -v -p codesigning 2>&1) || fail 'Unable to query code-signing identities from the keychain.'
ALL_IDENTITIES=$(/usr/bin/security find-identity -v 2>&1) || fail 'Unable to query installer identities from the keychain.'
cortex_release_identity_listing_contains "${CODE_SIGNING_IDENTITIES}" "${APPLICATION_IDENTITY}" || fail 'The exact Developer ID Application identity is not available as a valid code-signing identity in the keychain.'
cortex_release_identity_listing_contains "${ALL_IDENTITIES}" "${INSTALLER_IDENTITY}" || fail 'The exact Developer ID Installer identity is not available as a valid installer identity in the keychain.'

WORK_DIR=$(mktemp -d "${TMPDIR:-/tmp}/cortex-call-audio-release.XXXXXX")
cleanup() {
  case "${WORK_DIR:-}" in
    "${TMPDIR:-/tmp}"/cortex-call-audio-release.*|"${TMPDIR:-/tmp}"cortex-call-audio-release.*)
      rm -rf -- "${WORK_DIR}"
      ;;
  esac
}
trap cleanup EXIT INT TERM

NOTARY_PREFLIGHT="${WORK_DIR}/notary-profile.json"
if ! /usr/bin/xcrun notarytool history \
  --keychain-profile "${NOTARY_PROFILE}" \
  --output-format json > "${NOTARY_PREFLIGHT}"; then
  fail 'The notarization keychain profile is missing, invalid, or cannot authenticate.'
fi

ARTIFACT_BASENAME="CortexCallAudio-${RELEASE_VERSION}"
FINAL_PACKAGE="${RELEASE_DIR}/${ARTIFACT_BASENAME}.pkg"
FINAL_SHA="${FINAL_PACKAGE}.sha256"
FINAL_RECEIPT="${RELEASE_DIR}/${ARTIFACT_BASENAME}.release.json"
for path in "${FINAL_PACKAGE}" "${FINAL_SHA}" "${FINAL_RECEIPT}"; do
  [[ ! -e "${path}" ]] || fail "Refusing to overwrite an existing release artifact: ${path}"
done

BUILD_DIR="${WORK_DIR}/build"
DRIVER_DIR="${BUILD_DIR}/CortexCallAudio.driver"
UNSIGNED_PACKAGE="${WORK_DIR}/CortexCallAudio-component.pkg"
SIGNED_PACKAGE="${WORK_DIR}/${ARTIFACT_BASENAME}.pkg"
EXPANDED_PACKAGE="${WORK_DIR}/expanded"
NOTARY_RESULT="${WORK_DIR}/notary-result.json"
PAYLOAD_ROOT="${WORK_DIR}/payload"
COMPONENT_POLICY="${ROOT_DIR}/release/component.plist"
STAGED_SHA="${WORK_DIR}/${ARTIFACT_BASENAME}.pkg.sha256"
STAGED_RECEIPT="${WORK_DIR}/${ARTIFACT_BASENAME}.release.json"

CORTEX_CALL_AUDIO_LIVE_IO=1 \
CORTEX_CALL_AUDIO_RELEASE_VERSION="${RELEASE_VERSION}" \
CORTEX_CALL_AUDIO_BUILD_NUMBER="${BUILD_NUMBER}" \
  "${SCRIPT_DIR}/build.sh" "${BUILD_DIR}"

/usr/bin/codesign \
  --force \
  --sign "${APPLICATION_IDENTITY}" \
  --options runtime \
  --timestamp \
  "${DRIVER_DIR}"
/usr/bin/codesign --verify --strict --verbose=4 "${DRIVER_DIR}"

DRIVER_SIGNATURE=$(/usr/bin/codesign -dvvv "${DRIVER_DIR}" 2>&1)
cortex_release_valid_driver_signature_report "${DRIVER_SIGNATURE}" "${APPLICATION_IDENTITY}" "${TEAM_ID}" "${BUNDLE_ID}" || fail 'Signed driver metadata does not match the exact bundle, Team ID, Developer ID identity, and hardened-runtime policy.'
[[ "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "${DRIVER_DIR}/Contents/Info.plist")" == "${BUNDLE_ID}" ]] || fail 'Built driver bundle identifier changed unexpectedly.'
[[ "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "${DRIVER_DIR}/Contents/Info.plist")" == "${RELEASE_VERSION}" ]] || fail 'Built driver release version changed unexpectedly.'
[[ "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleVersion' "${DRIVER_DIR}/Contents/Info.plist")" == "${BUILD_NUMBER}" ]] || fail 'Built driver build number changed unexpectedly.'

mkdir -p -- "${PAYLOAD_ROOT}"
DITTONORSRC=1 /usr/bin/ditto --norsrc --noextattr --noqtn --noacl \
  "${DRIVER_DIR}" "${PAYLOAD_ROOT}/CortexCallAudio.driver"
COPYFILE_DISABLE=1 /usr/bin/pkgbuild \
  --root "${PAYLOAD_ROOT}" \
  --component-plist "${COMPONENT_POLICY}" \
  --identifier "${PACKAGE_ID}" \
  --version "${RELEASE_VERSION}" \
  --install-location /Library/Audio/Plug-Ins/HAL \
  --ownership recommended \
  "${UNSIGNED_PACKAGE}"

/usr/bin/productsign --sign "${INSTALLER_IDENTITY}" --timestamp "${UNSIGNED_PACKAGE}" "${SIGNED_PACKAGE}"
PACKAGE_SIGNATURE=$(/usr/sbin/pkgutil --check-signature "${SIGNED_PACKAGE}" 2>&1)
cortex_release_valid_package_signature_report "${PACKAGE_SIGNATURE}" "${INSTALLER_IDENTITY}" "${TEAM_ID}" || fail 'Installer package signature does not match the exact trusted Developer ID Installer identity.'

/usr/sbin/pkgutil --expand-full "${SIGNED_PACKAGE}" "${EXPANDED_PACKAGE}"
if /usr/bin/find "${EXPANDED_PACKAGE}" -type d -name Scripts -print -quit | /usr/bin/grep -q .; then
  fail 'Release package unexpectedly contains installer scripts.'
fi
PACKAGE_INFO="${EXPANDED_PACKAGE}/PackageInfo"
[[ -f "${PACKAGE_INFO}" ]] || fail 'Release package metadata is missing.'
/usr/bin/grep -Fq -- "identifier=\"${PACKAGE_ID}\"" "${PACKAGE_INFO}" || fail 'Release package receipt identifier is missing.'
/usr/bin/grep -Fq -- "version=\"${RELEASE_VERSION}\"" "${PACKAGE_INFO}" || fail 'Release package receipt version does not match the declared release.'
/usr/bin/grep -Fq -- 'install-location="/Library/Audio/Plug-Ins/HAL"' "${PACKAGE_INFO}" || fail 'Release package install location is not the exact HAL directory.'
/usr/bin/grep -Fq -- 'relocatable="false"' "${PACKAGE_INFO}" || fail 'Release package unexpectedly permits relocation.'
/usr/bin/grep -Fq -- '<strict-identifier>' "${PACKAGE_INFO}" || fail 'Release package does not preserve strict bundle identity.'
/usr/bin/grep -Fq -- '<bundle id="com.local.cortex.call-audio"/>' "${PACKAGE_INFO}" || fail 'Release package strict identity does not name the owned driver bundle.'
[[ -d "${EXPANDED_PACKAGE}/Payload/CortexCallAudio.driver" ]] || fail 'Release package does not contain the exact driver payload root.'
[[ "$(/usr/bin/find "${EXPANDED_PACKAGE}/Payload" -mindepth 1 -maxdepth 1 -print | /usr/bin/wc -l | /usr/bin/tr -d ' ')" == 1 ]] || fail 'Release package contains payload outside the owned driver bundle.'
PACKAGED_DRIVER_SIGNATURE=$(/usr/bin/codesign -dvvv "${EXPANDED_PACKAGE}/Payload/CortexCallAudio.driver" 2>&1)
cortex_release_valid_driver_signature_report "${PACKAGED_DRIVER_SIGNATURE}" "${APPLICATION_IDENTITY}" "${TEAM_ID}" "${BUNDLE_ID}" || fail 'Packaged driver lost its exact Developer ID signature metadata.'

if ! /usr/bin/xcrun notarytool submit "${SIGNED_PACKAGE}" \
  --keychain-profile "${NOTARY_PROFILE}" \
  --wait \
  --output-format json > "${NOTARY_RESULT}"; then
  fail 'Apple notarization submission did not complete successfully.'
fi
NOTARY_STATUS=$(/usr/bin/plutil -extract status raw "${NOTARY_RESULT}" 2>/dev/null || true)
NOTARY_ID=$(/usr/bin/plutil -extract id raw "${NOTARY_RESULT}" 2>/dev/null || true)
cortex_release_valid_notary_status "${NOTARY_STATUS}" || fail "Apple notarization status was not Accepted: ${NOTARY_STATUS:-missing}"
[[ "${NOTARY_ID}" =~ '^[0-9A-Fa-f-]{36}$' ]] || fail 'Notarization response did not include a valid submission identifier.'

/usr/bin/xcrun stapler staple "${SIGNED_PACKAGE}"
/usr/bin/xcrun stapler validate "${SIGNED_PACKAGE}"
/usr/sbin/spctl --assess --type install --verbose=4 "${SIGNED_PACKAGE}"
PACKAGE_SIGNATURE=$(/usr/sbin/pkgutil --check-signature "${SIGNED_PACKAGE}" 2>&1)
cortex_release_valid_package_signature_report "${PACKAGE_SIGNATURE}" "${INSTALLER_IDENTITY}" "${TEAM_ID}" || fail 'Stapled package no longer has the exact trusted installer identity.'

PACKAGE_SHA=$(/usr/bin/shasum -a 256 "${SIGNED_PACKAGE}" | /usr/bin/awk '{print $1}')
DRIVER_EXECUTABLE_SHA=$(/usr/bin/shasum -a 256 "${DRIVER_DIR}/Contents/MacOS/CortexCallAudio" | /usr/bin/awk '{print $1}')
DRIVER_INFO_PLIST_SHA=$(/usr/bin/shasum -a 256 "${DRIVER_DIR}/Contents/Info.plist" | /usr/bin/awk '{print $1}')
[[ "${PACKAGE_SHA}" =~ '^[0-9a-f]{64}$' && "${DRIVER_EXECUTABLE_SHA}" =~ '^[0-9a-f]{64}$' && "${DRIVER_INFO_PLIST_SHA}" =~ '^[0-9a-f]{64}$' ]] || fail 'Unable to compute release SHA-256 digests.'

print -r -- "${PACKAGE_SHA}  ${FINAL_PACKAGE:t}" > "${STAGED_SHA}"
APP_IDENTITY_JSON=$(json_escape "${APPLICATION_IDENTITY}")
INSTALLER_IDENTITY_JSON=$(json_escape "${INSTALLER_IDENTITY}")
cat > "${STAGED_RECEIPT}" <<EOF
{
  "schemaVersion": 1,
  "artifactId": "cortex-call-audio-macos",
  "releaseVersion": "${RELEASE_VERSION}",
  "buildNumber": "${BUILD_NUMBER}",
  "package": {
    "file": "${FINAL_PACKAGE:t}",
    "identifier": "${PACKAGE_ID}",
    "version": "${RELEASE_VERSION}",
    "sha256": "${PACKAGE_SHA}",
    "teamId": "${TEAM_ID}",
    "notarizationSubmissionId": "${NOTARY_ID}"
  },
  "driver": {
    "bundleIdentifier": "${BUNDLE_ID}",
    "bundleVersion": "${BUILD_NUMBER}",
    "shortVersion": "${RELEASE_VERSION}",
    "teamId": "${TEAM_ID}",
    "installPath": "/Library/Audio/Plug-Ins/HAL/CortexCallAudio.driver",
    "executableSha256": "${DRIVER_EXECUTABLE_SHA}",
    "infoPlistSha256": "${DRIVER_INFO_PLIST_SHA}"
  },
  "signing": {
    "teamId": "${TEAM_ID}",
    "applicationIdentity": "${APP_IDENTITY_JSON}",
    "installerIdentity": "${INSTALLER_IDENTITY_JSON}",
    "hardenedRuntime": true,
    "timestamped": true,
    "notarized": true,
    "stapled": true
  },
  "receipt": {
    "packageIdentifier": "${PACKAGE_ID}",
    "packageVersion": "${RELEASE_VERSION}",
    "ownership": "recommended",
    "installerScripts": false
  },
  "canonicalDevices": [
    {"name":"Cortex AI Voice","uid":"com.local.cortex.call-audio.ai-voice","direction":"output"},
    {"name":"Cortex Phone Mic","uid":"com.local.cortex.call-audio.phone-mic","direction":"input"},
    {"name":"Cortex Call Output","uid":"com.local.cortex.call-audio.call-output","direction":"output"},
    {"name":"Cortex Call Capture","uid":"com.local.cortex.call-audio.call-capture","direction":"input"}
  ]
}
EOF
/usr/bin/plutil -convert xml1 -o /dev/null -- "${STAGED_RECEIPT}"
/usr/bin/grep -Eq -- "^${PACKAGE_SHA}  ${FINAL_PACKAGE:t}$" "${STAGED_SHA}" || fail 'Staged SHA-256 manifest does not match the signed package.'

# Publish only after the package, SHA manifest, and receipt all pass. Existing
# targets are refused above; each source here is private and immutable for the
# lifetime of this process. The release directory mutation is intentionally
# the final boundary.
mkdir -p -- "${RELEASE_DIR}"
FINAL_PATHS=("${FINAL_PACKAGE}" "${FINAL_SHA}" "${FINAL_RECEIPT}")
trap release_failure_cleanup ERR
cp -- "${SIGNED_PACKAGE}" "${FINAL_PACKAGE}"
cp -- "${STAGED_SHA}" "${FINAL_SHA}"
cp -- "${STAGED_RECEIPT}" "${FINAL_RECEIPT}"
trap - ERR
FINAL_PATHS=()

print -- "Production release published: ${FINAL_PACKAGE}"
print -- "SHA-256 manifest: ${FINAL_SHA}"
print -- "Release receipt: ${FINAL_RECEIPT}"
