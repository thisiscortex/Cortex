// Platform shell for the Postiz add-on.
//
// The Postiz stack itself is Docker Compose, which behaves identically on macOS
// and Windows — the bundled compose uses named volumes only, so there are no
// host bind-mount paths to translate. What is *not* portable is the glue: the
// installer drove Docker through `bash -lc` using `command -v` and `lsof`,
// neither of which exists on a stock Windows box, so every Store action failed
// there before Docker was ever consulted.
//
// This module owns that difference. Each operation is written out once per
// dialect rather than assembled from fragments, so either script can be read
// end to end. Both dialects MUST print the same `[Cortex] …` marker lines: the
// install progress phases in postiz-installer.ts are driven by matching them.
//
// The PowerShell scripts quote with single quotes only. They are passed as one
// `-Command` argument, and Node's Windows argument escaping is much easier to
// reason about when the script carries no double quotes of its own.

export type PostizShellTarget = 'posix' | 'windows';

/** The dialect this host runs. Every builder below defaults to it; passing an
 *  explicit target is what lets the verifier check both dialects from one machine. */
export function postizShellTarget(): PostizShellTarget {
  return process.platform === 'win32' ? 'windows' : 'posix';
}

export interface PostizShellInvocation {
  command: string;
  args: string[];
}

/** How a generated script is handed to that dialect's shell. */
export function postizShellInvocation(
  script: string,
  target: PostizShellTarget = postizShellTarget(),
): PostizShellInvocation {
  return target === 'windows'
    ? { command: 'powershell.exe', args: ['-NoProfile', '-NonInteractive', '-Command', script] }
    : { command: 'bash', args: ['-lc', script] };
}

export const POSTIZ_DOCKER_PROBE = {
  ok: '__CORTEX_DOCKER_OK__',
  missing: '__CORTEX_DOCKER_MISSING__',
  stopped: '__CORTEX_DOCKER_STOPPED__',
  composeMissing: '__CORTEX_DOCKER_COMPOSE_MISSING__',
} as const;

// Docker Desktop's installer adds its CLI directory to the machine PATH, but
// Windows only refreshes PATH for *new* processes — Cortex's own process (and
// anything it spawns) keeps whatever PATH it inherited at launch. A user who
// installs Docker Desktop while Cortex is already running gets a `docker`
// binary that genuinely exists on disk but that `Get-Command docker` cannot
// see until Cortex itself restarts. Every Windows script below tries PATH
// resolution first (so a custom install location still wins), then falls back
// to this well-known location before concluding Docker is actually missing.
const WINDOWS_DOCKER_CLI_EXE = 'Docker\\Docker\\resources\\bin\\docker.exe';

// `fallbackOverride` exists solely for verify-postiz-windows.ts, mirroring
// windowsDockerDesktopExePath's exePathOverride: $env:ProgramFiles cannot be
// redirected for a spawned child (Windows re-derives it from OS state), so a
// deterministic test of "PATH is stale AND the fallback location has no
// docker either" needs a literal, throwaway fallback path baked into the
// script text at generation time. Production never passes this.
function windowsDockerCliFallbackPath(fallbackOverride?: string): string {
  if (fallbackOverride) return `'${fallbackOverride.replace(/'/g, "''")}'`;
  return `(Join-Path $env:ProgramFiles '${WINDOWS_DOCKER_CLI_EXE}')`;
}

/** PowerShell snippet resolving the docker CLI into `$docker` (or `$null`). */
function windowsResolveDockerCliSnippet(fallbackOverride?: string): string {
  return [
    '$docker = (Get-Command docker -ErrorAction SilentlyContinue).Source',
    'if (-not $docker) {',
    `  $dockerFallback = ${windowsDockerCliFallbackPath(fallbackOverride)}`,
    '  if (Test-Path $dockerFallback) { $docker = $dockerFallback }',
    '}',
  ].join('\n');
}

