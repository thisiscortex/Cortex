#!/bin/bash
# Cortex — uninstaller (macOS). Counterpart of install.sh.
#
#   bash ~/.cortex-ai-sessions/uninstall.sh            # copy installed with the support bundle
#   bash uninstall.sh                                  # from a source checkout
#
# Removes only what a Cortex install owns, using <data dir>/install-footprint.tsv
# (written by install.sh) as the ownership record:
#   • the app bundle, its data dir and <data dir>.env, and its Electron userData
#   • Cortex's Claude Desktop permission hook in ~/.claude/settings.json
#   • skills Cortex copied into Codex/Claude (Obsidian, MCP Creator; marker-owned folders only)
#   • ~/.local/bin links the installer created, if they still point where it left them
#   • Docker Compose stacks whose compose file lives inside the data dir
#   • processes whose executable lives inside the app bundle or the data dir
# It never touches provider CLIs, their sign-ins or transcripts (~/.claude,
# ~/.codex, ~/.gemini, …), Homebrew packages, Node, or Chrome. Bun is removed
# only with --remove-runtimes and only when the installer downloaded it.
#
# Options:
#   --keep-data        keep the data dir, .env and userData (sessions, settings,
#                      App Store apps, models); remove the app and integrations
#   --remove-runtimes  also remove the Bun the installer downloaded
#   --product NAME     product to remove (default: Cortex; e.g. W3I)
#   --dry-run          print what would happen and change nothing
#   --yes              do not ask for confirmation
# Env: CORTEX_DATA_DIR pins the data dir (same as install.sh).
#      CORTEX_UNINSTALL_APPS_DIR adds an allowed app parent dir (tests only).

set -euo pipefail

KEEP_DATA=""
REMOVE_RUNTIMES=""
DRY_RUN=""
ASSUME_YES=""
PRODUCT="Cortex"
while [ $# -gt 0 ]; do
  case "$1" in
    --keep-data) KEEP_DATA=1 ;;
    --remove-runtimes) REMOVE_RUNTIMES=1 ;;
    --dry-run) DRY_RUN=1 ;;
    --yes|-y) ASSUME_YES=1 ;;
    --product) shift; PRODUCT="${1:-}" ;;
    --product=*) PRODUCT="${1#--product=}" ;;
    -h|--help) sed -n '2,27p' "$0" 2>/dev/null | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) printf 'Unknown option: %s (see --help)\n' "$1" >&2; exit 2 ;;
  esac
  shift
done

ok()   { printf '  \033[32m✓\033[0m %s\n' "$1"; }
warn() { printf '  \033[33m!\033[0m %s\n' "$1"; }
step() { printf '\n\033[1m▶ %s\033[0m\n' "$1"; }
# done_ok — report a completed change; silent under --dry-run, where run() already printed it.
done_ok() { [ -n "$DRY_RUN" ] || ok "$1"; }
die()  { printf '\033[31m✗ %s\033[0m\n' "$1" >&2; exit 1; }

[ "$(uname -s)" = "Darwin" ] || die "This uninstaller is macOS-only (found $(uname -s)). On Windows use Settings → Apps."
[ -n "${HOME:-}" ] && [ "$HOME" != "/" ] && [ -d "$HOME" ] || die "HOME is not a usable directory."
printf '%s' "$PRODUCT" | grep -Eq '^[A-Za-z0-9][A-Za-z0-9 ]{0,63}$' || die "Invalid --product name."

# Same derivation as install.sh app_data_dir: Cortex → ~/.cortex-ai-sessions,
# any other product → ~/.cortex-ai-sessions-<slug>.
product_data_dir() {
  local suffix
  suffix="$(printf '%s' "$1" | sed 's/^Cortex//' | tr '[:upper:]' '[:lower:]' \
    | sed 's/[^a-z0-9]\{1,\}/-/g; s/^-//; s/-$//')"
  if [ -n "$suffix" ]; then printf '%s' "$HOME/.cortex-ai-sessions-$suffix"
  else printf '%s' "$HOME/.cortex-ai-sessions"; fi
}

# run <command…> — execute, or only print under --dry-run.
run() {
  if [ -n "$DRY_RUN" ]; then printf '    would run: %s\n' "$*"; return 0; fi
  "$@"
}

