#!/bin/zsh
set -euo pipefail

PROJECT_DIR=${0:A:h:h}
POLICY_PATH=${PROJECT_DIR}/scripts/lib/local-concierge-macos-dev-profile.zsh
WRAPPER_PATH=${PROJECT_DIR}/scripts/run-local-concierge-macos-dev.sh

source "${POLICY_PATH}"

fail() {
  print -u2 -- "Local Concierge macOS development wrapper verification failed: $1"
  exit 1
}

assert_equal() {
  local expected=$1
  local actual=$2
  local label=$3
  [[ "${actual}" == "${expected}" ]] || fail "${label}: expected '${expected}', received '${actual}'"
}

assert_rejected() {
  local value=$1
  if cortex_local_concierge_resolve_dev_profile "${value}" >/dev/null 2>&1; then
    fail "profile '${value}' must be rejected"
  fi
}

/bin/zsh -n "${POLICY_PATH}"
/bin/zsh -n "${WRAPPER_PATH}"

if ! /usr/bin/grep -Fxq 'export CORTEX_LOCAL_CONCIERGE_DEV_PHONE_DIAL_STRATEGY=keypad' "${WRAPPER_PATH}"; then
  fail 'the development wrapper must use the reviewed Keypad automatic dial strategy'
fi
if ! /usr/bin/grep -Fq "if [[ \"\$1\" == '--prepare-for-electron-dev' ]]; then" "${WRAPPER_PATH}"; then
  fail 'the development wrapper must expose only the fixed electron:dev prepare mode'
fi
if ! /usr/bin/grep -Fq 'CORTEX_LOCAL_CONCIERGE_DEV_PREPARED_PROFILE=${profile}' "${WRAPPER_PATH}"; then
  fail 'the development wrapper must report the prepared closed profile to electron:dev'
fi
if ! /usr/bin/grep -Fq 'CORTEX_LOCAL_CONCIERGE_DEV_LAUNCHER_PID' "${WRAPPER_PATH}"; then
  fail 'the development wrapper must preserve the concurrent-launch interlock in prepare mode'
fi
if ! /usr/bin/grep -Fq "CORTEX_LOCAL_CONCIERGE_DEV_LAUNCH_PROFILE='' exec bun run electron:dev" "${WRAPPER_PATH}"; then
  fail 'the explicit wrapper must not let the one-command BlackHole preset overwrite its selected profile'
fi

cortex_local_concierge_validate_dev_runtime Darwin development >/dev/null
if cortex_local_concierge_validate_dev_runtime Darwin production >/dev/null 2>&1; then
  fail 'NODE_ENV=production must be rejected'
fi
if cortex_local_concierge_validate_dev_runtime Darwin PRODUCTION >/dev/null 2>&1; then
  fail 'case-variant production NODE_ENV must be rejected'
fi
if cortex_local_concierge_validate_dev_runtime Linux development >/dev/null 2>&1; then
  fail 'non-macOS platforms must be rejected'
fi

assert_equal blackhole-dual-development-v1 "$(cortex_local_concierge_resolve_dev_profile '')" 'empty profile default'
assert_equal cortex-driver-v1 "$(cortex_local_concierge_resolve_dev_profile cortex-driver-v1)" 'explicit Cortex profile'
assert_equal blackhole-dual-development-v1 "$(cortex_local_concierge_resolve_dev_profile blackhole-dual-development-v1)" 'dual-BlackHole profile'
assert_rejected 'BlackHole 2ch'
assert_rejected 'BlackHole 16ch'
assert_rejected 'Cortex AI Voice'
assert_rejected 'blackhole-dual-development-v1/../../tmp'
assert_rejected 'production'

cortex_endpoints=$(cortex_local_concierge_profile_endpoints cortex-driver-v1)
assert_equal $'Cortex AI Voice\nCortex Phone Mic\nCortex Call Output\nCortex Call Capture' "${cortex_endpoints}" 'Cortex endpoints'
blackhole_endpoints=$(cortex_local_concierge_profile_endpoints blackhole-dual-development-v1)
assert_equal $'BlackHole 2ch\nBlackHole 16ch' "${blackhole_endpoints}" 'dual-BlackHole endpoints'

cortex_inventory=$'Audio:\n\n    Devices:\n\n        Cortex AI Voice:\n          Output Channels: 2\n        Cortex Phone Mic:\n          Input Channels: 2\n        Cortex Call Output:\n          Output Channels: 2\n        Cortex Call Capture:\n          Input Channels: 2'
cortex_local_concierge_verify_dev_inventory cortex-driver-v1 "${cortex_inventory}" >/dev/null

blackhole_inventory=$'Audio:\n\n    Devices:\n\n        BlackHole 2ch:\n          Output Channels: 2\n        BlackHole 16ch:\n          Input Channels: 16'
cortex_local_concierge_verify_dev_inventory blackhole-dual-development-v1 "${blackhole_inventory}" >/dev/null

if cortex_local_concierge_verify_dev_inventory blackhole-dual-development-v1 $'BlackHole 2ch:\nBlackHole 16ch copy:' >/dev/null 2>&1; then
  fail 'a similarly named BlackHole endpoint must not satisfy the profile'
fi
if cortex_local_concierge_verify_dev_inventory blackhole-dual-development-v1 $'BlackHole 2ch:\nBlackHole 16ch:\nBlackHole 16ch:' >/dev/null 2>&1; then
  fail 'duplicate BlackHole endpoint labels must be rejected'
fi
if cortex_local_concierge_verify_dev_inventory cortex-driver-v1 $'Cortex AI Voice:\nCortex Phone Mic:\nCortex Call Output:' >/dev/null 2>&1; then
  fail 'an incomplete Cortex profile must be rejected'
fi

# The launcher is a read-only preflight plus env/exec wrapper. Keep privileged
# mutation and UI automation outside this path.
if /usr/bin/grep -Eq '(^|[;&|[:space:]])(sudo|installer|launchctl|killall|osascript|cliclick|brew)([[:space:]]|$)' "${WRAPPER_PATH}"; then
  fail 'wrapper contains a forbidden mutation or UI-automation command'
fi

print -- 'Local Concierge macOS development wrapper verification passed.'