/** Print exactly one POSTIZ_DOCKER_PROBE marker describing the Docker install. */
export function postizDockerProbeScript(
  target: PostizShellTarget = postizShellTarget(),
  windowsDockerCliFallbackOverride?: string,
): string {
  if (target === 'windows') {
    return [
      // Native stderr is redirected away rather than merged: under PowerShell 5.1
      // `2>&1` on an exe wraps each line in an ErrorRecord and clears `$?`.
      "$ErrorActionPreference = 'SilentlyContinue'",
      windowsResolveDockerCliSnippet(windowsDockerCliFallbackOverride),
      `if (-not $docker) { Write-Output '${POSTIZ_DOCKER_PROBE.missing}'; exit 0 }`,
      '& $docker info 2>$null | Out-Null',
      `if ($LASTEXITCODE -ne 0) { Write-Output '${POSTIZ_DOCKER_PROBE.stopped}'; exit 0 }`,
      '& $docker compose version 2>$null | Out-Null',
      `if ($LASTEXITCODE -eq 0) { Write-Output '${POSTIZ_DOCKER_PROBE.ok}'; exit 0 }`,
      `if (Get-Command docker-compose -ErrorAction SilentlyContinue) { Write-Output '${POSTIZ_DOCKER_PROBE.ok}'; exit 0 }`,
      `Write-Output '${POSTIZ_DOCKER_PROBE.composeMissing}'`,
    ].join('\n');
  }
  return [
    `if ! command -v docker >/dev/null 2>&1; then printf '${POSTIZ_DOCKER_PROBE.missing}'; exit 0; fi`,
    `if ! docker info >/dev/null 2>&1; then printf '${POSTIZ_DOCKER_PROBE.stopped}'; exit 0; fi`,
    `if docker compose version >/dev/null 2>&1 || command -v docker-compose >/dev/null 2>&1; then printf '${POSTIZ_DOCKER_PROBE.ok}'; else printf '${POSTIZ_DOCKER_PROBE.composeMissing}'; fi`,
  ].join('\n');
}

/**
 * Pull the images and bring the stack up.
 *
 * The host port is preflighted first so a clash fails with guidance instead of
 * leaving a stuck container (Docker otherwise errors with a raw "address
 * already in use"). `lsof` is macOS-only, so Windows uses Get-NetTCPConnection,
 * and simply skips the check on the rare host without it — Docker still reports
 * the clash, just less helpfully.
 */
