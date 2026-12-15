#!/bin/bash
# One-time setup for W3I. Installs the Node, Python, Whisper, and managed
# Pocket TTS dependencies the app and the WhatsApp bot need, and reports on the
# other prerequisites.
# Safe to re-run. Double-click in Finder (opens Terminal) or run from a shell.

set -u

# If this Mac has Apple Silicon hardware but the current process is running
# translated under Rosetta (e.g. Terminal's "Open using Rosetta" is checked,
# or a parent process forced x86_64), `pip` below would resolve arch-specific
# wheels based on the *translated* architecture. cryptography ships a
# universal2 wheel so it's unaffected, but tls-client/curl_cffi don't — they'd
# install an x86_64-only build that imports fine here (still translated) but
# fails at runtime once the native arm64 app spawns this same interpreter.
# Re-exec natively before anything else so every pip/python3 call below sees
# the real hardware architecture. Safe: this file always runs from disk
# (Finder double-click or `bash setup.command`), never piped via curl|bash.
if [ "$(uname -s)" = "Darwin" ] \
   && [ "$(sysctl -n hw.optional.arm64 2>/dev/null)" = "1" ] \
   && [ "$(sysctl -in sysctl.proc_translated 2>/dev/null)" = "1" ]; then
  exec arch -arm64 /bin/bash "$0" "$@"
fi

# Resolve the login shell PATH so Conda/pyenv/nvm environments are found,
# matching what the user gets in a terminal. Fall back to hardcoded common paths
# if the shell query fails (e.g. when double-clicked from Finder cold).
# -ilc sources rc files so PATH matches a real terminal, but those (and macOS
# Terminal's session restore) can print banners like "Restored session: …" to
# stdout. Wrap the value in a sentinel and extract only what's between the
# markers, so banner/MOTD noise can't pollute PATH.
if _CSRAW="$(${SHELL:-/bin/zsh} -ilc 'printf "<<CSPATH:%s:CSPATH>>" "$PATH"' 2>/dev/null)" \
   && case "$_CSRAW" in *"<<CSPATH:"*":CSPATH>>"*) true ;; *) false ;; esac; then
  _CSPATH="${_CSRAW#*<<CSPATH:}"; _CSPATH="${_CSPATH%:CSPATH>>*}"
  export PATH="$_CSPATH"
else
  export PATH="$HOME/.bun/bin:$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:$PATH"
fi

cd "$(dirname "$0")" || exit 1

ok()   { printf '  \033[32m✓\033[0m %s\n' "$1"; }
warn() { printf '  \033[33m!\033[0m %s\n' "$1"; }
step() { printf '\n\033[1m▶ %s\033[0m\n' "$1"; }

echo "W3I — setup"

# install.sh passes the data dir of the app being installed, so a development
# build writes its own config instead of the released app's.
CONFIG="${CORTEX_DATA_DIR:-$HOME/.cortex-ai-sessions-w3i}.env"

