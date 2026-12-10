#!/usr/bin/env bash
# Generic, target-parameterized Cortex Builder release driver.
#
# Unlike release-macos-local.sh (which a human runs directly against their own
# checkout with a real GitHub token available for the whole run), this script
# is only ever spawned by lib/builder/release.ts, twice, as two separate child
# processes:
#
#   cortex-release-driver.sh build   <plan.json>   -- no GITHUB_TOKEN in env
#   cortex-release-driver.sh publish <plan.json>   -- GITHUB_TOKEN via a file
#
# The workspace being built is a clone of a repository the *user* chose, so its
# package.json / build scripts are not trusted with a GitHub credential. The
# `build` phase runs entirely without one. Node validates whatever the build
# phase produced (lib/builder/release-plan.ts: validateArtifacts) before this
# script is spawned a second time, as `publish`, with the token — the only
# things the untrusted build can hand back are files under names this driver's
# caller already declared ahead of time.
#
# Usage:
#   cortex-release-driver.sh build   <path to plan JSON>
#   cortex-release-driver.sh publish <path to plan JSON> [path to artifact plan JSON]
#
# Plan JSON (produced by lib/builder/release-plan.ts):
#   targetId, displayName, sourceDir, sourceRepo, publishRepo, publishTarget,
#   tag, tagPrefix, commit, prerelease, signed, buildDmg,
#   identityGate (array | null), versionStamp, buildSteps, artifacts,
#   dmgBuilderScript (optional, absolute path to Cortex's own script)
#
# Artifact plan JSON (publish only; produced by Node AFTER validating the
# build phase's output on disk):
#   [{ "key": "app-arm64", "path": "/abs/workspace/Cortex-arm64.zip", "uploadName": "Cortex-arm64.zip" },
#    { "key": "app-x64", "path": "/abs/workspace/Cortex-x64.zip", "uploadName": "Cortex-x64.zip" }, ...]

set -euo pipefail

# macOS ships bash 3.2 (no `mapfile`); read newline-delimited jq output into
# an array a line at a time instead, portable across bash 3.2+.
read_lines_into() {
  local __var="$1" __line
  eval "$__var=()"
  while IFS= read -r __line; do
    __line="${__line%$'\r'}"
    [[ -n "$__line" ]] && eval "$__var+=(\"\$__line\")"
  done
  unset __line
}

MODE="${1:-}"
PLAN_FILE="${2:-}"
[[ "$MODE" == "build" || "$MODE" == "publish" ]] || { echo "usage: $0 build|publish <plan.json> [artifact-plan.json]" >&2; exit 2; }
[[ -n "$PLAN_FILE" && -f "$PLAN_FILE" ]] || { echo "a plan file is required" >&2; exit 2; }

jqp() { jq -r "$1" "$PLAN_FILE" | tr -d '\r'; }
jqp_raw() { jq -c "$1" "$PLAN_FILE" | tr -d '\r'; }
# Some Windows jq builds write stdout in text mode, which turns every `\n`
# byte in `-r` raw-string output into `\r\n` — even mid-string. Any `jq -r`
# reader outside jqp/jqp_raw (which already strip it) needs the same
# treatment, or a stray \r ends up embedded in URLs, comparisons, and JSON
# handed to --argjson.
jqr() { jq -r "$@" | tr -d '\r'; }