export function postizInstallScript(
  port: number,
  target: PostizShellTarget = postizShellTarget(),
  windowsDockerCliFallbackOverride?: string,
): string {
  if (target === 'windows') {
    return [
      "$ErrorActionPreference = 'Continue'",
      "Write-Output '[Cortex] Checking Docker.'",
      windowsResolveDockerCliSnippet(windowsDockerCliFallbackOverride),
      'if (-not $docker) {',
      "  [Console]::Error.WriteLine('[Cortex] Docker is required but was not found. Install Docker Desktop (https://www.docker.com/products/docker-desktop/) and retry.')",
      '  exit 1',
      '}',
      '& $docker info 2>$null | Out-Null',
      'if ($LASTEXITCODE -ne 0) {',
      "  [Console]::Error.WriteLine('[Cortex] Docker is installed but not running. Start Docker Desktop and retry.')",
      '  exit 1',
      '}',
      '& $docker compose version 2>$null | Out-Null',
      "if ($LASTEXITCODE -eq 0) { $composeExe = $docker; $composeArgs = @('compose') }",
      "elseif (Get-Command docker-compose -ErrorAction SilentlyContinue) { $composeExe = 'docker-compose'; $composeArgs = @() }",
      "else { [Console]::Error.WriteLine('[Cortex] Docker Compose is required but was not found.'); exit 1 }",
      `$postizPort = ${port}`,
      'if (Get-Command Get-NetTCPConnection -ErrorAction SilentlyContinue) {',
      '  $listener = Get-NetTCPConnection -LocalPort $postizPort -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1',
      // Same own-stack exception as the posix branch above (see its comment):
      // Docker Desktop can resume our own previously-running container on its
      // own, so check for that before treating the bound port as a conflict.
      "  $ownStack = & $docker ps --filter 'name=^cortex-postiz$' --filter 'status=running' --format '{{.Names}}' 2>$null",
      '  if ($listener -and -not $ownStack) {',
      '    $holder = (Get-Process -Id $listener.OwningProcess -ErrorAction SilentlyContinue).ProcessName',
      "    if (-not $holder) { $holder = 'another process' }",
      "    [Console]::Error.WriteLine('[Cortex] Port ' + $postizPort + ' is already in use by ' + $holder + '. Change the Postiz port in its Store settings, or free the port, then retry.')",
      '    exit 1',
      '  }',
      '}',
      "Write-Output '[Cortex] Pulling Postiz images.'",
      // PowerShell does not abort on a failing native command the way `set -e`
      // does, so every step propagates its exit code by hand.
      '& $composeExe @composeArgs --env-file postiz.env pull',
      'if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }',
      "Write-Output '[Cortex] Starting Postiz stack.'",
      '& $composeExe @composeArgs --env-file postiz.env up -d',
      'if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }',
      "Write-Output '[Cortex] Postiz stack started.'",
    ].join('\n');
  }
  return [
    'set -o pipefail',
    'echo "[Cortex] Checking Docker."',
    'if ! command -v docker >/dev/null 2>&1; then',
    '  echo "[Cortex] Docker is required but was not found. Install Docker Desktop (https://www.docker.com/products/docker-desktop/) and retry." >&2',
    '  exit 1',
    'fi',
    'if ! docker info >/dev/null 2>&1; then',
    '  echo "[Cortex] Docker is installed but not running. Start Docker Desktop and retry." >&2',
    '  exit 1',
    'fi',
    'if docker compose version >/dev/null 2>&1; then COMPOSE="docker compose";',
    'elif command -v docker-compose >/dev/null 2>&1; then COMPOSE="docker-compose";',
    'else echo "[Cortex] Docker Compose is required but was not found." >&2; exit 1; fi',
    `PORT=${port}`,
    'if command -v lsof >/dev/null 2>&1 && lsof -nP -iTCP:$PORT -sTCP:LISTEN >/dev/null 2>&1; then',
    // A port already held by Postiz's OWN already-running stack isn't a
    // conflict — Docker Desktop resumes previously-running containers on its
    // own after it restarts (e.g. after the repair flow above), so a repeat
    // Install can see its own prior container still bound to $PORT. `up -d`
    // below reconciles that container in place; only a port held by
    // something else is worth failing the install over.
    '  if ! docker ps --filter "name=^cortex-postiz$" --filter "status=running" --format "{{.Names}}" | grep -q .; then',
    '    HOLDER=$(lsof -nP -iTCP:$PORT -sTCP:LISTEN 2>/dev/null | awk \'NR==2{print $1}\')',
    '    echo "[Cortex] Port $PORT is already in use by \\"$HOLDER\\". Change the Postiz port in its Store settings, or free the port, then retry." >&2',
    '    if echo "$HOLDER" | grep -qi control; then echo "[Cortex] On macOS this port is used by AirPlay Receiver — turn it off in System Settings → General → AirDrop & Handoff → AirPlay Receiver." >&2; fi',
    '    exit 1',
    '  fi',
    'fi',
    'echo "[Cortex] Pulling Postiz images."',
    '$COMPOSE --env-file postiz.env pull',
    'echo "[Cortex] Starting Postiz stack."',
    '$COMPOSE --env-file postiz.env up -d',
    'echo "[Cortex] Postiz stack started."',
  ].join('\n');
}

/**
 * Bring the stack down and destroy its named volumes (`down -v`): Postgres,
 * Redis, uploads and the app's /config. Uninstall means uninstall — the
 * account, connected channels, scheduled posts and uploaded media all go, so a
 * later reinstall starts from a genuinely clean stack (and re-seeds the admin
 * from postiz-seed.ts). Cortex-side leftovers are cleared by
 * startPostizUninstall; only user-owned postiz.local.env survives.
 *
 * Missing Docker/Compose is not an error here — there is nothing left to stop,
 * and the installed flag still clears. `--remove-orphans` drops containers left
 * behind by an older revision of the compose template.
 */
