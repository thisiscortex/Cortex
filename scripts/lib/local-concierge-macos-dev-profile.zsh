#!/bin/zsh

# Pure policy helpers for the macOS Local Concierge development launcher.
# Keep this file free of system mutation: the launcher uses it only to choose
# one closed profile and to validate read-only CoreAudio inventory text.

typeset -gr CORTEX_LOCAL_CONCIERGE_DEV_PROFILE_CORTEX='cortex-driver-v1'
typeset -gr CORTEX_LOCAL_CONCIERGE_DEV_PROFILE_BLACKHOLE='blackhole-dual-development-v1'

cortex_local_concierge_validate_dev_runtime() {
  local platform=${1-}
  local node_env=${2-}

  if [[ "${platform}" != Darwin ]]; then
    print -u2 -- 'Local Concierge call audio development is macOS-only.'
    return 64
  fi
  if [[ "${node_env:l}" == production ]]; then
    print -u2 -- 'The Local Concierge development call-audio launcher refuses NODE_ENV=production.'
    return 64
  fi
}

cortex_local_concierge_resolve_dev_profile() {
  local requested=${1-}

  case "${requested}" in
    '')
      # The macOS MVP Phone automation owns these exact selectors. Keep the
      # unfinished Cortex driver available only as an explicit development
      # choice; a plain launcher invocation must select the proven inventory
      # profile that the Phone runner actually uses.
      print -r -- "${CORTEX_LOCAL_CONCIERGE_DEV_PROFILE_BLACKHOLE}"
      ;;
    "${CORTEX_LOCAL_CONCIERGE_DEV_PROFILE_CORTEX}")
      print -r -- "${CORTEX_LOCAL_CONCIERGE_DEV_PROFILE_CORTEX}"
      ;;
    "${CORTEX_LOCAL_CONCIERGE_DEV_PROFILE_BLACKHOLE}")
      print -r -- "${CORTEX_LOCAL_CONCIERGE_DEV_PROFILE_BLACKHOLE}"
      ;;
    *)
      print -u2 -- 'Unsupported Local Concierge development call-audio profile. Use cortex-driver-v1 or blackhole-dual-development-v1.'
      return 64
      ;;
  esac
}

cortex_local_concierge_profile_endpoints() {
  local profile=${1-}

  case "${profile}" in
    "${CORTEX_LOCAL_CONCIERGE_DEV_PROFILE_CORTEX}")
      print -r -- 'Cortex AI Voice'
      print -r -- 'Cortex Phone Mic'
      print -r -- 'Cortex Call Output'
      print -r -- 'Cortex Call Capture'
      ;;
    "${CORTEX_LOCAL_CONCIERGE_DEV_PROFILE_BLACKHOLE}")
      print -r -- 'BlackHole 2ch'
      print -r -- 'BlackHole 16ch'
      ;;
    *)
      print -u2 -- 'The resolved Local Concierge development call-audio profile is invalid.'
      return 64
      ;;
  esac
}

cortex_local_concierge_inventory_endpoint_count() {
  local endpoint=${1-}
  local inventory=${2-}

  # system_profiler renders an audio-device heading as an indented, exact
  # "<name>:" line. A substring match could adopt a similarly named device.
  /usr/bin/awk -v target="${endpoint}:" '
    {
      line = $0
      sub(/^[[:space:]]+/, "", line)
      sub(/[[:space:]]+$/, "", line)
      if (line == target) count += 1
    }
    END { print count + 0 }
  ' <<<"${inventory}"
}

cortex_local_concierge_verify_dev_inventory() {
  local profile=${1-}
  local inventory=${2-}
  local endpoint count
  local -a endpoints

  endpoints=("${(@f)$(cortex_local_concierge_profile_endpoints "${profile}")}") || return $?
  for endpoint in "${endpoints[@]}"; do
    count=$(cortex_local_concierge_inventory_endpoint_count "${endpoint}" "${inventory}") || return $?
    if [[ "${count}" != 1 ]]; then
      print -u2 -- "CoreAudio must expose exactly one ${endpoint}; found ${count}. Restart after installing the selected development driver(s), then retry."
      return 69
    fi
  done
}
