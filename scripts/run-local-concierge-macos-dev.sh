#!/bin/zsh
set -euo pipefail

PROJECT_DIR=${0:A:h:h}
DRIVER_PATH=/Library/Audio/Plug-Ins/HAL/CortexCallAudio.driver
PROFILE_POLICY_PATH=${PROJECT_DIR}/scripts/lib/local-concierge-macos-dev-profile.zsh
PREPARE_FOR_ELECTRON_DEV=0

case "$#" in
  0)
    ;;
  1)
    if [[ "$1" == '--prepare-for-electron-dev' ]]; then
      PREPARE_FOR_ELECTRON_DEV=1
    else
      print -u2 -- 'Unsupported Local Concierge development launcher argument.'
      exit 64
    fi
    ;;
  *)
    print -u2 -- 'Unsupported Local Concierge development launcher argument.'
    exit 64
    ;;
esac

source "${PROFILE_POLICY_PATH}"

cortex_local_concierge_validate_dev_runtime "$(/usr/bin/uname -s)" "${NODE_ENV:-}" || exit $?
profile=$(cortex_local_concierge_resolve_dev_profile "${CORTEX_LOCAL_CONCIERGE_DEV_CALL_AUDIO_PROFILE:-}") || exit $?

if [[ "${profile}" == "${CORTEX_LOCAL_CONCIERGE_DEV_PROFILE_CORTEX}" && ! -d "${DRIVER_PATH}" ]]; then
  print -u2 -- 'Cortex Call Audio is not installed. Build and approve the development package first.'
  exit 69
fi
if [[ "${profile}" == "${CORTEX_LOCAL_CONCIERGE_DEV_PROFILE_BLACKHOLE}"
  && ! -x /opt/homebrew/bin/SwitchAudioSource
  && ! -x /usr/local/bin/SwitchAudioSource ]]; then
  print -u2 -- 'SwitchAudioSource is unavailable. Install switchaudio-osx before starting the BlackHole call-audio profile.'
  exit 69
fi

# When electron:dev invokes this file in prepare mode, it is the one allowed
# matching launcher PID. Any other development launcher remains a contention
# failure; no second process may contend for the system-audio lease.
launcher_pid=''
if (( PREPARE_FOR_ELECTRON_DEV )); then
  launcher_pid=${CORTEX_LOCAL_CONCIERGE_DEV_LAUNCHER_PID:-}
  if [[ "${launcher_pid}" != <-> || "${launcher_pid}" == 0 ]]; then
    print -u2 -- 'The Local Concierge development preflight requires its exact launcher PID.'
    exit 64
  fi
fi
running_launcher_pids=$(/usr/bin/pgrep -f '[n]ode .*scripts/electron-dev\.js' 2>/dev/null || true)
for running_launcher_pid in ${(f)running_launcher_pids}; do
  if (( PREPARE_FOR_ELECTRON_DEV )) && [[ "${running_launcher_pid}" == "${launcher_pid}" ]]; then
    continue
  fi
  print -u2 -- 'Cortex Electron development is already running. Stop that launch before starting the call-audio profile.'
  exit 75
done

# `system_profiler` is read-only. The closed profile policy requires exactly one
# instance of every fixed endpoint and never accepts an env-provided label.
audio_inventory=$(/usr/sbin/system_profiler SPAudioDataType -detailLevel mini 2>/dev/null || true)
cortex_local_concierge_verify_dev_inventory "${profile}" "${audio_inventory}" || exit $?

if [[ "${profile}" == "${CORTEX_LOCAL_CONCIERGE_DEV_PROFILE_BLACKHOLE}" ]]; then
  guard_dir=${PROJECT_DIR}/.cortex-run/local-concierge-native
  guard_path=$("${PROJECT_DIR}/native/macos-blackhole-usage-guard/scripts/build.sh" "${guard_dir}")
  [[ -x "${guard_path}" && ! -L "${guard_path}" ]] || {
    print -u2 -- 'The read-only BlackHole usage guard could not be built.'
    exit 69
  }
  export CORTEX_LOCAL_CONCIERGE_BLACKHOLE_USAGE_GUARD="${guard_path}"
fi

export CORTEX_LOCAL_CONCIERGE_ENABLED=1
export CORTEX_LOCAL_CONCIERGE_UI=1
export CORTEX_LOCAL_CONCIERGE_MCP=1
export CORTEX_LOCAL_CONCIERGE_DIRECT_CALL=1
export CORTEX_LOCAL_CONCIERGE_ASSISTED_DIAL=1
export CORTEX_LOCAL_CONCIERGE_MACOS_CONTINUITY_HANDOFF=1
export CORTEX_LOCAL_CONCIERGE_DEV_ASSISTED_HANDOFF=1
export CORTEX_LOCAL_CONCIERGE_AUTOMATIC_DIAL=1
export CORTEX_LOCAL_CONCIERGE_PHONE_AUTOMATION=1
export CORTEX_LOCAL_CONCIERGE_DEV_PHONE_AUTOMATION=1
# The reviewed Phone 26 Keypad action is the automatic path. Set this to
# `tel` only when diagnosing the separate user-confirmed macOS handoff; it is
# never an automatic retry after any native action.
export CORTEX_LOCAL_CONCIERGE_DEV_PHONE_DIAL_STRATEGY=keypad
export CORTEX_LOCAL_CONCIERGE_BUSINESS_CALL_REALTIME=1
# Keep a development-only fallback for a transient/missing native live-call
# surface. The normal Phone 26 path recognizes the localized NotificationCenter
# banner first; real remote speech remains an exact-attempt fallback proof.
export CORTEX_LOCAL_CONCIERGE_DEV_SPEECH_IMPLIES_CONNECTION=1
# Phone 26 places this call as FaceTime Audio and hands its live controls to
# NotificationCenter, so Phone itself never shows a dial transition or End Call
# control. Accept the exact single Call AXPress as the dial action; call
# observation then uses the NotificationCenter banner instead.
export CORTEX_LOCAL_CONCIERGE_DEV_PRESS_ONLY_DIAL=1
# The live call is a FaceTime Audio call whose controls may never reach the
# accessibility tree. Allow ending it by quitting the app that owns it, so a
# finished conversation does not require the user to hang up by hand.
export CORTEX_LOCAL_CONCIERGE_DEV_QUIT_FACETIME_TO_END=1
export CORTEX_LOCAL_CONCIERGE_DEV_CALL_AUDIO=1
export CORTEX_LOCAL_CONCIERGE_DEV_CALL_AUDIO_PROFILE="${profile}"

if (( PREPARE_FOR_ELECTRON_DEV )); then
  # This is a narrow machine-readable handshake for the trusted local
  # electron:dev parent. It has no target, credential, device ID, or audio.
  print -r -- "CORTEX_LOCAL_CONCIERGE_DEV_PREPARED_PROFILE=${profile}"
  print -r -- "CORTEX_LOCAL_CONCIERGE_BLACKHOLE_USAGE_GUARD=${CORTEX_LOCAL_CONCIERGE_BLACKHOLE_USAGE_GUARD:-}"
  exit 0
fi

cd "${PROJECT_DIR}"
# This outer wrapper has already performed its selected-profile preflight. An
# ignored one-command BlackHole preset must not overwrite an intentional
# `cortex-driver-v1` wrapper invocation or repeat the preparation in its child.
CORTEX_LOCAL_CONCIERGE_DEV_LAUNCH_PROFILE='' exec bun run electron:dev