export function postizUninstallScript(
  target: PostizShellTarget = postizShellTarget(),
  windowsDockerCliFallbackOverride?: string,
): string {
  if (target === 'windows') {
    const stopped = "{ Write-Output '[Cortex] Postiz stack stopped.'; exit 0 }";
    return [
      "$ErrorActionPreference = 'Continue'",
      "Write-Output '[Cortex] Checking Docker.'",
      windowsResolveDockerCliSnippet(windowsDockerCliFallbackOverride),
      `if (-not $docker) ${stopped}`,
      '& $docker info 2>$null | Out-Null',
      `if ($LASTEXITCODE -ne 0) ${stopped}`,
      '& $docker compose version 2>$null | Out-Null',
      "if ($LASTEXITCODE -eq 0) { $composeExe = $docker; $composeArgs = @('compose') }",
      "elseif (Get-Command docker-compose -ErrorAction SilentlyContinue) { $composeExe = 'docker-compose'; $composeArgs = @() }",
      `else ${stopped}`,
      "Write-Output '[Cortex] Stopping Postiz stack.'",
      "if (Test-Path 'postiz.env') { & $composeExe @composeArgs --env-file postiz.env down -v --remove-orphans }",
      'else { & $composeExe @composeArgs down -v --remove-orphans }',
      "Write-Output '[Cortex] Postiz stack stopped.'",
      'exit 0',
    ].join('\n');
  }
  const stopped = 'echo "[Cortex] Postiz stack stopped."; exit 0';
  return [
    'echo "[Cortex] Checking Docker."',
    `if ! command -v docker >/dev/null 2>&1; then ${stopped}; fi`,
    `if ! docker info >/dev/null 2>&1; then ${stopped}; fi`,
    'if docker compose version >/dev/null 2>&1; then COMPOSE="docker compose";',
    'elif command -v docker-compose >/dev/null 2>&1; then COMPOSE="docker-compose";',
    `else ${stopped}; fi`,
    'echo "[Cortex] Stopping Postiz stack."',
    'if [ -f "postiz.env" ]; then $COMPOSE --env-file postiz.env down -v --remove-orphans || true; else $COMPOSE down -v --remove-orphans || true; fi',
    'echo "[Cortex] Postiz stack stopped."',
  ].join('\n');
}

/** Recreate the stack in place so env changes take effect. */
export function postizRestartScript(
  target: PostizShellTarget = postizShellTarget(),
  windowsDockerCliFallbackOverride?: string,
): string {
  if (target === 'windows') {
    return [
      "$ErrorActionPreference = 'Continue'",
      windowsResolveDockerCliSnippet(windowsDockerCliFallbackOverride),
      "if (-not $docker) { [Console]::Error.WriteLine('Docker is required.'); exit 1 }",
      '& $docker compose version 2>$null | Out-Null',
      "if ($LASTEXITCODE -eq 0) { $composeExe = $docker; $composeArgs = @('compose') }",
      "elseif (Get-Command docker-compose -ErrorAction SilentlyContinue) { $composeExe = 'docker-compose'; $composeArgs = @() }",
      "else { [Console]::Error.WriteLine('Docker Compose is required.'); exit 1 }",
      '& $composeExe @composeArgs --env-file postiz.env up -d',
      'exit $LASTEXITCODE',
    ].join('\n');
  }
  return [
    'if docker compose version >/dev/null 2>&1; then COMPOSE="docker compose";',
    'elif command -v docker-compose >/dev/null 2>&1; then COMPOSE="docker-compose";',
    'else echo "Docker Compose is required." >&2; exit 1; fi',
    '$COMPOSE --env-file postiz.env up -d',
  ].join('\n');
}