# ── Resolve what belongs to this install ────────────────
DATA_DIR="${CORTEX_DATA_DIR:-$(product_data_dir "$PRODUCT")}"
case "$DATA_DIR" in /*) ;; *) die "CORTEX_DATA_DIR must be an absolute path." ;; esac
DATA_DIR="${DATA_DIR%/}"
[ "$DATA_DIR" != "$HOME" ] && [ -n "$DATA_DIR" ] || die "Refusing to treat $HOME as the data dir."
FOOTPRINT="$DATA_DIR/install-footprint.tsv"

APP_PATH="/Applications/${PRODUCT}.app"
# install.sh puts the official W3I bundle at Web3Intelligence.app; older
# installs are still W3I.app.
[ "$PRODUCT" = "W3I" ] && [ -d "/Applications/Web3Intelligence.app" ] && APP_PATH="/Applications/Web3Intelligence.app"
CONFIG="$DATA_DIR.env"
USERDATA="$HOME/Library/Application Support/$PRODUCT"
INSTALLED_APP_LAUNCHERS="$HOME/Applications/${PRODUCT} Apps"
[ "$PRODUCT" = "W3I" ] && INSTALLED_APP_LAUNCHERS="$HOME/Applications/Web3Intelligence Apps"
BUNDLE_ID=""
LINKS=()
RUNTIMES=()
PACKAGES=()
HAS_FOOTPRINT=""
if [ -f "$FOOTPRINT" ] && [ ! -L "$FOOTPRINT" ]; then
  HAS_FOOTPRINT=1
  while IFS=$'\t' read -r kind a b || [ -n "$kind" ]; do
    case "$kind" in
      ''|'#'*) ;;
      product) PRODUCT="$a" ;;
      app) APP_PATH="$a" ;;
      config) CONFIG="$a" ;;
      userdata) USERDATA="$a" ;;
      bundleid) BUNDLE_ID="$a" ;;
      link) LINKS+=("$a"$'\t'"$b") ;;
      runtime) RUNTIMES+=("$a"$'\t'"$b") ;;
      brew|brew-cask) PACKAGES+=("$kind $a") ;;
      *) ;;
    esac
  done < "$FOOTPRINT"
fi
INSTALLED_APP_LAUNCHERS="$HOME/Applications/${PRODUCT} Apps"
[ "$PRODUCT" = "W3I" ] && INSTALLED_APP_LAUNCHERS="$HOME/Applications/Web3Intelligence Apps"
# Without a footprint the app path is only a default guess. Guess only for the
# product's own default data dir: a pinned dir that belongs to another build
# (a development instance, say) must never resolve to /Applications/<product>.app.
if [ -z "$HAS_FOOTPRINT" ] && [ "$DATA_DIR" != "$(product_data_dir "$PRODUCT")" ]; then
  die "No install footprint in $DATA_DIR and it is not ${PRODUCT}'s default data dir — refusing to guess which app to remove."
fi
# /Applications is shared by every HOME. Without a footprint, an empty or
# missing data dir (a scratch HOME, a stray mkdir) proves nothing about the
# installed app, so it must never lead to quitting or deleting it.
if [ -z "$HAS_FOOTPRINT" ] && [ ! -f "$DATA_DIR/settings.json" ]; then
  die "No install footprint and no settings.json in $DATA_DIR — refusing to guess that ${PRODUCT}.app belongs to it."
fi

# The footprint is a file in the user's home: validate every path against the
# shape install.sh writes before anything is deleted.
app_path_allowed() {
  local parent base
  parent="$(dirname "$1")"; base="$(basename "$1")"
  [ "$base" = "${PRODUCT}.app" ] \
    || { [ "$PRODUCT" = "W3I" ] && [ "$base" = "Web3Intelligence.app" ]; } || return 1
  [ "$parent" = "/Applications" ] || [ "$parent" = "$HOME/Applications" ] \
    || { [ -n "${CORTEX_UNINSTALL_APPS_DIR:-}" ] && [ "$parent" = "${CORTEX_UNINSTALL_APPS_DIR%/}" ]; }
}
app_path_allowed "$APP_PATH" || die "Footprint names an unexpected app path: $APP_PATH"
[ "$CONFIG" = "$DATA_DIR.env" ] || die "Footprint names an unexpected config file: $CONFIG"
case "$USERDATA" in
  "$HOME/Library/Application Support/"*)
    printf '%s' "$(basename "$USERDATA")" | grep -Eq '^[A-Za-z0-9][A-Za-z0-9 ]*$' \
      && [ "$(dirname "$USERDATA")" = "$HOME/Library/Application Support" ] \
      || die "Footprint names an unexpected userData dir: $USERDATA" ;;
  *) die "Footprint names an unexpected userData dir: $USERDATA" ;;
esac
if [ -z "${CORTEX_DATA_DIR:-}" ]; then
  case "$(basename "$DATA_DIR")" in
    .cortex-ai-sessions|.cortex-ai-sessions-*) ;;
    *) die "Unexpected data dir name: $DATA_DIR" ;;
  esac
fi

APP_EXE="$APP_PATH/Contents/MacOS/$PRODUCT"
APP_PRESENT=""; [ -d "$APP_PATH" ] && APP_PRESENT=1
# The bundle's own Info.plist wins over the footprint while the app exists.
if [ -n "$APP_PRESENT" ]; then
  BUNDLE_ID="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$APP_PATH/Contents/Info.plist" 2>/dev/null || printf '%s' "$BUNDLE_ID")"
fi
printf '%s' "$BUNDLE_ID" | grep -Eq '^[A-Za-z0-9][A-Za-z0-9.-]{0,127}$' || BUNDLE_ID=""
# macOS keeps these per bundle ID outside userData (preferences, caches, window
# state, network storage). They go with the data, never with --keep-data.
BUNDLE_ITEMS=()
if [ -n "$BUNDLE_ID" ]; then
  BUNDLE_ITEMS=(
    "$HOME/Library/Preferences/$BUNDLE_ID.plist"
    "$HOME/Library/Caches/$BUNDLE_ID"
    "$HOME/Library/Saved Application State/$BUNDLE_ID.savedState"
    "$HOME/Library/HTTPStorages/$BUNDLE_ID"
    "$HOME/Library/HTTPStorages/$BUNDLE_ID.binarycookies"
    "$HOME/Library/WebKit/$BUNDLE_ID"
  )
fi
DATA_PRESENT=""; [ -d "$DATA_DIR" ] && DATA_PRESENT=1
[ -n "$APP_PRESENT$DATA_PRESENT" ] || [ -e "$CONFIG" ] || [ -d "$USERDATA" ] \
  || die "Nothing to uninstall: neither $APP_PATH nor $DATA_DIR exists."

# Skill folders Cortex copies into provider skill roots carry an ownership
# marker (scripts/obsidian-skills/install.mjs, lib/mcp-creator-skill.ts); a
# folder without one belongs to the user.
skill_is_cortex_owned() {
  [ -f "$1/.cortex-obsidian-skills" ] || [ -f "$1/.cortex-mcp-creator" ]
}

# Another Cortex-family product still installed shares the Codex skill copies
# (and, for variants, models under ~/.cortex-ai-sessions): keep shared items.
OTHER_PRODUCTS=()
for candidate in "$HOME/.cortex-ai-sessions" "$HOME"/.cortex-ai-sessions-*; do
  [ -d "$candidate" ] && [ "$candidate" != "$DATA_DIR" ] && OTHER_PRODUCTS+=("$candidate")
done

size_of() { du -sh "$1" 2>/dev/null | awk '{print $1}'; }

# ── Plan ────────────────────────────────────────────────
echo "${PRODUCT} — uninstaller${DRY_RUN:+ (dry run)}"
step "Plan"
[ -n "$HAS_FOOTPRINT" ] && ok "ownership record: $FOOTPRINT" \
  || warn "no install footprint (installed before footprints existed) — removing only the default locations"
[ -n "$APP_PRESENT" ] && echo "  remove app:        $APP_PATH ($(size_of "$APP_PATH"))"
if [ -n "$KEEP_DATA" ]; then
  echo "  keep data:         $DATA_DIR, $CONFIG, $USERDATA"
else
  [ -n "$DATA_PRESENT" ] && echo "  remove data:       $DATA_DIR ($(size_of "$DATA_DIR")) — sessions index, settings, App Store apps, models"
  [ -e "$CONFIG" ] && echo "  remove config:     $CONFIG"
  [ -d "$USERDATA" ] && echo "  remove userData:   $USERDATA ($(size_of "$USERDATA"))"
  for item in ${BUNDLE_ITEMS[@]+"${BUNDLE_ITEMS[@]}"}; do
    [ -e "$item" ] && echo "  remove:            $item"
  done
fi
[ -d "$INSTALLED_APP_LAUNCHERS" ] && echo "  remove app launchers: $INSTALLED_APP_LAUNCHERS"
echo "  remove hook:       ${PRODUCT}'s Claude Desktop permission hook in ~/.claude/settings.json"
if [ ${#OTHER_PRODUCTS[@]} -eq 0 ]; then
  echo "  remove skills:     Cortex-owned skills (Obsidian, MCP Creator) in ${CODEX_HOME:-$HOME/.codex}/skills and ~/.claude/skills"
else
  echo "  keep skills:       Cortex-owned skills (still used by ${OTHER_PRODUCTS[*]})"
fi
for record in ${LINKS[@]+"${LINKS[@]}"}; do echo "  remove link:       ${record%%$'\t'*} → ${record#*$'\t'}"; done
echo "  kept:              provider CLIs, their sign-ins and transcripts (~/.claude, ~/.codex, ~/.gemini, …)"

if [ -z "$DRY_RUN" ] && [ -z "$ASSUME_YES" ]; then
  echo
  if [ -r /dev/tty ] && { : < /dev/tty; } 2>/dev/null; then
    printf 'Proceed with the uninstall? [y/N] '
    read -r answer < /dev/tty || answer=""
  else
    die "No terminal to confirm on — re-run with --yes to uninstall non-interactively."
  fi
  case "$answer" in y|Y|yes|YES) ;; *) echo "Cancelled. Nothing was changed."; exit 0 ;; esac
fi

# ── Stop the app and its own processes ──────────────────
# Match by executable path (ps comm), never by arguments: provider CLIs started
# by Cortex carry its paths in their argv, and killing one mid-refresh loses its
# rotated sign-in token.
owned_pids() {
  ps -axo pid=,comm= 2>/dev/null | awk -v app="$APP_PATH/" -v data="$DATA_DIR/" -v self="$$" '{
    pid = $1
    sub(/^[[:space:]]*[0-9]+[[:space:]]+/, "")
    if (pid != self && (index($0, app) == 1 || index($0, data) == 1)) print pid
  }'
}

step "Stopping ${PRODUCT}"
if [ -n "$APP_PRESENT" ] && [ -n "$(owned_pids)" ]; then
  if [ -n "$BUNDLE_ID" ]; then
    run osascript -e "tell application id \"$BUNDLE_ID\" to quit" >/dev/null 2>&1 || true
  fi
  if [ -z "$DRY_RUN" ]; then
    for _ in $(seq 1 30); do
      ps -axo comm= 2>/dev/null | grep -qxF "$APP_EXE" || break
      sleep 0.5
    done
    ps -axo comm= 2>/dev/null | grep -qxF "$APP_EXE" || ok "quit ${PRODUCT}"
  fi
fi
pids="$(owned_pids)"
if [ -n "$pids" ]; then
  # shellcheck disable=SC2086
  run kill -TERM $pids 2>/dev/null || true
  [ -n "$DRY_RUN" ] || sleep 2
  pids="$(owned_pids)"
  # shellcheck disable=SC2086
  [ -z "$pids" ] || run kill -KILL $pids 2>/dev/null || true
fi
remaining="$(owned_pids | tr '\n' ' ')"
if [ -n "$DRY_RUN" ]; then
  [ -z "$remaining" ] || printf '    running now: %s\n' "$remaining"
elif [ -z "$remaining" ]; then
  ok "no ${PRODUCT} processes running"
else
  warn "some ${PRODUCT} processes are still running: $remaining"
fi

# App Store Docker stacks: only projects whose compose file is inside the data dir.
if command -v docker >/dev/null 2>&1 && [ -n "$DATA_PRESENT" ]; then
  projects="$(docker compose ls --all --format json 2>/dev/null \
    | tr '{' '\n' | awk -v data="$DATA_DIR/" '
        /"Name"/ && /"ConfigFiles"/ {
          name = $0; sub(/.*"Name":"/, "", name); sub(/".*/, "", name)
          files = $0; sub(/.*"ConfigFiles":"/, "", files); sub(/".*/, "", files)
          if (index(files, data) == 1) print name
        }' || true)"
  for project in $projects; do
    printf '%s' "$project" | grep -Eq '^[a-z0-9][a-z0-9_-]*$' || continue
    if [ -n "$KEEP_DATA" ]; then
      run docker compose -p "$project" down >/dev/null 2>&1 && done_ok "stopped Docker stack $project" \
        || warn "could not stop Docker stack $project"
    else
      run docker compose -p "$project" down --volumes >/dev/null 2>&1 && done_ok "removed Docker stack $project" \
        || warn "could not remove Docker stack $project"
    fi
  done
