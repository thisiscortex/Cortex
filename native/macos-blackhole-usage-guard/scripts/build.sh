#!/bin/zsh
set -euo pipefail

SCRIPT_DIR=${0:A:h}
ROOT_DIR=${SCRIPT_DIR:h}
OUT_DIR=${1:-"${ROOT_DIR}/build"}
OUT_DIR=${OUT_DIR:A}
case "${OUT_DIR}" in
  /|/System|/System/*|/Library|/Library/*|/usr|/usr/*|/Applications|/Applications/*)
    print -u2 -- 'Refusing a system-owned output directory.'
    exit 64
    ;;
esac
SDK_PATH=$(xcrun --sdk macosx --show-sdk-path)
mkdir -p -- "${OUT_DIR}"
clang -std=c11 -Wall -Wextra -Werror -Wpedantic -Wconversion -Wshadow \
  -fno-common -fvisibility=hidden -fstack-protector-strong \
  -mmacosx-version-min=14.2 -isysroot "${SDK_PATH}" \
  "${ROOT_DIR}/src/main.c" -framework CoreAudio -framework CoreFoundation \
  -o "${OUT_DIR}/cortex-blackhole-usage-guard"
chmod 0755 "${OUT_DIR}/cortex-blackhole-usage-guard"
print -r -- "${OUT_DIR}/cortex-blackhole-usage-guard"