// ── Docker Desktop self-install (macOS) / launch (both) ─────────────────────
// Postiz's own preflight (postizDockerProbeScript above) can only detect
// Docker; it can't install it. On macOS, `postizDockerInstallScript` installs
// Docker Desktop unprivileged via a Homebrew cask and launches it — Docker
// Desktop's own first-run flow then requests elevation for its privileged
// helper; this script asks for or expects no admin rights itself.
//
// Windows has no auto-install here: winget can install Docker Desktop, but
// its own installer under winget triggers a UAC-elevated child process that
// this integration does not control the framing or timing of, and Cortex only
// offers the download page instead (see DockerInstallButton). What Windows
// does get is `postizDockerLaunchScript` — starting an already-installed,
// merely-stopped Docker Desktop needs no install and no elevation, so that
// stays supported on both platforms.
//
// Windows path: `Program Files\Docker\Docker\Docker Desktop.exe` — stable
// across per-user PATH differences (a fresh install would not yet be on
// PATH for Get-Command to find, but the exe path itself is always right).
export const WINDOWS_DOCKER_DESKTOP_EXE = 'Docker\\Docker\\Docker Desktop.exe';

// `exePathOverride` exists solely for verify-postiz-windows.ts: Windows
// re-derives ProgramFiles/ProgramFiles(x86)/CommonProgramFiles fresh for every
// new process from OS state, not from the parent's environment block — no
// environment-variable trick can redirect $env:ProgramFiles for a spawned
// child (confirmed empirically: cmd.exe, powershell.exe, and even .NET's own
// Environment.GetEnvironmentVariable("ProgramFiles","Process") all ignore an
// overridden value in the passed block, while ordinary and other special vars
// like TEMP pass through fine). The only way to exercise the on-disk check
// against a throwaway path is to bake a literal path into the script text at
// generation time. Production code never passes this — it always resolves
// through $env:ProgramFiles exactly as shipped.
function windowsDockerDesktopExePath(exePathOverride?: string): string {
  if (exePathOverride) return `'${exePathOverride.replace(/'/g, "''")}'`;
  return `(Join-Path $env:ProgramFiles '${WINDOWS_DOCKER_DESKTOP_EXE}')`;
}

/** Resolve whether Homebrew is available to self-install Docker Desktop. macOS only. */
export function postizDockerProviderProbeScript(): string {
  return 'command -v brew 2>/dev/null || true';
}

// Substring shared between postizDockerInstallScript's failure line and
// dockerInstallNeedsRepair's detection of it — one definition so the two
// can't drift apart.
export const POSTIZ_DOCKER_STALE_CASK_MARKER = 'Docker.app is not in /Applications';

/**
 * Install Docker Desktop via Homebrew and launch it once. macOS only — see
 * the module comment above for why Windows has no equivalent here.
 */
export function postizDockerInstallScript(): string {
  return [
    'set -o pipefail',
    'echo "[Cortex] Checking Homebrew."',
    'if ! command -v brew >/dev/null 2>&1; then',
    '  echo "[Cortex] Homebrew was not found. Install Homebrew (https://brew.sh), or install Docker Desktop manually." >&2',
    '  exit 1',
    'fi',
    'echo "[Cortex] Installing Docker Desktop."',
    // --no-binaries is what makes this installable without a password. The cask
    // otherwise symlinks its CLI helpers into /usr/local/{bin,cli-plugins} via
    // `sudo`, which has no TTY here — that failure rolls the whole cask back and
    // deletes Docker.app again. Docker Desktop recreates those symlinks itself
    // through its own privileged helper on first launch.
    'if ! brew install --cask docker --no-binaries; then',
    '  echo "[Cortex] Homebrew could not install Docker Desktop." >&2',
    '  exit 1',
    'fi',
    // Never trust the exit code alone: a rolled-back cask can still leave a
    // zero-ish looking run, so require the app to actually be on disk. This is
    // also the state a stale cask receipt produces (brew thinks it's already
    // installed and no-ops) — see postizDockerRepairScript below for the fix.
    'APP="/Applications/Docker.app"',
    'if [ ! -d "$APP" ]; then',
    `  echo "[Cortex] Homebrew finished but ${POSTIZ_DOCKER_STALE_CASK_MARKER}." >&2`,
    '  exit 1',
    'fi',
    'echo "[Cortex] Launching Docker Desktop."',
    // A failed launch is not a failed install — say so and still succeed.
    'if ! open "$APP"; then',
    '  echo "[Cortex] Docker Desktop installed, but could not be opened automatically. Open it from Applications." >&2',
    'fi',
    'echo "[Cortex] Docker Desktop installed."',
  ].join('\n');
}

