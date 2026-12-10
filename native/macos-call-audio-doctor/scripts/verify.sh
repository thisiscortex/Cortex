#!/bin/zsh
set -euo pipefail

SCRIPT_DIR=${0:A:h}
ROOT_DIR=${SCRIPT_DIR:h}
TEMP_DIR=$(mktemp -d "${TMPDIR:-/tmp}/cortex-call-audio-doctor-verify.XXXXXX")
trap 'rm -rf -- "${TEMP_DIR}"' EXIT
SDK_PATH=$(xcrun --sdk macosx --show-sdk-path)

if grep -Eq -- 'AudioObjectSetPropertyData|AudioDevice(Start|Stop|CreateIOProcID)|AudioServerPlugIn|kAudioHardwarePropertyDefault' \
  "${ROOT_DIR}/src/main.c" "${ROOT_DIR}/src/CortexCallAudioProbeModel.c"; then
  print -u2 -- 'Probe sources contain a CoreAudio mutation, default-device, IOProc, or driver API.'
  exit 1
fi

clang \
  -std=c11 \
  -Wall -Wextra -Werror -Wpedantic -Wconversion -Wshadow \
  -fno-common -fstack-protector-strong \
  -mmacosx-version-min=14.2 \
  -isysroot "${SDK_PATH}" \
  -I "${ROOT_DIR}/include" \
  "${ROOT_DIR}/src/CortexCallAudioProbeModel.c" \
  "${ROOT_DIR}/tests/probe-fixture-test.c" \
  -o "${TEMP_DIR}/probe-fixture-test"
"${TEMP_DIR}/probe-fixture-test"

"${ROOT_DIR}/scripts/build.sh" "${TEMP_DIR}/first" >/dev/null
"${ROOT_DIR}/scripts/build.sh" "${TEMP_DIR}/second" >/dev/null
FIRST="${TEMP_DIR}/first/cortex-call-audio-doctor"
SECOND="${TEMP_DIR}/second/cortex-call-audio-doctor"
cmp "${FIRST}" "${SECOND}"
[[ "$(lipo -archs "${FIRST}")" == 'x86_64 arm64' || "$(lipo -archs "${FIRST}")" == 'arm64 x86_64' ]] \
  || { print -u2 -- 'Default build is not universal arm64+x86_64.'; exit 1; }

set +e
REAL_STDOUT=$("${FIRST}" 2>"${TEMP_DIR}/real.stderr")
REAL_STATUS=$?
set -e
node -e '
const doc = JSON.parse(process.argv[1]);
const exact = (value, keys) => value && typeof value === "object" && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
if (!exact(doc, ["schemaVersion", "status", "devices", "blocker"])) process.exit(1);
if (doc.schemaVersion !== 1 || !["ready", "blocked"].includes(doc.status) || !Array.isArray(doc.devices)) process.exit(1);
if (doc.status === "ready" ? (doc.blocker !== null || doc.devices.length !== 4) : doc.blocker !== "missing_or_ambiguous") process.exit(1);
for (const device of doc.devices) {
  if (!exact(device, ["name", "uid", "direction", "sampleRate", "channelCount", "transport"])) process.exit(1);
}
' "${REAL_STDOUT}"
if (( REAL_STATUS == 0 )); then
  print -- 'PASS: real-machine read-only probe found four canonical Cortex endpoints.'
else
  [[ "${REAL_STATUS}" == 1 ]] || { print -u2 -- "Unexpected real-machine probe status: ${REAL_STATUS}"; exit 1; }
  print -- 'PASS: real-machine read-only probe failed closed because canonical endpoints are currently unavailable.'
fi

set +e
ARG_STDOUT=$("${FIRST}" forbidden 2>"${TEMP_DIR}/arg.stderr")
ARG_STATUS=$?
set -e
[[ "${ARG_STATUS}" == 1 ]] \
  || { print -u2 -- 'Probe did not reject a caller argument.'; exit 1; }
[[ "${ARG_STDOUT}" == '{"schemaVersion":1,"status":"blocked","devices":[],"blocker":"missing_or_ambiguous"}' ]] \
  || { print -u2 -- 'Argument rejection did not emit the exact private blocked document.'; exit 1; }
print -- 'PASS: CoreAudio doctor is strict, deterministic, universal, and read-only.'
