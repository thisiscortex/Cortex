#!/bin/zsh
set -euo pipefail

SCRIPT_DIR=${0:A:h}
ROOT_DIR=${SCRIPT_DIR:h}
OUT_DIR=${1:-"${ROOT_DIR}/build"}
OUT_DIR=${OUT_DIR:A}
case "${OUT_DIR}" in
  /|/System|/System/*|/Library|/Library/*|/usr|/usr/*|/bin|/bin/*|/sbin|/sbin/*|/Applications|/Applications/*)
    print -u2 -- 'Refusing a system-owned output directory.'
    exit 64
    ;;
esac

typeset -a ARCHS
if [[ -n "${CORTEX_CALL_AUDIO_DOCTOR_ARCHS:-}" ]]; then
  ARCHS=( ${(z)CORTEX_CALL_AUDIO_DOCTOR_ARCHS} )
else
  ARCHS=( arm64 x86_64 )
fi
if (( ${#ARCHS} < 1 || ${#ARCHS} > 2 )); then
  print -u2 -- 'CORTEX_CALL_AUDIO_DOCTOR_ARCHS must contain arm64, x86_64, or both.'
  exit 64
fi
typeset -A SEEN=()
for arch in "${ARCHS[@]}"; do
  if [[ "${arch}" != arm64 && "${arch}" != x86_64 ]] || (( ${+SEEN[${arch}]} )); then
    print -u2 -- 'CORTEX_CALL_AUDIO_DOCTOR_ARCHS must contain unique supported architectures.'
    exit 64
  fi
  SEEN[${arch}]=1
done

SDK_PATH=$(xcrun --sdk macosx --show-sdk-path)
BUILD_DIR=$(mktemp -d "${TMPDIR:-/tmp}/cortex-call-audio-doctor-build.XXXXXX")
trap 'rm -rf -- "${BUILD_DIR}"' EXIT
mkdir -p -- "${OUT_DIR}"
OUTPUT="${OUT_DIR}/cortex-call-audio-doctor"
typeset -a THIN_BINARIES=()

for arch in "${ARCHS[@]}"; do
  thin="${BUILD_DIR}/cortex-call-audio-doctor-${arch}"
  clang \
    -std=c11 \
    -arch "${arch}" \
    -Wall -Wextra -Werror -Wpedantic -Wconversion -Wshadow \
    -fno-common -fvisibility=hidden -fstack-protector-strong \
    -mmacosx-version-min=14.2 \
    -isysroot "${SDK_PATH}" \
    -Wl,-dead_strip \
    -I "${ROOT_DIR}/include" \
    "${ROOT_DIR}/src/CortexCallAudioProbeModel.c" \
    "${ROOT_DIR}/src/main.c" \
    -framework CoreAudio \
    -framework CoreFoundation \
    -o "${thin}"
  THIN_BINARIES+=( "${thin}" )
done

if (( ${#THIN_BINARIES} == 1 )); then
  cp -p -- "${THIN_BINARIES[1]}" "${OUTPUT}"
else
  lipo -create "${THIN_BINARIES[@]}" -output "${OUTPUT}"
fi
chmod 0755 "${OUTPUT}"
print -- "Built read-only CoreAudio doctor: ${OUTPUT}"