/**
 * Force-reinstall Docker Desktop via Homebrew when a plain install silently
 * no-ops against a stale cask receipt — the state postizDockerInstallScript's
 * "Docker.app is not in /Applications" failure describes: brew believes the
 * cask is already installed and does nothing, while the app itself is gone.
 * `brew reinstall` fixes that, but unlike `--no-binaries install` its
 * uninstall step deletes privileged helper files
 * (`/Library/PrivilegedHelperTools/com.docker.socket`, launchd services) that
 * an earlier full install left root-owned, so it needs `sudo` — which a
 * non-interactive, TTY-less spawn can never satisfy.
 *
 * This does NOT wrap the whole `brew` invocation in `osascript … with
 * administrator privileges` — Homebrew refuses to run as root at all
 * ("Running Homebrew as root is extremely dangerous and no longer
 * supported", brew.sh) and aborts immediately if it is, regardless of
 * whether the password was correct. Instead `brew` runs as the normal user
 * and escalates only its own internal `sudo` calls: Homebrew already reads
 * `SUDO_ASKPASS` and adds `sudo -A` whenever it's set (system_command.rb),
 * so a tiny askpass script that raises the GUI password dialog via
 * `osascript … with hidden answer` and prints what was entered is all `sudo`
 * needs in place of a TTY prompt. macOS only, gated the same as
 * postizDockerInstallScript. `brewPath` must come from
 * postizDockerProviderProbeScript's own resolution (never user input).
 */
export function postizDockerRepairScript(brewPath: string): string {
  return [
    'set -o pipefail',
    'echo "[Cortex] Checking Docker install state."',
    'APP="/Applications/Docker.app"',
    'if [ -d "$APP" ]; then echo "[Cortex] Docker.app already present."; exit 0; fi',
    'ASKPASS=$(mktemp)',
    'trap \'rm -f "$ASKPASS"\' EXIT',
    "cat > \"$ASKPASS\" <<'CORTEX_ASKPASS_EOF'",
    '#!/bin/bash',
    'osascript -e \'display dialog "Cortex needs your Mac password to repair Docker Desktop." default answer "" with title "Cortex" with icon caution with hidden answer\' -e \'text returned of result\' 2>/dev/null',
    'CORTEX_ASKPASS_EOF',
    'chmod +x "$ASKPASS"',
    'echo "[Cortex] Repairing Docker Desktop — approve the password prompt to continue."',
    `if ! SUDO_ASKPASS="$ASKPASS" "${brewPath}" reinstall --cask docker; then`,
    '  echo "[Cortex] Docker repair was cancelled or the admin password was not accepted." >&2',
    '  exit 1',
    'fi',
    'if [ ! -d "$APP" ]; then',
    '  echo "[Cortex] Repair finished but Docker.app is still not in /Applications." >&2',
    '  exit 1',
    'fi',
    'echo "[Cortex] Launching Docker Desktop."',
    'if ! open "$APP"; then',
    '  echo "[Cortex] Docker Desktop repaired, but could not be opened automatically. Open it from Applications." >&2',
    'fi',
    'echo "[Cortex] Docker Desktop repaired."',
  ].join('\n');
}

/** Launch an already-installed Docker Desktop. No install, no elevation. */
export function postizDockerLaunchScript(
  target: PostizShellTarget = postizShellTarget(),
  windowsExePathOverride?: string,
): string {
  if (target === 'windows') {
    const exe = windowsDockerDesktopExePath(windowsExePathOverride);
    return [
      "$ErrorActionPreference = 'Continue'",
      `if (-not (Test-Path ${exe})) {`,
      "  [Console]::Error.WriteLine('Docker Desktop is not installed.')",
      '  exit 1',
      '}',
      `Start-Process -FilePath ${exe}`,
      'exit $LASTEXITCODE',
    ].join('\n');
  }
  return 'open "/Applications/Docker.app" 2>/dev/null || open -a Docker';
}