ROOT="$(jqp '.sourceDir')"
# Bash's =~ mishandles a literal `[\\/]` bracket expression written inline
# after =~ (the backslash gets eaten during word processing before the regex
# engine sees it); storing the pattern in a variable first sidesteps that.
WIN_ABS_PATH_RE='^[A-Za-z]:[\\/].*'
if [[ "$ROOT" != /* && "$ROOT" =~ $WIN_ABS_PATH_RE ]]; then
  if command -v cygpath >/dev/null 2>&1; then
    ROOT="$(cygpath -u "$ROOT")"
  else
    ROOT="/${ROOT:0:1}${ROOT:2}"
    ROOT="${ROOT//\\//}"
  fi
fi
[[ "$ROOT" == /* && -d "$ROOT/.git" ]] || { echo "plan sourceDir must be an absolute Git workspace" >&2; exit 1; }
ROOT="$(cd "$ROOT" && pwd)"
cd "$ROOT"

TAG="$(jqp '.tag')"
TAG_PREFIX="$(jqp '.tagPrefix')"
[[ "$TAG" =~ ^${TAG_PREFIX}[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "plan tag '$TAG' does not match prefix '$TAG_PREFIX'" >&2; exit 1; }
COMMIT="$(jqp '.commit')"
SOURCE_REPO="$(jqp '.sourceRepo')"
PUBLISH_REPO="$(jqp '.publishRepo')"
PUBLISH_TARGET="$(jqp '.publishTarget')"
DISPLAY_NAME="$(jqp '.displayName')"
PRERELEASE="$(jqp '.prerelease')"
# The plan carries JSON booleans, which jq prints as true/false. Everything below
# compares against "1", so normalize here; otherwise signing and the DMG are
# silently skipped.
SIGNED="$(jqp 'if .signed == true then 1 else 0 end')"
BUILD_DMG="$(jqp 'if .buildDmg == true then 1 else 0 end')"
DMG_BUILDER_SCRIPT="$(jqp '.dmgBuilderScript // empty')"
DMG_BUILT_NAME="$(jqp '.dmgBuiltName // "Cortex AI Installer.dmg"')"
DMG_ARTIFACT_NAME="$(jqp '.dmgArtifactName // "Cortex-Installer.dmg"')"

check_identity_gate() {
  local gate_json
  gate_json="$(jqp_raw '.identityGate')"
  if [[ "$gate_json" == "null" ]]; then
    return 0
  fi
  local count
  count="$(jqr 'length' <<<"$gate_json")"
  if [[ "$count" -eq 0 ]]; then
    echo "the release plan's identity gate is empty; refusing to build without an identity check" >&2
    exit 1
  fi
  CORTEX_RELEASE_GATE_JSON="$gate_json" CORTEX_RELEASE_ROOT="$ROOT" node -e '
    const fs = require("fs");
    const path = require("path");
    const gate = JSON.parse(process.env.CORTEX_RELEASE_GATE_JSON);
    const root = process.env.CORTEX_RELEASE_ROOT;
    const cache = new Map();
    function readJson(file) {
      if (!cache.has(file)) cache.set(file, JSON.parse(fs.readFileSync(path.join(root, file), "utf8")));
      return cache.get(file);
    }
    function pointerGet(obj, pointer) {
      const segments = pointer.split("/").filter(Boolean);
      let cursor = obj;
      for (const segment of segments) {
        if (!cursor || typeof cursor !== "object") return undefined;
        cursor = cursor[segment];
      }
      return cursor;
    }
    for (const entry of gate) {
      if (entry.kind === "json") {
        const value = pointerGet(readJson(entry.file), entry.pointer);
        if ("equals" in entry && value !== entry.equals) {
          console.error(`identity gate failed: ${entry.file}${entry.pointer} = ${JSON.stringify(value)}, expected ${JSON.stringify(entry.equals)}`);
          process.exit(1);
        }
        if ("notEquals" in entry && entry.notEquals.includes(value)) {
          console.error(`identity gate failed: ${entry.file}${entry.pointer} must not be ${JSON.stringify(value)}`);
          process.exit(1);
        }
      } else if (entry.kind === "grep") {
        const content = fs.readFileSync(path.join(root, entry.file), "utf8");
        const matched = new RegExp(entry.pattern).test(content);
        if (matched !== entry.mustMatch) {
          console.error(`identity gate failed: ${entry.file} pattern ${entry.pattern} (mustMatch=${entry.mustMatch})`);
          process.exit(1);
        }
      }
    }
  '
}

if [[ "$MODE" == "build" ]]; then
  echo "CORTEX_BUILDER_PHASE=Validating release target"
  git diff --quiet && git diff --cached --quiet || { echo "tracked working tree is not clean" >&2; exit 1; }
  [[ "$(git rev-parse "$TAG^{commit}")" == "$COMMIT" ]] || { echo "tag $TAG does not point at the expected commit" >&2; exit 1; }
  [[ "$(git rev-parse HEAD)" == "$COMMIT" ]] || { echo "HEAD must point at $TAG" >&2; exit 1; }
  check_identity_gate
  echo "CORTEX_RELEASE_SOURCE=$ROOT@$COMMIT"

  echo "CORTEX_BUILDER_PHASE=Stamping version"
  BUILT_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  VERSION="${TAG#"$TAG_PREFIX"}"
  VERSION_FILE_NAME="$(jqp '.versionStamp.file')"
  node -e 'const fs=require("fs");fs.writeFileSync(process.argv[1],`${JSON.stringify({tag:process.argv[2],commit:process.argv[3],builtAt:process.argv[4],publishRepo:process.argv[5]},null,2)}\n`)' \
    "$ROOT/$VERSION_FILE_NAME" "$VERSION" "$COMMIT" "$BUILT_AT" "$PUBLISH_REPO"

  step_count="$(jqp '.buildSteps | length')"
  for ((i = 0; i < step_count; i++)); do
    phase="$(jqp ".buildSteps[$i].phase")"
    command="$(jqp ".buildSteps[$i].command")"
    echo "CORTEX_BUILDER_PHASE=$phase"
    read_lines_into args < <(jq -r ".buildSteps[$i].args[]?" "$PLAN_FILE")
    read_lines_into step_env < <(jq -r ".buildSteps[$i].env // {} | to_entries[] | \"\(.key)=\(.value)\"" "$PLAN_FILE")
    extra_env=()
    if [[ "$SIGNED" == "1" ]]; then
      read_lines_into signed_env < <(jq -r ".buildSteps[$i].signedEnv // {} | to_entries[] | \"\(.key)=\(.value)\"" "$PLAN_FILE")
      extra_env+=(${signed_env[@]+"${signed_env[@]}"})
    fi
    if [[ -f "$ROOT/node_modules/@next/swc-wasm-nodejs/wasm.js" ]]; then
      extra_env+=("NEXT_TEST_WASM_DIR=$ROOT/node_modules/@next/swc-wasm-nodejs")
    fi
    env ${step_env[@]+"${step_env[@]}"} ${extra_env[@]+"${extra_env[@]}"} "$command" ${args[@]+"${args[@]}"}
  done

  echo "CORTEX_BUILDER_PHASE=Packaging release assets"
  artifact_count="$(jqp '.artifacts | length')"
  for ((i = 0; i < artifact_count; i++)); do
    kind="$(jqp ".artifacts[$i].kind")"
    name="$(jqp ".artifacts[$i].name")"
    [[ "$name" =~ ^[A-Za-z0-9._-]{1,100}$ ]] || { echo "unsafe artifact name: $name" >&2; exit 1; }
    if [[ "$kind" == "app-zip" ]]; then
      if ! command -v ditto >/dev/null 2>&1; then
        # ditto packages a macOS .app bundle; there is nothing to package on a
        # non-mac host. The Windows release is built and uploaded separately
        # by the manually dispatched .github/workflows/release-windows.yml
        # for this run's tag — see release-plan.ts's win32 carve-out for this artifact.
        echo "no ditto on this host; skipping local app-zip packaging" >&2
        continue
      fi
      rm -f "$ROOT/$name"
      find_glob="$(jqp ".artifacts[$i].findGlob")"
      app="$(find "$ROOT" -path "$ROOT/${find_glob}" -maxdepth 6 -type d 2>/dev/null | head -n1)"
      [[ -n "$app" ]] || { echo "no artifact matched $find_glob" >&2; exit 1; }
      app_basename="$(basename "$app")"
      expected_app_id="$(jqp '[.identityGate[]? | select(.kind == "json" and .pointer == "/build/appId" and .equals != null) | .equals][0] // empty')"
      if [[ -n "$expected_app_id" ]]; then
        actual_app_id="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$app/Contents/Info.plist")"
        [[ "$actual_app_id" == "$expected_app_id" ]] || { echo "Packaged app identity '$actual_app_id' does not match '$expected_app_id'" >&2; exit 1; }
      fi
      target_arch="$(jqp ".artifacts[$i].arch // empty")"
      if [[ -n "$target_arch" ]]; then
        node scripts/verify-macho-arch.mjs "$app" "$target_arch"
        node scripts/verify-bundle-budget.mjs "$app" --arch "$target_arch"
      fi
      ditto -c -k --keepParent "$app" "$ROOT/$name"
      echo "CORTEX_BUILDER_APP_BASENAME=$app_basename"
      if jq -e --arg name "$name" '([.verifyEmbedded.artifact] + (.verifyEmbedded.artifacts // [])) | index($name) != null' "$PLAN_FILE" >/dev/null; then
        member_template="$(jqp '.verifyEmbedded.memberTemplate')"
        member="${member_template//\{appBasename\}/$app_basename}"
        embedded_tag="$(unzip -p "$ROOT/$name" "$member" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).tag||""))')"
        [[ "$embedded_tag" == "$VERSION" ]] || { echo "$name packaged tag is '$embedded_tag', expected '$VERSION'" >&2; exit 1; }
      fi
    elif [[ "$kind" == "tar" ]]; then
      rm -f "$ROOT/$name"
      read_lines_into include < <(jq -r ".artifacts[$i].include[]?" "$PLAN_FILE")
      present=()
      for entry in ${include[@]+"${include[@]}"}; do
        [[ -e "$ROOT/$entry" ]] && present+=("$entry")
      done
      if [[ "$(jqp '.targetId')" == cortex && "$name" == support.tar.gz ]]; then
        node scripts/build-support-bundle.mjs "$ROOT/$name"
      else
        tar -czf "$ROOT/$name" -C "$ROOT" ${present[@]+"${present[@]}"}
      fi
    elif [[ "$kind" == "file" ]]; then
      src="$(jqp ".artifacts[$i].path")"
      [[ -f "$ROOT/$src" ]] || { echo "declared artifact source missing: $src" >&2; exit 1; }
      # The declared source may already be the target's final name (a build
      # step that wrote the artifact directly) — only copy when they differ.
      [[ "$src" == "$name" ]] || cp "$ROOT/$src" "$ROOT/$name"
    fi
  done

  if [[ "$BUILD_DMG" == "1" ]]; then
    [[ -n "$DMG_BUILDER_SCRIPT" && -f "$DMG_BUILDER_SCRIPT" ]] || { echo "CORTEX_DMG_BUILDER_SCRIPT must be an absolute readable file" >&2; exit 1; }
    echo "CORTEX_BUILDER_PHASE=Building DMG installer"
    DMG_OUT="$(mktemp -d)"
    trap 'rm -rf "$DMG_OUT"' EXIT
    INSTALL_URL="https://github.com/$PUBLISH_REPO/releases/download/$TAG/install.sh" \
    INSTALL_REPO="$PUBLISH_REPO" \
    INSTALL_TAG="$TAG" \
    INSTALL_PIN="$([[ "$PRERELEASE" == "true" ]] && echo 1 || echo "")" \
    INSTALLER_OUT_DIR="$DMG_OUT" \
    REQUIRE_NOTARIZATION="$([[ "$SIGNED" == "1" ]] && echo 1 || echo "")" \
      /bin/bash "$DMG_BUILDER_SCRIPT"
    [[ -f "$DMG_OUT/$DMG_BUILT_NAME" ]] || { echo "DMG builder did not produce $DMG_BUILT_NAME" >&2; exit 1; }
    cp "$DMG_OUT/$DMG_BUILT_NAME" "$ROOT/$DMG_ARTIFACT_NAME"
  fi

  echo "CORTEX_BUILDER_BUILD_OK=1"
  exit 0
fi

# ── publish ──────────────────────────────────────────────────────────────
ARTIFACT_PLAN_FILE="${3:-}"
[[ -n "$ARTIFACT_PLAN_FILE" && -f "$ARTIFACT_PLAN_FILE" ]] || { echo "publish requires a validated artifact plan file" >&2; exit 2; }
[[ -n "${CORTEX_BUILDER_TOKEN_FILE:-}" && -f "$CORTEX_BUILDER_TOKEN_FILE" ]] || { echo "publish requires CORTEX_BUILDER_TOKEN_FILE" >&2; exit 2; }

TOKEN="$(cat "$CORTEX_BUILDER_TOKEN_FILE")"
[[ -n "$TOKEN" ]] || { echo "the release token file was empty" >&2; exit 1; }

CURL_CONFIG="$(mktemp)"
chmod 600 "$CURL_CONFIG"
printf 'header = "Authorization: Bearer %s"\n' "$TOKEN" > "$CURL_CONFIG"
cleanup() { rm -f "$CURL_CONFIG"; TOKEN=""; }
trap cleanup EXIT

api() { curl --fail --silent --show-error --config "$CURL_CONFIG" -H 'X-GitHub-Api-Version: 2022-11-28' -H 'Accept: application/vnd.github+json' "$@"; }

SOURCE_MARKER="<!-- cortex-builder-source $SOURCE_REPO@$COMMIT -->"
TARGET_MARKER="<!-- cortex-builder-target $(jqp '.targetId') -->"
RELEASE_BODY="$DISPLAY_NAME build from https://github.com/$SOURCE_REPO/commit/$COMMIT

$SOURCE_MARKER
$TARGET_MARKER"

release_id() {
  local repo="$1" response code payload existing_body existing_prerelease
  response="$(mktemp)"
  code="$(curl --silent --output "$response" --write-out '%{http_code}' --config "$CURL_CONFIG" -H 'X-GitHub-Api-Version: 2022-11-28' -H 'Accept: application/vnd.github+json' "https://api.github.com/repos/$repo/releases/tags/$TAG")"
  if [[ "$code" == 404 ]]; then
    payload="$(jq -nc \
      --arg tag "$TAG" \
      --arg target "$PUBLISH_TARGET" \
      --arg body "$RELEASE_BODY" \
      --argjson prerelease "$PRERELEASE" \
      '{tag_name:$tag,target_commitish:$target,name:$tag,body:$body,draft:true,prerelease:$prerelease}')"
    api -H 'Content-Type: application/json' -X POST "https://api.github.com/repos/$repo/releases" -d "$payload" > "$response"
  elif [[ "$code" == 200 ]]; then
    [[ "$(jqr '.draft' "$response")" == true ]] || { echo "Release $TAG is already published; use a new tag to preserve atomic assets." >&2; rm -f "$response"; return 1; }
    existing_body="$(jqr '.body // empty' "$response")"
    existing_prerelease="$(jqr '.prerelease' "$response")"
    [[ "$existing_body" == *"$SOURCE_MARKER"* ]] || {
      echo "release $TAG does not belong to $SOURCE_REPO@$COMMIT" >&2
      rm -f "$response"
      return 1
    }
    [[ "$existing_prerelease" == "$PRERELEASE" ]] || {
      echo "release $TAG belongs to a different production/development channel" >&2
      rm -f "$response"
      return 1
    }
  else
    cat "$response" >&2
    rm -f "$response"
    return 1
  fi
  jqr '.id' "$response"; rm -f "$response"
}
replace_asset() {
  local repo="$1" id="$2" file="$3" name="$4" asset_id response
  while IFS= read -r asset_id; do [[ -z "$asset_id" ]] || api -X DELETE "https://api.github.com/repos/$repo/releases/assets/$asset_id"; done < <(api "https://api.github.com/repos/$repo/releases/$id/assets" | jqr --arg name "$name" '.[] | select(.name == $name) | .id')
  response="$(curl --fail --silent --show-error --config "$CURL_CONFIG" -X POST -H 'X-GitHub-Api-Version: 2022-11-28' -H 'Accept: application/vnd.github+json' -H 'Content-Type: application/octet-stream' --data-binary "@$file" "https://uploads.github.com/repos/$repo/releases/$id/assets?name=$name")"
  echo "uploaded $(jqr '.browser_download_url' <<<"$response")" >&2
  printf '%s\n' "$response"
}

echo "CORTEX_BUILDER_PHASE=Publishing GitHub release"
repo_json="$(api "https://api.github.com/repos/$PUBLISH_REPO")"
release="$(release_id "$PUBLISH_REPO")"

asset_count="$(jqr 'length' "$ARTIFACT_PLAN_FILE")"
assets_json="{}"
for ((i = 0; i < asset_count; i++)); do
  path="$(jqr ".[$i].path" "$ARTIFACT_PLAN_FILE")"
  upload_name="$(jqr ".[$i].uploadName" "$ARTIFACT_PLAN_FILE")"
  key="$(jqr ".[$i].key" "$ARTIFACT_PLAN_FILE")"
  [[ "$path" == /* ]] || { echo "artifact plan entries must be absolute paths" >&2; exit 1; }
  asset_response="$(replace_asset "$PUBLISH_REPO" "$release" "$path" "$upload_name")"
  assets_json="$(jq -c --arg key "$key" --argjson value "$asset_response" '. + {($key): $value}' <<<"$assets_json")"
done

# All validated assets are present before the release becomes visible.
api -H 'Content-Type: application/json' -X PATCH "https://api.github.com/repos/$PUBLISH_REPO/releases/$release" -d '{"draft":false}' >/dev/null
release_url="https://github.com/$PUBLISH_REPO/releases/tag/$TAG"
result="$(jq -nc \
  --arg targetId "$(jqp '.targetId')" \
  --arg repo "$PUBLISH_REPO" \
  --arg sourceRepo "$SOURCE_REPO" \
  --arg tag "$TAG" \
  --arg commit "$COMMIT" \
  --arg releaseUrl "$release_url" \
  --argjson private "$(jqr '.private' <<<"$repo_json")" \
  --argjson assets "$assets_json" \
  --arg hostArch "$(jqp '.hostArch // empty')" \
  '{targetId:$targetId,repo:$repo,sourceRepo:$sourceRepo,tag:$tag,commit:$commit,releaseUrl:$releaseUrl,private:$private,assets:$assets,verification:(["arm64","x64"] | map(select($assets["app-" + .] != null) | {key:.,value:(if . == "arm64" and $hostArch == "x64" then "static" else "runtime" end)}) | from_entries)}')"
echo "$release_url"
echo "CORTEX_BUILDER_RESULT=$result"
