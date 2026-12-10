#!/bin/zsh
set -euo pipefail

SCRIPT_DIR=${0:A:h}
ROOT_DIR=${SCRIPT_DIR:h}
TEMP_DIR=$(mktemp -d "${TMPDIR:-/tmp}/cortex-blackhole-usage-guard.XXXXXX")
trap 'rm -rf -- "${TEMP_DIR}"' EXIT

if grep -Eq -- 'AudioObjectSetPropertyData|AudioDevice(Start|Stop|CreateIOProcID)|AudioServerPlugIn' "${ROOT_DIR}/src/main.c"; then
  print -u2 -- 'BlackHole usage guard contains a mutating CoreAudio API.'
  exit 1
fi
binary=$("${SCRIPT_DIR}/build.sh" "${TEMP_DIR}")
set +e
stdout=$("${binary}" 2>"${TEMP_DIR}/stderr")
exit_code=$?
set -e
[[ "${exit_code}" == 0 || "${exit_code}" == 1 || "${exit_code}" == 2 ]] || exit 1
node -e '
const value = JSON.parse(process.argv[1]);
const exact = (input, keys) => input && typeof input === "object" && !Array.isArray(input)
  && Object.keys(input).sort().join() === [...keys].sort().join();
if (!exact(value, ["schemaVersion", "status", "blocker", "clients"]) || value.schemaVersion !== 1) process.exit(1);
if (!["ready", "blocked"].includes(value.status) || !Array.isArray(value.clients) || value.clients.length > 64) process.exit(1);
for (const client of value.clients) if (!exact(client, ["pid", "bundleId", "blackHole2ch", "blackHole16ch"])) process.exit(1);
' "${stdout}"
print -- 'PASS: BlackHole usage guard is read-only, strict, and runnable.'
