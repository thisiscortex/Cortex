#!/bin/bash
#
# Runtime preflight for the macOS DMG installer. It runs before install.sh
# downloads anything.
#
# install.sh trusts any `bun`/`node` its login-shell PATH resolves. A copy that
# exists but cannot run lets the install download everything and then fail in
# setup:
#   - built for the other CPU;
#   - an AVX2 Bun on an older Intel Mac;
#   - truncated;
#   - a Bun too old for the support bundle's text bun.lock.
# This script resolves the same login-shell PATH and runs each runtime:
#   - working: keep it;
#   - missing: install a verified copy where that PATH will see it;
#   - broken but Cortex-managed (~/.bun/bin, ~/.local/bin): replace it;
#   - broken and user-managed (Homebrew, nvm, …): never touch it; report it
#     and exit 10 so the installer can ask the user.
#
# Exit codes: 0 ready, 10 a user-managed runtime is broken, 1 failure.
set -uo pipefail

ok()   { printf '  \033[32m✓\033[0m %s\n' "$1"; }
warn() { printf '  \033[33m!\033[0m %s\n' "$1"; }
block() { printf 'BLOCKED: %s\n' "$1"; BLOCKED=1; }
BLOCKED=0

BUN_MIN_MAJOR=1
BUN_MIN_MINOR=2
NODE_MIN_MAJOR=20
# Bun pinned to the release toolchain. The SHA-256 values are fixed here, not
# fetched beside the archive. x64 uses the baseline build because the default
# build needs AVX2, which older Intel Macs lack.
BUN_PINNED_TAG="bun-v1.3.14"
BUN_DARWIN_ARM64_SHA256="d8b96221828ad6f97ac7ac0ab7e95872341af763001e8803e8267652c2652620"
BUN_DARWIN_X64_BASELINE_SHA256="3e35ad6f53971a9834bf9e6786e2adf72b5f1921cc9a9c5fde073d2972944076"
RC_MARKER="# Added by the Cortex installer"

if [ -n "${CORTEX_PREFLIGHT_ARCH:-}" ]; then
  ARCH="$CORTEX_PREFLIGHT_ARCH"
elif [ "$(sysctl -n hw.optional.arm64 2>/dev/null)" = "1" ]; then
  ARCH=arm64
else
  ARCH=x64
fi

# The same login-shell PATH install.sh uses, wrapped in a sentinel so rc-file
# banners cannot pollute it.
login_path() {
  local raw
  if raw="$(${SHELL:-/bin/zsh} -ilc 'printf "<<CSPATH:%s:CSPATH>>" "$PATH"' 2>/dev/null </dev/null)" \
     && case "$raw" in *"<<CSPATH:"*":CSPATH>>"*) true ;; *) false ;; esac; then
    raw="${raw#*<<CSPATH:}"; printf '%s\n' "${raw%:CSPATH>>*}"
  else
    printf '%s\n' "$HOME/.bun/bin:$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
  fi
}
# Resolve once: every -ilc spawn sources the user's rc files.
LOGIN_PATH="$(login_path)"
resolve() { PATH="$LOGIN_PATH" command -v "$1" 2>/dev/null || true; }

bun_works() {
  [ -n "$1" ] && [ -x "$1" ] || return 1
  "$1" -e "const [a,b]=Bun.version.split('.').map(Number);process.exit(a>$BUN_MIN_MAJOR||(a===$BUN_MIN_MAJOR&&b>=$BUN_MIN_MINOR)?0:1)" >/dev/null 2>&1
}

# Node >= 20 that runs JavaScript, with a working npm beside it. npm is a
# `#!/usr/bin/env node` script, so probe it with this node first on PATH.
node_works() {
  [ -n "$1" ] && [ -x "$1" ] || return 1
  "$1" -e "process.exit(Number(process.versions.node.split('.')[0])>=$NODE_MIN_MAJOR?0:1)" >/dev/null 2>&1 || return 1
  [ -x "$(dirname "$1")/npm" ] && PATH="$(dirname "$1"):$PATH" "$(dirname "$1")/npm" --version >/dev/null 2>&1
}

same_dir() { [ "$(cd "$(dirname "$1")" 2>/dev/null && pwd -P)" = "$(cd "$2" 2>/dev/null && pwd -P)" ]; }

# Make $1 visible to the login shell, as Bun's own installer does. The marker
# keeps it idempotent; fish and unknown shells are left alone.
ensure_on_login_path() {
  local dir="$1" rc
  case ":$LOGIN_PATH:" in *":$dir:"*) return 0 ;; esac
  case "$(basename "${SHELL:-/bin/zsh}")" in
    zsh)  rc="$HOME/.zshrc" ;;
    bash) rc="$HOME/.bash_profile" ;;
    *) warn "add $dir to your PATH (unsupported shell ${SHELL:-})"; return 0 ;;
  esac
  grep -qsF "$RC_MARKER: $dir" "$rc" && return 0
  printf '\n%s: %s\nexport PATH="%s:$PATH"\n' "$RC_MARKER" "$dir" "$dir" >> "$rc" \
    && ok "added $dir to PATH in $rc"
}

fetch() { curl -fsSL --connect-timeout 15 --retry 2 --speed-limit 1024 --speed-time 30 "$@"; }

