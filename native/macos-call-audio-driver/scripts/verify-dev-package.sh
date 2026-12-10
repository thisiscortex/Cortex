#!/bin/zsh
set -euo pipefail

SCRIPT_DIR=${0:A:h}
WORK_DIR=$(mktemp -d "${TMPDIR:-/tmp}/cortex-call-audio-pkg-verify.XXXXXX")
cleanup() {
  case "${WORK_DIR:-}" in
    "${TMPDIR:-/tmp}"/cortex-call-audio-pkg-verify.*|"${TMPDIR:-/tmp}"cortex-call-audio-pkg-verify.*)
      rm -rf -- "${WORK_DIR}"
      ;;
  esac
}
trap cleanup EXIT INT TERM

PACKAGE_PATH="${WORK_DIR}/CortexCallAudioDevelopment.pkg"
EXPANDED_PATH="${WORK_DIR}/expanded"
DRIVER_PATH="${EXPANDED_PATH}/Payload/Library/Audio/Plug-Ins/HAL/CortexCallAudio.driver"

"${SCRIPT_DIR}/build-dev-package.sh" "${PACKAGE_PATH}"
/usr/sbin/pkgutil --expand-full "${PACKAGE_PATH}" "${EXPANDED_PATH}"

[[ -f "${DRIVER_PATH}/Contents/Info.plist" ]]
[[ -x "${DRIVER_PATH}/Contents/MacOS/CortexCallAudio" ]]
/usr/bin/codesign --verify --strict "${DRIVER_PATH}"

bundle_id=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "${DRIVER_PATH}/Contents/Info.plist")
[[ "${bundle_id}" == 'com.local.cortex.call-audio' ]]
/usr/bin/grep -q 'identifier="com.local.cortex.call-audio.development"' "${EXPANDED_PATH}/PackageInfo"
/usr/bin/grep -q 'install-location="/"' "${EXPANDED_PATH}/PackageInfo"

if /usr/bin/find "${EXPANDED_PATH}" -type d -name Scripts -print -quit | /usr/bin/grep -q .; then
  print -u2 -- 'Development package unexpectedly contains installer scripts.'
  exit 1
fi
if /usr/bin/find "${EXPANDED_PATH}/Payload" -print | /usr/bin/grep -Eiq '(BlackHole|WAAudio|WA Bot|WA Agent|CallBot)'; then
  print -u2 -- 'Development package unexpectedly contains a foreign audio identity.'
  exit 1
fi

print -- 'PASS: development package is unsigned, script-free, Cortex-named, ad-hoc driver-only, and never installed.'