fi

# ── Integrations outside the data dir ───────────────────
step "Removing integrations"
# Reuse the app's own uninstallHook (removes only Cortex's entries and script)
# through Electron's Node mode, so this script never rewrites the settings JSON
# with a second implementation.
HOOK_MODULE="$APP_PATH/Contents/Resources/app.asar/electron/claude-desktop-hook-installer.js"
HOOK_DISABLED="$DATA_DIR/claude-desktop-hook.disabled"
HOOK_SCRIPT="$DATA_DIR/hooks/claude-desktop-permission-hook.sh"
hook_was_disabled=""; [ -e "$HOOK_DISABLED" ] && hook_was_disabled=1
if ! grep -qF "$HOOK_SCRIPT" "$HOME/.claude/settings.json" 2>/dev/null; then
  ok "no Claude Desktop hook registered"
elif [ -x "$APP_EXE" ]; then
  if [ -n "$DRY_RUN" ]; then
    printf '    would run: uninstallHook() from %s\n' "$HOOK_MODULE"
  elif ELECTRON_RUN_AS_NODE=1 CORTEX_DATA_DIR="$DATA_DIR" "$APP_EXE" -e \
      "const r=require(process.argv[1]).uninstallHook();process.stdout.write(r.changed?'removed':'absent')" \
      "$HOOK_MODULE" 2>/dev/null | grep -Eq '^(removed|absent)$'; then
    ok "Claude Desktop hook removed"
    # Keep-data reinstall should behave like a fresh install unless the user
    # had turned the hook off themselves.
    [ -n "$KEEP_DATA" ] && [ -z "$hook_was_disabled" ] && rm -f "$HOOK_DISABLED"
  else
    warn "could not remove the Claude Desktop hook — delete entries running $HOOK_SCRIPT from ~/.claude/settings.json"
  fi