install_verified_bun() {
  local asset sum tmp
  case "$ARCH" in
    arm64) asset="bun-darwin-aarch64.zip"; sum="$BUN_DARWIN_ARM64_SHA256" ;;
    *)     asset="bun-darwin-x64-baseline.zip"; sum="$BUN_DARWIN_X64_BASELINE_SHA256" ;;
  esac
  tmp="$(mktemp -d)" || return 1
  if ! fetch "https://github.com/oven-sh/bun/releases/download/${BUN_PINNED_TAG}/${asset}" -o "$tmp/$asset"; then
    warn "could not download Bun"; rm -rf "$tmp"; return 1
  fi
  if [ "$(shasum -a 256 "$tmp/$asset" | awk '{print $1}')" != "$sum" ]; then
    warn "Bun download failed SHA-256 verification"; rm -rf "$tmp"; return 1
  fi
  if ditto -x -k "$tmp/$asset" "$tmp/x" && bun_works "$tmp/x/${asset%.zip}/bun" \
     && mkdir -p "$HOME/.bun/bin" \
     && install -m 755 "$tmp/x/${asset%.zip}/bun" "$HOME/.bun/bin/bun.cortex-new" \
     && mv -f "$HOME/.bun/bin/bun.cortex-new" "$HOME/.bun/bin/bun"; then
    ln -sf bun "$HOME/.bun/bin/bunx" 2>/dev/null || true
    rm -rf "$tmp"; return 0
  fi
  warn "the downloaded Bun does not run on this Mac"; rm -rf "$tmp"; return 1
}

# Official Node LTS build, verified against nodejs.org's SHASUMS256.txt and
# merged into ~/.local (the location install.sh's own fallback uses).
install_verified_node() {
  local tmp ver archive expected actual src
  tmp="$(mktemp -d)" || return 1
  ver="$(fetch --max-time 30 https://nodejs.org/dist/index.json 2>/dev/null \
    | tr '{' '\n' | grep '"lts":"' | head -1 | grep -oE '"version":"v[0-9.]+"' | grep -oE 'v[0-9.]+' | head -1 || true)"
  [ -n "$ver" ] || { warn "could not resolve the current Node LTS"; rm -rf "$tmp"; return 1; }
  archive="node-${ver}-darwin-${ARCH}.tar.gz"
  fetch "https://nodejs.org/dist/${ver}/${archive}" -o "$tmp/node.tar.gz" \
    || { warn "could not download Node ${ver}"; rm -rf "$tmp"; return 1; }
  expected="$(fetch --max-time 30 "https://nodejs.org/dist/${ver}/SHASUMS256.txt" 2>/dev/null \
    | awk -v f="$archive" '$2 == f { print $1; exit }' || true)"
  actual="$(shasum -a 256 "$tmp/node.tar.gz" | awk '{print $1}')"
  if [ -z "$expected" ] || [ "$expected" != "$actual" ]; then
    warn "Node download failed SHA-256 verification"; rm -rf "$tmp"; return 1
  fi
  tar -xzf "$tmp/node.tar.gz" -C "$tmp" || { warn "could not extract Node"; rm -rf "$tmp"; return 1; }
  src="$tmp/node-${ver}-darwin-${ARCH}"
  node_works "$src/bin/node" || { warn "the downloaded Node does not run on this Mac"; rm -rf "$tmp"; return 1; }
  mkdir -p "$HOME/.local/bin" "$HOME/.local/lib" "$HOME/.local/include" "$HOME/.local/share"
  cp -R "$src/bin/." "$HOME/.local/bin/" && cp -R "$src/lib/." "$HOME/.local/lib/" \
    && cp -R "$src/include/." "$HOME/.local/include/" && cp -R "$src/share/." "$HOME/.local/share/"
  rm -rf "$tmp"
  node_works "$HOME/.local/bin/node"
}

printf '\n\033[1m▶ Checking Node.js and Bun\033[0m\n'

# ── Bun ─────────────────────────────────────────────────
BUN="$(resolve bun)"
if bun_works "$BUN"; then
  ok "bun $("$BUN" --version): $BUN"
elif [ -z "$BUN" ] || same_dir "$BUN" "$HOME/.bun/bin"; then
  if [ -z "$BUN" ]; then warn "bun not found — installing a verified Bun…"
  else warn "bun at $BUN does not run or is older than ${BUN_MIN_MAJOR}.${BUN_MIN_MINOR} — replacing it with a verified Bun…"; fi
  if install_verified_bun; then
    ensure_on_login_path "$HOME/.bun/bin"
    ok "bun $("$HOME/.bun/bin/bun" --version): $HOME/.bun/bin/bun"
  else
    printf 'FAILED: could not install a working Bun — check your network and try again\n'; exit 1
  fi
else
  block "Bun at $BUN does not run or is older than ${BUN_MIN_MAJOR}.${BUN_MIN_MINOR}. It was not installed by Cortex, so the installer leaves it alone. Reinstall or remove it (for Homebrew: brew reinstall bun), then run the installer again."
fi

# ── Node.js + npm ───────────────────────────────────────
NODE="$(resolve node)"
if node_works "$NODE"; then
  ok "node $("$NODE" --version): $NODE"
elif [ -z "$NODE" ] || same_dir "$NODE" "$HOME/.local/bin"; then
  if [ -z "$NODE" ]; then warn "node not found — installing a verified Node LTS…"
  else warn "node at $NODE does not run, lacks npm, or is older than v${NODE_MIN_MAJOR} — replacing it with a verified Node LTS…"; fi
  if install_verified_node; then
    ensure_on_login_path "$HOME/.local/bin"
    ok "node $("$HOME/.local/bin/node" --version): $HOME/.local/bin/node"
  else
    printf 'FAILED: could not install a working Node.js — check your network and try again\n'; exit 1
  fi
else
  block "Node.js at $NODE does not run, has no working npm, or is older than v${NODE_MIN_MAJOR}. It was not installed by Cortex, so the installer leaves it alone. Reinstall or update it (for Homebrew: brew reinstall node; for nvm: nvm install --lts), then run the installer again."
fi

[ "$BLOCKED" = 0 ] || exit 10
exit 0
