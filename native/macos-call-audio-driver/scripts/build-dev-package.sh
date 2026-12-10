#!/bin/zsh
set -euo pipefail

# Build a local, unsigned Installer package for an explicitly authorized
# development machine. This is not the release/signing pipeline: the driver is
# ad-hoc signed and the package has no Developer ID Installer signature.

SCRIPT_DIR=${0:A:h}
ROOT_DIR=${SCRIPT_DIR:h}
OUTPUT_PATH=${1:-"${ROOT_DIR}/build/CortexCallAudioDevelopment.pkg"}

if [[ "$(uname -s)" != "Darwin" ]]; then
  print -u2 -- 'Cortex Call Audio development packages can only be built on macOS.'
  exit 64
fi

OUTPUT_PATH=${OUTPUT_PATH:A}
case "${OUTPUT_PATH}" in
  /System|/System/*|/Library|/Library/*|/usr|/usr/*|/bin|/bin/*|/sbin|/sbin/*|/Applications|/Applications/*|/private/var/db|/private/var/db/*)
    print -u2 -- 'Refusing to write a development package into a system-owned location.'
    exit 64
    ;;
esac
if [[ "${OUTPUT_PATH:e}" != "pkg" ]]; then
  print -u2 -- 'The development package output must end in .pkg.'
  exit 64
fi

WORK_DIR=$(mktemp -d "${TMPDIR:-/tmp}/cortex-call-audio-package.XXXXXX")
cleanup() {
  case "${WORK_DIR:-}" in
    "${TMPDIR:-/tmp}"/cortex-call-audio-package.*|"${TMPDIR:-/tmp}"cortex-call-audio-package.*)
      rm -rf -- "${WORK_DIR}"
      ;;
  esac
}
trap cleanup EXIT INT TERM

BUILD_DIR="${WORK_DIR}/build"
PAYLOAD_ROOT="${WORK_DIR}/payload"
INSTALL_DIR="${PAYLOAD_ROOT}/Library/Audio/Plug-Ins/HAL"
DRIVER_DIR="${BUILD_DIR}/CortexCallAudio.driver"

CORTEX_CALL_AUDIO_LIVE_IO=1 "${SCRIPT_DIR}/build.sh" "${BUILD_DIR}"
/usr/bin/codesign --force --sign - --timestamp=none "${DRIVER_DIR}"
/usr/bin/codesign --verify --strict "${DRIVER_DIR}"

mkdir -p -- "${INSTALL_DIR}" "${OUTPUT_PATH:h}"
DITTONORSRC=1 /usr/bin/ditto --norsrc --noextattr --noqtn --noacl \
  "${DRIVER_DIR}" "${INSTALL_DIR}/CortexCallAudio.driver"
chmod -R go-w "${INSTALL_DIR}/CortexCallAudio.driver"
/usr/bin/xattr -cr "${PAYLOAD_ROOT}"
/usr/sbin/dot_clean -m "${PAYLOAD_ROOT}"

if /usr/bin/find "${PAYLOAD_ROOT}" -name '._*' -print -quit | /usr/bin/grep -q .; then
  print -u2 -- 'Refusing to package AppleDouble metadata in the development driver payload.'
  exit 1
fi

COPYFILE_DISABLE=1 /usr/bin/pkgbuild \
  --root "${PAYLOAD_ROOT}" \
  --identifier com.local.cortex.call-audio.development \
  --version 0.0.0 \
  --install-location / \
  --ownership recommended \
  "${OUTPUT_PATH}"

print -- "Built local development package: ${OUTPUT_PATH}"
print -- 'This package is unsigned and intended only for an explicitly approved local test Mac.'
print -- 'Open it in macOS Installer to authorize installation; restart the Mac before testing Phone audio routes.'
