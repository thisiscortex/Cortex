#!/bin/zsh

# Pure, side-effect-free release policy helpers. Keep these functions separate
# from build-release.sh so the rejection rules can be verified without access
# to production certificates or Apple notarization credentials.

cortex_release_valid_team_id() {
  [[ "${1:-}" =~ '^[A-Z0-9]{10}$' ]]
}

cortex_release_valid_version() {
  [[ "${1:-}" =~ '^[0-9]+\.[0-9]+\.[0-9]+([.-][0-9A-Za-z][0-9A-Za-z.-]*)?$' ]]
}

cortex_release_valid_build_number() {
  [[ "${1:-}" =~ '^[1-9][0-9]*$' ]]
}

cortex_release_valid_identity() {
  local role=${1:-}
  local identity=${2:-}
  local team_id=${3:-}

  cortex_release_valid_team_id "${team_id}" || return 1
  [[ "${role}" == 'Application' || "${role}" == 'Installer' ]] || return 1
  [[ -n "${identity}" && "${identity}" != '-' ]] || return 1
  [[ "${identity}" != *$'\n'* && "${identity}" != *$'\r'* ]] || return 1
  [[ "${identity}" == "Developer ID ${role}: "*" (${team_id})" ]] || return 1
  [[ "${identity}" != "Developer ID ${role}:  (${team_id})" ]]
}

cortex_release_identity_listing_contains() {
  local listing=${1:-}
  local wanted=${2:-}
  local line candidate

  while IFS= read -r line; do
    [[ "${line}" == *\"*\"* ]] || continue
    candidate=${line#*\"}
    candidate=${candidate%%\"*}
    [[ "${candidate}" == "${wanted}" ]] && return 0
  done <<< "${listing}"
  return 1
}

cortex_release_valid_driver_signature_report() {
  local report=${1:-}
  local identity=${2:-}
  local team_id=${3:-}
  local bundle_id=${4:-com.local.cortex.call-audio}

  cortex_release_valid_identity Application "${identity}" "${team_id}" || return 1
  [[ "${report}" == *$'Identifier='"${bundle_id}"$'\n'* || "${report}" == *$'Identifier='"${bundle_id}" ]] || return 1
  [[ "${report}" == *$'TeamIdentifier='"${team_id}"$'\n'* || "${report}" == *$'TeamIdentifier='"${team_id}" ]] || return 1
  [[ "${report}" == *$'Authority='"${identity}"$'\n'* || "${report}" == *$'Authority='"${identity}" ]] || return 1
  [[ "${report}" == *'flags='*'(runtime)'* ]] || return 1
  [[ "${report}" == *$'Timestamp='* ]] || return 1
  [[ "${report:l}" != *'adhoc'* ]]
}

cortex_release_valid_package_signature_report() {
  local report=${1:-}
  local identity=${2:-}
  local team_id=${3:-}

  cortex_release_valid_identity Installer "${identity}" "${team_id}" || return 1
  [[ "${report}" == *'Status: signed by a certificate trusted by macOS'* || "${report}" == *'Status: signed by a certificate trusted by Mac OS X'* ]] || return 1
  [[ "${report}" == *"${identity}"* ]] || return 1
  [[ "${report:l}" != *'unsigned'* && "${report:l}" != *'adhoc'* ]]
}

cortex_release_valid_notary_status() {
  [[ "${1:-}" == 'Accepted' ]]
}