# Read one literal assignment from the app-owned env file without sourcing it.
# The file contains credentials, so setup must treat every value as inert data.
read_config_value() {
  local wanted="$1" line key value
  [ -f "$CONFIG" ] || return 0
  while IFS= read -r line || [ -n "$line" ]; do
    line="${line#"${line%%[![:space:]]*}"}"
    if [[ "$line" =~ ^([A-Za-z_][A-Za-z0-9_]*)[[:space:]]*=(.*)$ ]]; then
      key="${BASH_REMATCH[1]}"
      [ "$key" = "$wanted" ] || continue
      value="${BASH_REMATCH[2]}"
      value="${value#"${value%%[![:space:]]*}"}"
      value="${value%"${value##*[![:space:]]}"}"
      case "$value" in
        \"*\") value="${value#\"}"; value="${value%\"}" ;;
        \'*\') value="${value#\'}"; value="${value%\'}" ;;
      esac
      printf '%s' "$value"
      return 0
    fi
  done < "$CONFIG"
}

# ── Node dependencies ───────────────────────────────────
step "Node dependencies"
# A checkout keeps its full development manifest. Release bundles instead have
# a generated runtime-only root manifest and inventory marker, so Node's normal
# parent-directory resolution finds bot/MCP packages in data-dir/node_modules.
# Prefer source detection if an old support marker was copied into a checkout;
# unmarked legacy installs retain their previous behavior until updated.
BUN_INSTALL_ARGS=(install)
NPM_INSTALL_ARGS=(install)
SUPPORT_RUNTIME_INSTALL=""
if [ -d app ] && [ -f next.config.mjs ]; then
  ok "source checkout — installing development dependencies"
elif [ -f support-runtime.json ]; then
  ok "installed support directory — installing runtime dependencies only"
  BUN_INSTALL_ARGS+=(--production --frozen-lockfile)
  NPM_INSTALL_ARGS+=(--omit=dev)
  SUPPORT_RUNTIME_INSTALL=1
else
  ok "legacy manifest — installing declared dependencies"
fi
# Skip install when already called from a postinstall hook (npm_lifecycle_event is set),
# otherwise bun/npm install → postinstall → setup → install loops forever.
# A Bun or Node that merely exists on PATH can still be broken (other CPU,
# truncated, too old for the text bun.lock). install.sh hands over the binaries
# it already proved working; otherwise run each candidate before using it.
bun_works() {
  [ -n "$1" ] && [ -x "$1" ] || return 1
  "$1" -e "const [a,b]=Bun.version.split('.').map(Number);process.exit(a>1||(a===1&&b>=2)?0:1)" >/dev/null 2>&1
}
node_works() {
  [ -n "$1" ] && [ -x "$1" ] || return 1
  "$1" -e "process.exit(Number(process.versions.node.split('.')[0])>=20?0:1)" >/dev/null 2>&1 || return 1
  # npm is a `#!/usr/bin/env node` script, so probe it with this node first on PATH.
  [ -x "$(dirname "$1")/npm" ] && PATH="$(dirname "$1"):$PATH" "$(dirname "$1")/npm" --version >/dev/null 2>&1
}
SETUP_BUN=""
for _candidate in "${CORTEX_SETUP_BUN_BIN:-}" "$(command -v bun 2>/dev/null || true)" "$HOME/.bun/bin/bun"; do
  bun_works "$_candidate" && { SETUP_BUN="$_candidate"; break; }
done
SETUP_NODE=""
for _candidate in "${CORTEX_SETUP_NODE_BIN:-}" "$(command -v node 2>/dev/null || true)" "$HOME/.local/bin/node"; do
  node_works "$_candidate" && { SETUP_NODE="$_candidate"; break; }
done
if [ -n "${SETUP_SKIP_INSTALL:-}" ]; then
  ok "skipping install (already running inside package manager lifecycle)"
elif [ -n "$SETUP_BUN" ]; then
  ok "bun: $SETUP_BUN"
  export PATH="$(dirname "$SETUP_BUN"):$PATH"
  if [ -n "$SUPPORT_RUNTIME_INSTALL" ]; then
    "$SETUP_BUN" scripts/install-support-runtime.mjs bun || exit 1
  else
    "$SETUP_BUN" "${BUN_INSTALL_ARGS[@]}" && ok "node_modules installed" || warn "bun install failed"
  fi
elif [ -n "$SETUP_NODE" ]; then
  ok "npm: $(dirname "$SETUP_NODE")/npm"
  export PATH="$(dirname "$SETUP_NODE"):$PATH"
  if [ -n "$SUPPORT_RUNTIME_INSTALL" ]; then
    "$SETUP_NODE" scripts/install-support-runtime.mjs npm || exit 1
  else
    "$(dirname "$SETUP_NODE")/npm" "${NPM_INSTALL_ARGS[@]}" && ok "node_modules installed" || warn "npm install failed"
  fi
else
  warn "No working bun or npm found. Install Node.js (https://nodejs.org) or Bun (https://bun.sh)."
  [ -z "$SUPPORT_RUNTIME_INSTALL" ] || exit 1
fi

# ── Python libraries (claude.ai cookie decryption + API) ─
step "Python libraries (cryptography, tls-client, curl_cffi)"
# Prefer the currently active conda env's python (CONDA_PREFIX), since that's
# almost always what a conda user actually means by "python3" when they run this
# script by hand. Otherwise resolve the same way the running app does
# (lib/paths.ts findPythonBin: login-shell `command -v python3`; PATH was
# already resolved to the login shell's PATH at the top of this script).
#
# A manually-activated conda env (`conda activate foo` without `conda init`)
# only exists in *this* shell process — a fresh login shell (which the app
# spawns at runtime, same as findPythonBin) would never see it, so installing
# there and stopping would repeat the app's original bug. We avoid that by
# pinning whichever interpreter we verify below into the app's config via
# PYTHON_BIN, so the app uses this exact python and the two can never drift.
if [ -n "${CONDA_PREFIX:-}" ] && [ -x "$CONDA_PREFIX/bin/python3" ]; then
  PYTHON3="$CONDA_PREFIX/bin/python3"
else
  PYTHON3="$(command -v python3 || true)"
fi
# Some environments (older venvs, certain conda/pyenv setups) only expose a
# bare `python`, no `python3` alias. Fall back to it, but verify it's actually
# Python 3 first — `python` can still mean Python 2 on older systems, and this
# must mirror the app's own fallback (lib/paths.ts findPythonBin) or the two
# could resolve to different interpreters and drift.
if [ -z "$PYTHON3" ] && command -v python >/dev/null 2>&1 \
   && python -c 'import sys; sys.exit(0 if sys.version_info[0] == 3 else 1)' >/dev/null 2>&1; then
  PYTHON3="$(command -v python)"
fi
PYTHON_OK=""
# openai-whisper (torch) is intentionally NOT in this list: it's a huge,
# failure-prone dependency used only by the optional local-transcription
# fallback (app/api/local/transcribe), unrelated to claude.ai/Codex API
# access. Bundling it with pip's modern resolver means one torch build/wheel
# failure aborts the *entire* install — including tls-client/cryptography,
# which are required for core functionality. Install it separately below so
# it can never block the packages everything else depends on.
PY_PKGS="cryptography tls-client curl_cffi typing_extensions"
verify_py_pkgs() { "$PYTHON3" -c "import cryptography, tls_client, curl_cffi" >/dev/null 2>&1; }
if [ -n "$PYTHON3" ]; then
  ok "python3: $PYTHON3"
  if verify_py_pkgs; then
    ok "cryptography + tls-client + curl_cffi already installed"
    PYTHON_OK=1
  else
    echo "  installing cryptography, tls-client, curl_cffi…"
    # --force-reinstall --no-cache-dir: verify_py_pkgs already failed, which
    # can mean a package is present but broken (e.g. an arch-mismatched wheel
    # left over from a previous run under Rosetta translation) — a plain
    # install would see the requirement as already "satisfied" by version and
    # skip it, leaving the same broken wheel in place. Force pip to actually
    # fetch and replace it.
    # Try plain install first (works in venvs/conda envs), then the two flags
    # needed on PEP 668 "externally managed" system pythons (Homebrew/Debian).
    "$PYTHON3" -m pip install --force-reinstall --no-cache-dir $PY_PKGS >/dev/null 2>&1 \
      || "$PYTHON3" -m pip install --force-reinstall --no-cache-dir --break-system-packages $PY_PKGS >/dev/null 2>&1 \
      || "$PYTHON3" -m pip install --force-reinstall --no-cache-dir --user $PY_PKGS >/dev/null 2>&1
    if verify_py_pkgs; then
      ok "cryptography + tls-client + curl_cffi installed"
      PYTHON_OK=1
    else
      warn "install failed for $PYTHON3 — full pip output for diagnosis:"
      "$PYTHON3" -m pip install --force-reinstall --no-cache-dir --break-system-packages $PY_PKGS || true
      warn "Run manually: $PYTHON3 -m pip install --force-reinstall --no-cache-dir --break-system-packages $PY_PKGS"
    fi
  fi
else
  warn "python3 not found — required for loading claude.ai conversations."
fi

if [ "${CORTEX_INSTALL_LOCAL_VOICE:-0}" = "1" ]; then
step "Local Whisper runtime (optional fallback)"
if command -v ffmpeg >/dev/null 2>&1; then
  ok "ffmpeg: $(command -v ffmpeg)"
elif command -v brew >/dev/null 2>&1; then
  echo "  installing ffmpeg via Homebrew…"
  brew install ffmpeg >/dev/null 2>&1 && ok "ffmpeg installed" \
    || warn "ffmpeg install failed. Run: brew install ffmpeg"
else
  warn "ffmpeg not found — local Whisper fallback needs it. Install Homebrew, then run: brew install ffmpeg"
fi
if [ "${CORTEX_RELEASE_INSTALL:-}" = "1" ] \
   && [ "$(uname -s)" = "Darwin" ]; then
  ok "skipping global openai-whisper package — release installer provisions managed speech"
elif [ -n "$PYTHON3" ]; then
  if "$PYTHON3" -c "import whisper" >/dev/null 2>&1; then
    ok "openai-whisper already installed"
  else
    echo "  installing openai-whisper (best-effort, can be slow — pulls in torch)…"
    "$PYTHON3" -m pip install openai-whisper >/dev/null 2>&1 \
      || "$PYTHON3" -m pip install --break-system-packages openai-whisper >/dev/null 2>&1 \
      || "$PYTHON3" -m pip install --user openai-whisper >/dev/null 2>&1 \
      || warn "optional openai-whisper installation failed; continuing"
    "$PYTHON3" -c "import whisper" >/dev/null 2>&1 \
      && ok "openai-whisper installed" \
      || warn "openai-whisper install failed — local transcription fallback unavailable (other transcription paths still work). Run manually: $PYTHON3 -m pip install --break-system-packages openai-whisper"
  fi
fi
fi # CORTEX_INSTALL_LOCAL_VOICE

VOICE_TTS_PYTHON=""
POCKET_SUPPORTED=1
if [ "$(uname -s)" = Darwin ] && { [ "${CORTEX_ARCH:-}" = x64 ] || [ "$(sysctl -n hw.optional.arm64 2>/dev/null)" != 1 ]; }; then
  POCKET_SUPPORTED=0
  [ "${CORTEX_INSTALL_LOCAL_VOICE:-0}" != 1 ] || warn "Pocket TTS only supports Apple Silicon; skipping local TTS on Intel. Whisper input and hosted TTS remain available."
fi
# Pocket (the only local voice) is downloaded on demand by the app after one consent
# (plans/shared-voice-and-runtime-store). Provisioning it here, eagerly, is opt-in:
# CORTEX_INSTALL_EAGER_POCKET_TTS=1. Same single location either way.
if [ "${CORTEX_INSTALL_LOCAL_VOICE:-0}" = "1" ] && [ "${CORTEX_INSTALL_EAGER_POCKET_TTS:-0}" = "1" ] && [ "$POCKET_SUPPORTED" = 1 ]; then
# ── Local Pocket TTS Jarvis runtime ───────────────────────
# App updates re-run this script through install.sh. Keep Pocket's PyTorch
# runtime in a dedicated Python 3.12 venv and verify the clone-capable model
# and reusable Jarvis state. Normal app startup stays offline. Failure is
# non-fatal: Whisper input and hosted TTS providers remain available.
step "Checking local Jarvis voice"
LEGACY_KOKORO_HELPER="scripts/tts_kokoro.py"
if [ -f "$LEGACY_KOKORO_HELPER" ]; then
  rm -f "$LEGACY_KOKORO_HELPER" \
    && ok "removed retired Kokoro helper" \
    || warn "could not remove retired Kokoro helper"
fi
VOICE_TTS_ROOT="${CORTEX_DATA_DIR:-$HOME/.cortex-ai-sessions-w3i}/voice-tts"
VOICE_TTS_VENV="$VOICE_TTS_ROOT/.venv"
VOICE_TTS_MANAGED_PY="$VOICE_TTS_VENV/bin/python3"
VOICE_TTS_EXISTING_PY="${CORTEX_VOICE_TTS_PYTHON:-$(read_config_value CORTEX_VOICE_TTS_PYTHON)}"
VOICE_TTS_PYTHON=""
POCKET_TTS_VERSION="2.1.0"
VOICE_TTS_BUNDLED_ASSET_DIR="${CORTEX_VOICE_TTS_BUNDLED_ASSET_DIR:-$(pwd)/scripts/voice-assets}"

pocket_python_compatible() {
  [ -n "$1" ] && [ -x "$1" ] \
    && "$1" -c 'import sys; sys.exit(0 if (3, 10) <= sys.version_info[:2] < (3, 13) else 1)' >/dev/null 2>&1
}

pocket_packages_ready() {
  pocket_python_compatible "$1" \
    && "$1" -c 'import importlib.metadata, importlib.util, sys; sys.exit(0 if importlib.util.find_spec("pocket_tts") and importlib.metadata.version("pocket-tts") == sys.argv[1] else 1)' \
      "$POCKET_TTS_VERSION" >/dev/null 2>&1
}

pocket_runtime_ready() {
  pocket_packages_ready "$1" \
    && { echo "  verifying the Pocket release model + Jarvis voice clone (offline)…" >&2; \
      env \
        CORTEX_VOICE_TTS_BUNDLED_ASSET_DIR="$VOICE_TTS_BUNDLED_ASSET_DIR" \
        "$1" scripts/tts_pocket.py --prepare --check; }
}

if [ -n "${SETUP_SKIP_INSTALL:-}" ] || [ -n "${CI:-}" ]; then
  if pocket_packages_ready "$VOICE_TTS_EXISTING_PY"; then
    VOICE_TTS_PYTHON="$VOICE_TTS_EXISTING_PY"
    ok "retained existing Pocket runtime (model/clone check skipped)"
  elif pocket_packages_ready "$VOICE_TTS_MANAGED_PY"; then
    VOICE_TTS_PYTHON="$VOICE_TTS_MANAGED_PY"
    ok "retained managed Pocket runtime (model/clone check skipped)"
  else
    warn "skipping Pocket provisioning during package-manager/CI setup"
  fi
elif pocket_runtime_ready "$VOICE_TTS_EXISTING_PY"; then
  VOICE_TTS_PYTHON="$VOICE_TTS_EXISTING_PY"
  ok "Pocket Jarvis runtime already available → $VOICE_TTS_EXISTING_PY"
elif pocket_runtime_ready "$VOICE_TTS_MANAGED_PY"; then
  VOICE_TTS_PYTHON="$VOICE_TTS_MANAGED_PY"
  ok "managed Pocket Jarvis runtime already provisioned"
else
  step "Installing local Jarvis voice"
  mkdir -p "$VOICE_TTS_ROOT"

  VOICE_TTS_BASE_PY=""
  for candidate in \
    "$VOICE_TTS_EXISTING_PY" \
    "$(command -v python3.12 || true)" \
    "$(command -v python3.11 || true)" \
    "$(command -v python3.10 || true)" \
    "/opt/homebrew/bin/python3.12" \
    "/usr/local/bin/python3.12" \
    "${PYTHON3:-}"; do
    [ "$candidate" = "$VOICE_TTS_MANAGED_PY" ] && continue
    if pocket_python_compatible "$candidate"; then
      VOICE_TTS_BASE_PY="$candidate"
      break
    fi
  done

  if [ -z "$VOICE_TTS_BASE_PY" ] && command -v brew >/dev/null 2>&1; then
    echo "  installing a compatible Python 3.12 via Homebrew…"
    if brew install python@3.12 </dev/null; then
      BREW_PYTHON_312="$(brew --prefix python@3.12 2>/dev/null)/bin/python3.12"
      pocket_python_compatible "$BREW_PYTHON_312" && VOICE_TTS_BASE_PY="$BREW_PYTHON_312"
    fi
  fi

  VOICE_UV="$(command -v uv || true)"
  if [ -z "$VOICE_TTS_BASE_PY" ] && [ -z "$VOICE_UV" ]; then
    echo "  installing uv to provision an isolated Python 3.12 runtime…"
    curl --proto '=https' --tlsv1.2 -LsSf https://astral.sh/uv/install.sh \
      | env UV_NO_MODIFY_PATH=1 sh \
      || warn "uv installation failed"
    for candidate in "$HOME/.local/bin/uv" "$HOME/.cargo/bin/uv"; do
      [ -x "$candidate" ] && { VOICE_UV="$candidate"; break; }
    done
  fi

  VENV_CREATED=""
  if [ -n "$VOICE_TTS_BASE_PY" ]; then
    echo "  creating managed Pocket TTS venv with ${VOICE_TTS_BASE_PY}…"
    "$VOICE_TTS_BASE_PY" -m venv --clear "$VOICE_TTS_VENV" \
      && VENV_CREATED=1 \
      || warn "could not create the Pocket TTS venv"
  elif [ -n "$VOICE_UV" ]; then
    echo "  downloading managed Python 3.12 for Pocket TTS…"
    "$VOICE_UV" python install 3.12 \
      && "$VOICE_UV" venv --clear --python 3.12 "$VOICE_TTS_VENV" \
      && VENV_CREATED=1 \
      || warn "could not provision the managed Python 3.12 runtime"
  else
    warn "no compatible Python 3.10–3.12 runtime is available for Pocket TTS"
  fi

  if [ -n "$VENV_CREATED" ] && [ -x "$VOICE_TTS_MANAGED_PY" ]; then
    echo "  installing pocket-tts $POCKET_TTS_VERSION (first install downloads PyTorch)…"
    if [ -n "$VOICE_UV" ]; then
      "$VOICE_UV" pip install --python "$VOICE_TTS_MANAGED_PY" --upgrade \
        "pocket-tts==$POCKET_TTS_VERSION" || warn "Pocket TTS package installation failed; continuing without local TTS"
    else
      "$VOICE_TTS_MANAGED_PY" -m pip install --upgrade pip \
        && "$VOICE_TTS_MANAGED_PY" -m pip install --upgrade \
          "pocket-tts==$POCKET_TTS_VERSION" || warn "Pocket TTS package installation failed; continuing without local TTS"
    fi
    if pocket_runtime_ready "$VOICE_TTS_MANAGED_PY"; then
      VOICE_TTS_PYTHON="$VOICE_TTS_MANAGED_PY"
      ok "Pocket Jarvis voice installed → $VOICE_TTS_MANAGED_PY"
    else
      warn "Pocket release model/Jarvis clone verification failed. Re-run the latest W3I update; Live voice will keep text replies meanwhile"
    fi
  fi
fi

fi # CORTEX_INSTALL_LOCAL_VOICE

# ── Computer-control PyAutoGUI backend (optional) ───────
# The computer-control MCP server (scripts/computer-mcp) can drive input/screen
# via Python PyAutoGUI as an alternative to its native nut.js backend. PyAutoGUI
# (and its heavy, macOS-specific deps) live in a dedicated venv next to the
# server, which server.mjs looks for at scripts/computer-mcp/.venv. Best-effort:
# the nut.js default works without this, so a failure here is non-fatal.
step "Computer-control PyAutoGUI backend — optional"
MCP_DIR="scripts/computer-mcp"
if [ ! -d "$MCP_DIR" ]; then
  ok "computer-mcp not present — skipping PyAutoGUI backend"
else
  VENV_PY="$MCP_DIR/.venv/bin/python3"
  # Prefer an explicit override, then the app's python3, then whatever python3 is
  # on PATH, to base the venv on.
  VENV_BASE="${PYAUTOGUI_PYTHON:-${PYTHON3:-$(command -v python3 || true)}}"
  if [ -x "$VENV_PY" ] && "$VENV_PY" -c "import importlib.util, PIL; assert importlib.util.find_spec('pyautogui')" >/dev/null 2>&1; then
    ok "PyAutoGUI venv already provisioned"
  elif [ -n "$VENV_BASE" ] && [ -x "$VENV_BASE" ]; then
    [ -x "$VENV_PY" ] || { echo "  creating venv ($VENV_BASE)…"; "$VENV_BASE" -m venv "$MCP_DIR/.venv" >/dev/null 2>&1 || true; }
    if [ -x "$VENV_PY" ]; then
      echo "  installing pyautogui + pillow…"
      "$VENV_PY" -m pip install --quiet --upgrade pip >/dev/null 2>&1 || true
      "$VENV_PY" -m pip install --quiet pyautogui pillow >/dev/null 2>&1 || true
      "$VENV_PY" -c "import importlib.util, PIL; assert importlib.util.find_spec('pyautogui')" >/dev/null 2>&1 \
        && ok "PyAutoGUI backend installed" \
        || warn "pyautogui install failed — nut.js backend still works. Run: $VENV_PY -m pip install pyautogui pillow"
    else
      warn "could not create venv — nut.js backend still works."
    fi
  else
    warn "python3 not found — PyAutoGUI backend unavailable (nut.js still works)."
  fi
fi

# ── App config (~/.cortex-ai-sessions-w3i.env) ─────────────
# Record where this project lives so the packaged app (in /Applications) can find
# start-bot.command and share settings.json/sessions.json with the bot. We run
# from the project dir, so detect it automatically — no manual editing.
#
# Also bake in the Cortex Reflex socket config: the subscriber connects here to
# receive session:resume events from the webhook. These are shared (not per-user)
# values; the subscriber must hold the secret to authenticate. Both are
# overridable via the environment for testing against a different server.
step "App config"
PROJECT_DIR="$(pwd)"
SOCKET_SERVER_URL="${SOCKET_SERVER_URL:-http://178.104.88.27:4000}"
SOCKET_SHARED_SECRET="${SOCKET_SHARED_SECRET:-p244SCooJYNXbJ0B/esYIQQYyoKy+1fRxagSrPrYWpc=}"

# Keep user-owned CLI paths and voice settings from a prior config write.
# These values are data consumed by Electron/Next, not shell code: never source
# this file. An explicit local voice repair replaces its Python selection;
# ordinary setup preserves it without installing or warming local speech.
PRESERVED_APP_SETTING_KEYS='PYTHON_BIN|CLAUDE_BIN|CODEX_BIN|AGY_BIN|GROK_BIN|GROK_HOME|KIMI_BIN|KIMI_SHARE_DIR|UV_BIN|CORTEX_OPENAI_API_KEY|OPENAI_API_KEY|CORTEX_ELEVENLABS_API_KEY|ELEVENLABS_API_KEY|CORTEX_VOICE_TTS_PROVIDER|CORTEX_VOICE_TTS_PYTHON|CORTEX_VOICE_TTS_DEVICE|CORTEX_VOICE_TTS_MODEL|CORTEX_VOICE_TTS_VOICE|CORTEX_ELEVENLABS_VOICE_ID|CORTEX_ELEVENLABS_MODEL|CORTEX_VOICE_TTS_LOCAL_VOICE|CORTEX_VOICE_TTS_POCKET_CACHE|CORTEX_VOICE_DUPLEX|CORTEX_VOICE_TTS_CAPABILITY_READY_WAIT_MS|CORTEX_VOICE_TTS_LOCAL_READY_GRACE_MS|CORTEX_VOICE_TTS_DAEMON_READY_TIMEOUT_MS|CORTEX_VOICE_TTS_LOCAL_RESPONSE_TIMEOUT_MS'
preserve_app_settings() {
  [ -f "$CONFIG" ] || return 0
  local line key value
  while IFS= read -r line || [ -n "$line" ]; do
    line="${line#"${line%%[![:space:]]*}"}"
    line="${line%"${line##*[![:space:]]}"}"
    if [[ "$line" =~ ^($PRESERVED_APP_SETTING_KEYS)[[:space:]]*=(.*)$ ]]; then
      key="${BASH_REMATCH[1]}"
      [ "$key" = "PYTHON_BIN" ] && [ -n "$PYTHON_OK" ] && continue
      [ "$key" = "CORTEX_VOICE_TTS_PYTHON" ] && [ -n "$VOICE_TTS_PYTHON" ] && continue
      value="${BASH_REMATCH[2]}"
      value="${value#"${value%%[![:space:]]*}"}"
      value="${value%"${value##*[![:space:]]}"}"
      [ -n "$value" ] && printf '%s=%s\n' "$key" "$value"
    fi
  done < "$CONFIG"
}

# Capture before the redirect in `write_config > "$CONFIG"` truncates the old
# file. Command substitution removes only trailing newlines, which printf adds
# back below.
PRESERVED_APP_SETTINGS="$(preserve_app_settings)"

# Emit the full config block. Used for both ~/.cortex-ai-sessions-w3i.env (read by the
# packaged app) and the project .env (read by `next dev` / running from source),
# so the two never drift.
write_config() {
  printf 'CORTEX_PROJECT_DIR="%s"\n' "$PROJECT_DIR"
  printf 'SOCKET_SERVER_URL="%s"\n' "$SOCKET_SERVER_URL"
  printf 'SOCKET_SHARED_SECRET="%s"\n' "$SOCKET_SHARED_SECRET"
  # Pin the exact interpreter we just verified has cryptography/tls-client/
  # curl_cffi/whisper, so the app (lib/paths.ts findPythonBin) uses it directly
  # instead of re-resolving python3 itself and possibly landing on a different,
  # package-less interpreter.
  [ -n "$PYTHON_OK" ] && printf 'PYTHON_BIN="%s"\n' "$PYTHON3"
  [ -n "$VOICE_TTS_PYTHON" ] && printf 'CORTEX_VOICE_TTS_PYTHON="%s"\n' "$VOICE_TTS_PYTHON"
  [ -n "$PRESERVED_APP_SETTINGS" ] && printf '%s\n' "$PRESERVED_APP_SETTINGS"
  return 0
}

# package.json sets SETUP_SKIP_INSTALL for postinstall, including local
# release builds without CI or Builder flags. Only explicit setup may
# bind the packaged app to a directory or replace the checkout's .env.
if [ -n "${SETUP_SKIP_INSTALL:-}" ] || [ -n "${CI:-}" ] || [ "${CORTEX_BUILDER_RELEASE:-}" = "1" ]; then
  ok "skipped config files during dependency installation or build"
else
  write_config > "$CONFIG" \
    && ok "wrote $CONFIG → $PROJECT_DIR" \
    || warn "could not write $CONFIG"
  write_config > .env 2>/dev/null \
    && ok "wrote .env" || true
fi

# ── Other prerequisites (report only) ───────────────────
step "Other prerequisites"
if [ -d "/Applications/Claude.app" ]; then
  ok "Claude Desktop installed"
else
  warn "Claude Desktop not found in /Applications — needed to read your claude.ai session."
fi
if command -v claude >/dev/null 2>&1; then
  ok "Claude CLI: $(command -v claude)"
else
  warn "Claude CLI not on PATH — setup does not mutate provider CLIs."
  warn "Run the Cortex installer or use About → CLI updates to install it."
fi
if command -v codex >/dev/null 2>&1; then
  ok "Codex CLI: $(command -v codex)"
else
  warn "Codex CLI not on PATH — setup does not mutate provider CLIs."
  warn "Run the Cortex installer or use About → CLI updates to install it."
fi

echo
if [ -z "$PYTHON_OK" ]; then
  echo "──────────────────────────────────────────────────────────"
  warn "claude.ai cookie/session loading will NOT work until this is fixed:"
  warn "  ${PYTHON3:-python3} is missing cryptography/tls-client/curl_cffi."
  warn "  Fix it, then re-run this script (or ./install.sh) to pick it up."
  echo "──────────────────────────────────────────────────────────"
fi
echo "Setup complete. Open the app, then run start-bot.command for WhatsApp auto-reply."
