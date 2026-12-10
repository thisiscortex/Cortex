#!/bin/zsh
set -euo pipefail

SCRIPT_DIR=${0:A:h}
ROOT_DIR=${SCRIPT_DIR:h}
TEMP_DIR=$(mktemp -d "${TMPDIR:-/tmp}/cortex-call-audio.XXXXXX")
trap 'rm -rf -- "${TEMP_DIR}"' EXIT

SOURCE_FILE="${ROOT_DIR}/src/CortexCallAudio.c"
PLIST_FILE="${ROOT_DIR}/Resources/Info.plist"
TEMPLATE_FILE="${ROOT_DIR}/release/manifest.template.json"
SDK_PATH=$(xcrun --sdk macosx --show-sdk-path)

for required in \
  'Cortex AI Voice' \
  'Cortex Phone Mic' \
  'com.local.cortex.call-audio.ai-voice' \
  'com.local.cortex.call-audio.phone-mic' \
  'CortexCallAudioFactory'; do
  if ! grep -Fq -- "${required}" "${SOURCE_FILE}"; then
    print -u2 -- "Missing required canonical identity: ${required}"
    exit 1
  fi
done

if grep -Eiq -- 'blackhole|whatsapp|waaudio|wabridge|callbot' "${SOURCE_FILE}" "${PLIST_FILE}"; then
  print -u2 -- 'Driver source or registration contains a forbidden inherited identity.'
  exit 1
fi

if ! grep -Fq -- '"releaseAllowed": false' "${TEMPLATE_FILE}"; then
  print -u2 -- 'Release template must remain explicitly disabled.'
  exit 1
fi

plutil -lint "${PLIST_FILE}" >/dev/null

clang \
  -std=c11 \
  -Wall -Wextra -Werror -Wpedantic -Wno-four-char-constants \
  -fsyntax-only \
  -isysroot "${SDK_PATH}" \
  "${SOURCE_FILE}"

"${ROOT_DIR}/scripts/build.sh" "${TEMP_DIR}"
DRIVER_BINARY="${TEMP_DIR}/CortexCallAudio.driver/Contents/MacOS/CortexCallAudio"
DRIVER_PLIST="${TEMP_DIR}/CortexCallAudio.driver/Contents/Info.plist"

[[ "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "${DRIVER_PLIST}")" == 0.0.0 ]] \
  || { print -u2 -- 'Default development version must remain 0.0.0.'; exit 1; }
[[ "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleVersion' "${DRIVER_PLIST}")" == 0 ]] \
  || { print -u2 -- 'Default development build number must remain 0.'; exit 1; }

VERSIONED_DIR="${TEMP_DIR}/versioned"
CORTEX_CALL_AUDIO_RELEASE_VERSION=1.2.3 \
  CORTEX_CALL_AUDIO_BUILD_NUMBER=42 \
  "${ROOT_DIR}/scripts/build.sh" "${VERSIONED_DIR}" >/dev/null
VERSIONED_PLIST="${VERSIONED_DIR}/CortexCallAudio.driver/Contents/Info.plist"
[[ "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "${VERSIONED_PLIST}")" == 1.2.3 ]] \
  || { print -u2 -- 'Explicit release version was not embedded during build.'; exit 1; }
[[ "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleVersion' "${VERSIONED_PLIST}")" == 42 ]] \
  || { print -u2 -- 'Explicit build number was not embedded during build.'; exit 1; }

if CORTEX_CALL_AUDIO_EXPERIMENTAL_IO=1 "${ROOT_DIR}/scripts/build.sh" "${TEMP_DIR}/legacy" >/dev/null 2>&1; then
  print -u2 -- 'Legacy experimental build input must be rejected.'
  exit 1
fi

if ! nm -gU "${DRIVER_BINARY}" | grep -Eq '[[:space:]]_CortexCallAudioFactory$'; then
  print -u2 -- 'Driver binary does not export CortexCallAudioFactory.'
  exit 1
fi

TEST_BINARY="${TEMP_DIR}/driver-contract-test"
clang \
  -std=c11 \
  -Wall -Wextra -Werror -Wpedantic -Wno-four-char-constants \
  -mmacosx-version-min=14.2 \
  -isysroot "${SDK_PATH}" \
  "${ROOT_DIR}/tests/driver-contract-test.c" \
  -framework CoreAudio \
  -framework CoreFoundation \
  -ldl \
  -o "${TEST_BINARY}"

"${TEST_BINARY}" "${DRIVER_BINARY}"

if [[ "${CORTEX_CALL_AUDIO_VERIFY_LIVE:-0}" == 1 ]]; then
  LIVE_DIR="${TEMP_DIR}/live"
  CORTEX_CALL_AUDIO_LIVE_IO=1 "${ROOT_DIR}/scripts/build.sh" "${LIVE_DIR}"
  LIVE_DRIVER_BINARY="${LIVE_DIR}/CortexCallAudio.driver/Contents/MacOS/CortexCallAudio"
  LIVE_TEST_BINARY="${TEMP_DIR}/driver-live-contract-test"
  clang \
    -std=c11 \
    -Wall -Wextra -Werror -Wpedantic -Wno-four-char-constants \
    -mmacosx-version-min=14.2 \
    -isysroot "${SDK_PATH}" \
    "${ROOT_DIR}/tests/driver-live-contract-test.c" \
    -framework CoreAudio \
    -framework CoreFoundation \
    -ldl \
    -o "${LIVE_TEST_BINARY}"
  "${LIVE_TEST_BINARY}" "${LIVE_DRIVER_BINARY}"
fi
print -- 'PASS: Cortex Call Audio source scaffold compiles, links, and is intentionally not installed or signed.'
