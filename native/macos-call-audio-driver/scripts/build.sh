#!/bin/zsh
set -euo pipefail

SCRIPT_DIR=${0:A:h}
ROOT_DIR=${SCRIPT_DIR:h}
OUT_DIR=${1:-"${ROOT_DIR}/build"}

if [[ -z "${OUT_DIR}" || "${OUT_DIR}" == "/" ]]; then
  print -u2 -- 'Refusing an empty or root output directory.'
  exit 64
fi

# This is an inspect-only source scaffold, never an installer. Resolve the
# lexical output path before the one deliberate recursive removal below and
# reject every system-owned location, including the Core Audio HAL roots. Do
# not loosen this for a release: a reviewed installer must own that separate
# mutation boundary.
OUT_DIR=${OUT_DIR:A}
case "${OUT_DIR}" in
  /System|/System/*|/Library|/Library/*|/usr|/usr/*|/bin|/bin/*|/sbin|/sbin/*|/Applications|/Applications/*|/private/var/db|/private/var/db/*)
    print -u2 -- 'Refusing a system-owned output directory; this scaffold must never install a HAL driver.'
    exit 64
    ;;
esac

SDK_PATH=$(xcrun --sdk macosx --show-sdk-path)
DRIVER_DIR="${OUT_DIR}/CortexCallAudio.driver"
BINARY_PATH="${DRIVER_DIR}/Contents/MacOS/CortexCallAudio"

if (( ${+CORTEX_CALL_AUDIO_EXPERIMENTAL_IO} || ${+CORTEX_CALL_AUDIO_EXPERIMENTAL_RING_CAPACITY_FRAMES} )); then
  print -u2 -- 'Legacy CORTEX_CALL_AUDIO_EXPERIMENTAL_* inputs are forbidden; use the reviewed CORTEX_CALL_AUDIO_LIVE_* contract.'
  exit 64
fi

LIVE_IO=${CORTEX_CALL_AUDIO_LIVE_IO:-0}
LIVE_RING_CAPACITY=${CORTEX_CALL_AUDIO_LIVE_RING_CAPACITY_FRAMES:-}
RELEASE_VERSION=${CORTEX_CALL_AUDIO_RELEASE_VERSION:-}
BUILD_NUMBER=${CORTEX_CALL_AUDIO_BUILD_NUMBER:-}
typeset -a LIVE_FLAGS=()

if [[ -n "${RELEASE_VERSION}" || -n "${BUILD_NUMBER}" ]]; then
  if [[ -z "${RELEASE_VERSION}" || -z "${BUILD_NUMBER}" ]]; then
    print -u2 -- 'CORTEX_CALL_AUDIO_RELEASE_VERSION and CORTEX_CALL_AUDIO_BUILD_NUMBER must be supplied together.'
    exit 64
  fi
  if [[ ! "${RELEASE_VERSION}" =~ '^[0-9]+\.[0-9]+\.[0-9]+([-.][0-9A-Za-z.-]+)?$' ]]; then
    print -u2 -- 'CORTEX_CALL_AUDIO_RELEASE_VERSION must be SemVer-compatible.'
    exit 64
  fi
  if [[ ! "${BUILD_NUMBER}" =~ '^[1-9][0-9]*$' ]]; then
    print -u2 -- 'CORTEX_CALL_AUDIO_BUILD_NUMBER must be a positive decimal integer.'
    exit 64
  fi
else
  RELEASE_VERSION=0.0.0
  BUILD_NUMBER=0
fi

case "${LIVE_IO}" in
  0|'')
    if [[ -n "${LIVE_RING_CAPACITY}" ]]; then
      print -u2 -- 'A ring capacity override requires CORTEX_CALL_AUDIO_LIVE_IO=1.'
      exit 64
    fi
    ;;
  1)
    LIVE_FLAGS+=("-DCORTEX_CALL_AUDIO_LIVE_IO=1")
    if [[ -n "${LIVE_RING_CAPACITY}" ]]; then
      if [[ ! "${LIVE_RING_CAPACITY}" =~ '^[0-9]+$' ]]; then
        print -u2 -- 'CORTEX_CALL_AUDIO_LIVE_RING_CAPACITY_FRAMES must be an integer.'
        exit 64
      fi
      LIVE_FLAGS+=("-DCORTEX_CALL_AUDIO_LIVE_RING_CAPACITY_FRAMES=${LIVE_RING_CAPACITY}")
    fi
    ;;
  *)
    print -u2 -- 'CORTEX_CALL_AUDIO_LIVE_IO must be exactly 0 or 1.'
    exit 64
    ;;
esac

rm -rf -- "${DRIVER_DIR}"
mkdir -p -- "${DRIVER_DIR}/Contents/MacOS" "${DRIVER_DIR}/Contents/Resources"
cp -- "${ROOT_DIR}/Resources/Info.plist" "${DRIVER_DIR}/Contents/Info.plist"
/usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString ${RELEASE_VERSION}" "${DRIVER_DIR}/Contents/Info.plist"
/usr/libexec/PlistBuddy -c "Set :CFBundleVersion ${BUILD_NUMBER}" "${DRIVER_DIR}/Contents/Info.plist"

clang \
  -std=c11 \
  -Wall -Wextra -Werror -Wpedantic -Wno-four-char-constants \
  -fvisibility=hidden \
  -mmacosx-version-min=14.2 \
  -isysroot "${SDK_PATH}" \
  -bundle \
  -Wl,-exported_symbol,_CortexCallAudioFactory \
  "${LIVE_FLAGS[@]}" \
  -framework CoreAudio \
  -framework CoreFoundation \
  -framework AudioToolbox \
  "${ROOT_DIR}/src/CortexCallAudio.c" \
  -o "${BINARY_PATH}"

plutil -lint "${DRIVER_DIR}/Contents/Info.plist" >/dev/null
if [[ "${LIVE_IO}" == 1 ]]; then
  print -- "Built unsigned development-live driver (not installed): ${DRIVER_DIR}"
else
  print -- "Built unsigned fail-closed scaffold: ${DRIVER_DIR}"
fi