else
  warn "app bundle missing — if ~/.claude/settings.json still runs $HOOK_SCRIPT, delete those hook entries"
fi

if [ ${#OTHER_PRODUCTS[@]} -eq 0 ]; then
  removed_skills=0
  for skills_root in "${CODEX_HOME:-$HOME/.codex}/skills" "$HOME/.claude/skills"; do
    [ -d "$skills_root" ] || continue
    for skill in "$skills_root"/*/; do
      skill="${skill%/}"
      [ -d "$skill" ] && [ ! -L "$skill" ] || continue
      skill_is_cortex_owned "$skill" || continue
      run rm -rf "$skill" && removed_skills=$((removed_skills + 1))
    done
  done
  done_ok "removed $removed_skills Cortex-owned skill folder(s)"
fi

for record in ${LINKS[@]+"${LINKS[@]}"}; do
  link="${record%%$'\t'*}"; target="${record#*$'\t'}"
  case "$link" in "$HOME/.local/bin/"*) ;; *) warn "skipping unexpected link record: $link"; continue ;; esac
  [ "$(dirname "$link")" = "$HOME/.local/bin" ] || { warn "skipping unexpected link record: $link"; continue; }
  if [ -L "$link" ] && [ "$(readlink "$link")" = "$target" ]; then
    run rm -f "$link" && done_ok "removed link $link"
  fi
done

# ── App and data ────────────────────────────────────────
step "Removing ${PRODUCT}"
[ -d "$INSTALLED_APP_LAUNCHERS" ] && [ ! -L "$INSTALLED_APP_LAUNCHERS" ] && {
  run rm -rf "$INSTALLED_APP_LAUNCHERS"
  done_ok "removed $INSTALLED_APP_LAUNCHERS"
}
if [ -n "$APP_PRESENT" ]; then
  lsregister="/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister"
  # Unregister the nested Electron helper bundles too; `-u` on the app alone
  # leaves their LaunchServices records behind.
  if [ -x "$lsregister" ]; then
    for bundle in "$APP_PATH" "$APP_PATH"/Contents/Frameworks/*.app; do
      [ -d "$bundle" ] && { run "$lsregister" -u "$bundle" >/dev/null 2>&1 || true; }
    done
  fi
  run rm -rf "$APP_PATH" || die "could not remove $APP_PATH — quit ${PRODUCT} and check permissions"
  done_ok "removed $APP_PATH"
fi
if [ -n "$KEEP_DATA" ]; then
  [ -f "$FOOTPRINT" ] && run rm -f "$FOOTPRINT"
  ok "kept $DATA_DIR, $CONFIG and $USERDATA"
else
  [ -d "$USERDATA" ] && { run rm -rf "$USERDATA"; done_ok "removed $USERDATA"; }
  [ -e "$CONFIG" ] && { run rm -f "$CONFIG"; done_ok "removed $CONFIG"; }
  if [ -n "$BUNDLE_ID" ] && [ -e "$HOME/Library/Preferences/$BUNDLE_ID.plist" ]; then
    # Through cfprefsd first, or its cache writes the deleted plist back.
    run defaults delete "$HOME/Library/Preferences/$BUNDLE_ID" >/dev/null 2>&1 || true
  fi
  for item in ${BUNDLE_ITEMS[@]+"${BUNDLE_ITEMS[@]}"}; do
    [ -e "$item" ] && [ ! -L "$item" ] || continue
    run rm -rf "$item" && done_ok "removed $item"
  done
  # Last: this script itself may live in the data dir; bash already holds it open.
  [ -d "$DATA_DIR" ] && { run rm -rf "$DATA_DIR"; done_ok "removed $DATA_DIR"; }
fi

# ── Runtimes ────────────────────────────────────────────
if [ -n "$REMOVE_RUNTIMES" ]; then
  step "Removing downloaded runtimes"
  for record in ${RUNTIMES[@]+"${RUNTIMES[@]}"}; do
    name="${record%%$'\t'*}"; path="${record#*$'\t'}"
    if [ "$name" = bun ] && [ "$path" = "$HOME/.bun/bin/bun" ] && [ -f "$path" ]; then
      run rm -f "$path" && done_ok "removed $path"
      [ -L "$HOME/.bun/bin/bunx" ] && [ "$(readlink "$HOME/.bun/bin/bunx")" = bun ] && run rm -f "$HOME/.bun/bin/bunx"
    fi
  done
fi

# ── Summary ─────────────────────────────────────────────
step "Done"
ok "${PRODUCT} uninstalled${DRY_RUN:+ (dry run — nothing was changed)}"
echo "  Left in place (shared with other tools):"
echo "    • provider CLIs (claude, codex, agy, grok) and their data in ~/.claude, ~/.codex, ~/.gemini, ~/.grok"
for record in ${RUNTIMES[@]+"${RUNTIMES[@]}"}; do
  name="${record%%$'\t'*}"; path="${record#*$'\t'}"
  [ "$name" = bun ] && [ -n "$REMOVE_RUNTIMES" ] && continue
  echo "    • $name at $path (downloaded by the installer)"
done
for package in ${PACKAGES[@]+"${PACKAGES[@]}"}; do
  kind="${package%% *}"; formula="${package#* }"
  if [ "$kind" = brew-cask ]; then echo "    • $formula — brew uninstall --cask $formula"
  else echo "    • $formula — brew uninstall $formula"; fi
done
echo "    • Accessibility / Screen Recording grants: System Settings → Privacy & Security"

# Settings → Uninstall runs a copy staged in <TMPDIR>/cortex-uninstall-*; remove
# that stage (bash already holds this file open). Never any other directory.
SELF_DIR="$(cd "$(dirname "$0")" 2>/dev/null && pwd -P || true)"
TMP_ROOT="$(cd "${TMPDIR:-/tmp}" 2>/dev/null && pwd -P || true)"
case "$(basename "${SELF_DIR:-/}")" in
  cortex-uninstall-*)
    if [ -z "$DRY_RUN" ] && [ -n "$TMP_ROOT" ] && [ "$(dirname "$SELF_DIR")" = "$TMP_ROOT" ]; then
      rm -rf "$SELF_DIR"
    fi ;;
esac
