#!/bin/bash
# Provision the managed macOS realtime STT runtime used by Electron.
# Arguments are supplied only by Cortex's fixed installer.

set -euo pipefail

if [ "$#" -ne 4 ]; then
  echo "usage: provision-realtime-stt.sh <runtime-dir> <base-python> <daemon> <release>" >&2
  exit 2
fi

RUNTIME_DIR="$1"
BASE_PYTHON="$2"
DAEMON="$3"
RELEASE="$4"
MLX_MODEL="mlx-community/whisper-small-mlx"
WHISPER_MODEL="small"
PREFERRED_ENGINE="${CORTEX_STT_ENGINE:-whisper}"
VENV_PYTHON="$RUNTIME_DIR/bin/python3"
MARKER="$RUNTIME_DIR/release-provisioned"

[ -x "$BASE_PYTHON" ] || { echo "base Python is not executable: $BASE_PYTHON" >&2; exit 1; }
[ -f "$DAEMON" ] || { echo "realtime speech daemon is missing: $DAEMON" >&2; exit 1; }
case "$PREFERRED_ENGINE" in
  mlx|whisper) ;;
  *) echo "unsupported realtime speech engine: $PREFERRED_ENGINE" >&2; exit 2 ;;
esac

mkdir -p "$RUNTIME_DIR"
chmod 700 "$RUNTIME_DIR" 2>/dev/null || true
"$BASE_PYTHON" -m venv "$RUNTIME_DIR"
[ -x "$VENV_PYTHON" ] || { echo "managed speech environment has no Python executable" >&2; exit 1; }
rm -f "$MARKER"

model_for_engine() {
  if [ "$1" = "mlx" ]; then
    printf '%s' "$MLX_MODEL"
  else
    printf '%s' "$WHISPER_MODEL"
  fi
}

run_daemon() {
  local engine="$1"
  shift
  env \
    CORTEX_STT_ENGINE="$engine" \
    "$VENV_PYTHON" "$DAEMON" "$@"
}

install_backend() {
  local engine="$1" attempt=1 output
  while true; do
    if output="$(run_daemon "$engine" --install)" \
      && [[ "$output" == *'"type":"install_complete"'* ]] \
      && [[ "$output" == *"\"engine\":\"$engine\""* ]]; then
      printf '%s\n' "$output"
      return 0
    fi
    printf '%s\n' "$output" >&2
    if [ "$attempt" -ge 3 ]; then
      echo "$engine speech package/model installation failed after 3 attempts" >&2
      return 1
    fi
    echo "$engine speech install attempt $attempt/3 failed; retrying..." >&2
    sleep $((attempt * 2))
    attempt=$((attempt + 1))
  done
}

backend_ready() {
  local engine="$1" output
  if output="$(run_daemon "$engine" </dev/null)" \
    && [[ "$output" == *'"type":"ready"'* ]] \
    && [[ "$output" == *"\"engine\":\"$engine\""* ]]; then
    return 0
  fi
  printf '%s\n' "$output" >&2
  echo "installed $engine speech daemon did not report ready" >&2
  return 1
}

SELECTED_ENGINE="$PREFERRED_ENGINE"
if ! install_backend "$SELECTED_ENGINE" || ! backend_ready "$SELECTED_ENGINE"; then
  if [ "$SELECTED_ENGINE" != "mlx" ]; then
    exit 1
  fi
  echo "MLX setup/readiness failed; falling back to managed OpenAI Whisper small" >&2
  SELECTED_ENGINE="whisper"
  install_backend "$SELECTED_ENGINE" && backend_ready "$SELECTED_ENGINE" || exit 1
fi
SELECTED_MODEL="$(model_for_engine "$SELECTED_ENGINE")"

MARKER_TMP="$MARKER.$$.tmp"
trap 'rm -f "$MARKER_TMP"' EXIT
printf 'engine=%s\nmodel=%s\nrelease=%s\n' \
  "$SELECTED_ENGINE" "$SELECTED_MODEL" "$RELEASE" > "$MARKER_TMP"
chmod 600 "$MARKER_TMP"
mv "$MARKER_TMP" "$MARKER"
trap - EXIT

echo "$SELECTED_ENGINE speech model '$SELECTED_MODEL' is installed and ready"
