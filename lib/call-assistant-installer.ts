import { spawn, spawnSync, type ChildProcess } from 'child_process';
import fs from 'fs';
import path from 'path';
import { loadSettings, saveSettings } from './settings';
import { CALL_ASSISTANT_PRODUCT_ID } from './appstore';
import { DATA_DIR, STATE_DIR } from './paths';
import { appendInstallLog, appendInstallLogOutput } from './install-log';
import { windowsDependencyProbe } from './call-assistant/windows-dependencies';
import { getWindowsCallAudioRebootStatus, readWindowsBootTime, recordWindowsCallAudioSetup } from './call-assistant/windows-reboot';
import type { WindowsCallAudioRebootStatus } from './call-assistant/windows-reboot-contract';
import {
  CALL_ASSISTANT_BREW_CASKS,
  CALL_ASSISTANT_BREW_FORMULA,
  callAssistantPlanBlockError,
  planCallAssistantDependencies,
  type CallAssistantDependencyPlan,
} from './call-assistant/dependencies';
import {
  applyCallAssistantGrant,
  callAssistantInstalled,
  CALL_ASSISTANT_RUN_DIR,
  resetCallAssistantGrantCache,
  writeCallAssistantRunState,
} from './call-assistant/grant';

// Installer for the Call Assistant App Store add-on. Unlike the other script
// products this installs no application of its own: the call route already ships
// inside Cortex. What it does is close the host gap the development launcher
// refuses to start without — the two fixed BlackHole endpoints,
// `SwitchAudioSource`, and the read-only BlackHole contention guard — and then
// grant the Local Concierge gates so both the MCP and the call path work.
//
// Installing therefore makes physical calling possible on this machine. That is
// the reviewed intent of the product; see `lib/call-assistant/granted-flags.json`
// for exactly which gates it grants and which it never does.
//
// Trust boundaries are deliberately split by platform:
//   - macOS uses Homebrew's checksum-verified packages and collects administrator
//     approval through its own authentication dialog. Cortex never reads, stores,
//     or forwards the password.
//   - Windows uses the checked-in PowerShell release policy: two fixed official
//     HTTPS URLs, pinned archive hashes, Authenticode verification, and UAC.
//   - Cortex only orchestrates, then re-verifies the host inventory with the
//     same readiness rules the launcher enforces.

const MAX_LOG_LINES = 200;
const PROBE_TIMEOUT_MS = 20_000;
const PACKAGED_GUARD_ASSET_ROOT = path.join(
  'call-assistant-assets',
  'macos-blackhole-usage-guard',
);
const WINDOWS_INSTALL_SCRIPT = path.join(
  'scripts',
  'install-local-concierge-windows-call-audio.ps1',
);

export interface CallAssistantGuardBuildSource {
  buildScript: string;
  sourceFile: string;
}

export interface CallAssistantCommand {
  command: string;
  args: string[];
  cwd?: string;
}

function isRegularFile(pathname: string, executable = false): boolean {
  try {
    const stat = fs.lstatSync(pathname);
    return stat.isFile() && !stat.isSymbolicLink() && (!executable || (stat.mode & 0o111) !== 0);
  } catch {
    return false;
  }
}

function assertWindowsDependenciesReady(): void {
  const plan = callAssistantDependencyPlan({ fresh: true });
  if (plan.ready) return;
  const details = plan.dependencies
    .filter((dependency) => dependency.state !== 'satisfied')
    .map((dependency) => dependency.detail)
    .join(' ');
  throw new Error(details || 'Windows Call Assistant audio dependencies were not detected after installation.');
}

export function windowsCallAssistantCommand(): CallAssistantCommand {
  if (process.platform !== 'win32') {
    throw new Error('The Windows Call Assistant setup is available only on Windows.');
  }
  const script = path.join(DATA_DIR, WINDOWS_INSTALL_SCRIPT);
  if (!isRegularFile(script)) {
    throw new Error('The Windows Call Assistant installer script is missing from this Cortex installation.');
  }
  const args = [
    '-NoLogo',
    '-NoProfile',
    '-NonInteractive',
    '-ExecutionPolicy',
    'Bypass',
    '-File',
    script,
  ];
  return {
    command: 'powershell.exe',
    args,
    cwd: STATE_DIR,
  };
}

/**
 * The packaged server runs from Resources/standalone, whose call-assistant
 * source is copied before application signing. A production install must never
 * fall back to STATE_DIR: that is mutable user state and cannot supply code
 * executed as part of an administrator-approved setup. Development retains the
 * checked-out native source so the one-command local path remains usable.
 */
export function resolveCallAssistantGuardBuildSource(options: {
  environment?: NodeJS.ProcessEnv;
  dataDir?: string;
  stateDir?: string;
} = {}): CallAssistantGuardBuildSource | null {
  const environment = options.environment || process.env;
  const root = environment.NODE_ENV === 'production'
    ? typeof options.dataDir === 'string' ? path.join(options.dataDir, PACKAGED_GUARD_ASSET_ROOT) : path.join(DATA_DIR, PACKAGED_GUARD_ASSET_ROOT)
    : typeof options.stateDir === 'string'
      ? path.join(options.stateDir, 'native', 'macos-blackhole-usage-guard')
      : path.join(STATE_DIR, 'native', 'macos-blackhole-usage-guard');
  const buildScript = path.join(root, 'scripts', 'build.sh');
  const sourceFile = path.join(root, 'src', 'main.c');
  // The guard is a macOS-only executable. Windows still needs to be able to
  // inspect the packaged resource set during cross-platform verification, but
  // POSIX executable mode bits are not meaningful there.
  if (!isRegularFile(buildScript, process.platform !== 'win32') || !isRegularFile(sourceFile)) return null;
  return Object.freeze({ buildScript, sourceFile });
}

export type CallAssistantOp = 'install' | 'uninstall';
export type CallAssistantOpState = 'idle' | 'running' | 'success' | 'error';

interface CallAssistantOpStore {
  op: CallAssistantOp | null;
  state: CallAssistantOpState;
  startedAt: number | null;
  finishedAt: number | null;
  error: string | null;
  log: string[];
  runDir: string | null;
  proc?: ChildProcess;
}

// Survive Next.js hot-module reloads by anchoring to the global object.
declare global {
  // eslint-disable-next-line no-var
  var __callAssistantOp: CallAssistantOpStore | undefined;
}

function store(): CallAssistantOpStore {
  if (!global.__callAssistantOp) {
    global.__callAssistantOp = {
      op: null,
      state: 'idle',
      startedAt: null,
      finishedAt: null,
      error: null,
      log: [],
      runDir: null,
    };
  }
  return global.__callAssistantOp;
}

function pushLog(s: CallAssistantOpStore, chunk: string) {
  for (const line of chunk.split(/\r?\n/)) {
    const trimmed = line.trimEnd();
    if (trimmed) s.log.push(trimmed);
  }
  if (s.log.length > MAX_LOG_LINES) s.log.splice(0, s.log.length - MAX_LOG_LINES);
}

function setInstalledFlag(installed: boolean) {
  const current = loadSettings();
  const next = { ...current.installedProducts };
  if (installed) next[CALL_ASSISTANT_PRODUCT_ID] = true;
  else delete next[CALL_ASSISTANT_PRODUCT_ID];
  saveSettings({ ...current, installedProducts: next });
  // The grant is derived from the flag, so re-resolve it immediately instead of
  // waiting for the memo to expire or for Cortex to restart.
  resetCallAssistantGrantCache();
  applyCallAssistantGrant();
}

/** Resolve an executable through the login shell, so Homebrew's PATH applies. */
function resolveBinary(name: string): string | null {
  const probe = spawnSync('bash', ['-lc', `command -v ${name} 2>/dev/null || true`], {
    encoding: 'utf8',
    timeout: PROBE_TIMEOUT_MS,
    env: { ...process.env },
  });
  const resolved = (probe.stdout || '').trim().split(/\r?\n/)[0] || '';
  return resolved.length > 0 ? resolved : null;
}

/** Read-only CoreAudio inventory. `system_profiler` never mutates a device. */
function audioInventory(): string {
  const probe = spawnSync('/usr/sbin/system_profiler', ['SPAudioDataType', '-detailLevel', 'mini'], {
    encoding: 'utf8',
    timeout: PROBE_TIMEOUT_MS,
  });
  return `${probe.stdout || ''}`;
}

let cachedPlan: { plan: CallAssistantDependencyPlan; at: number } | null = null;
const PLAN_CACHE_TTL_MS = 10_000;

/** Cortex ships its own switcher; Homebrew's is only needed where it is missing. */
function bundledAudioSwitchPath(): string | null {
  const candidates = [
    process.env.CORTEX_AUDIO_SWITCH_PATH,
    path.join(process.cwd(), 'native', 'macos-audio-switch', 'build', 'cortex-audio-switch'),
  ];
  return candidates.find((candidate) => !!candidate && fs.existsSync(candidate)) ?? null;
}

/**
 * Probe the host and build the dependency plan. Cached briefly because the Store
 * card polls status while an operation runs and `system_profiler` is not free.
 */
export function callAssistantDependencyPlan(options: { fresh?: boolean } = {}): CallAssistantDependencyPlan {
  const now = Date.now();
  if (!options.fresh && cachedPlan && now - cachedPlan.at < PLAN_CACHE_TTL_MS) return cachedPlan.plan;
  const plan = process.platform === 'darwin'
    ? planCallAssistantDependencies({
      platform: process.platform,
      audioInventory: audioInventory(),
      homebrewPath: resolveBinary('brew'),
      switchAudioSourcePath: resolveBinary('SwitchAudioSource') ?? bundledAudioSwitchPath(),
    })
    : planCallAssistantDependencies({
      platform: process.platform,
      audioInventory: '',
      homebrewPath: null,
      switchAudioSourcePath: null,
      ...windowsDependencyProbe(),
    });
  cachedPlan = { plan, at: now };
  return plan;
}

// Ordered phases. Each marker is a substring the script prints; the furthest
// marker seen in the log drives a real, monotonic progress percentage.
type Phase = { match: string; progress: number; label: string };

const INSTALL_PHASES: Phase[] = [
  { match: '[Cortex] Checking call audio dependencies', progress: 8, label: 'Checking dependencies' },
  { match: '[Cortex] Fetching', progress: 20, label: 'Downloading drivers' },
  { match: '[Cortex] Installing SwitchAudioSource', progress: 45, label: 'Installing SwitchAudioSource' },
  { match: '[Cortex] Requesting administrator approval', progress: 60, label: 'Waiting for approval' },
  { match: '[Cortex] Reloading CoreAudio', progress: 80, label: 'Reloading CoreAudio' },
  { match: '[Cortex] Verifying CoreAudio endpoints', progress: 84, label: 'Verifying endpoints' },
  { match: '[Cortex] Building the BlackHole contention guard', progress: 90, label: 'Building the audio guard' },
  { match: '[Cortex] Call audio dependencies are ready', progress: 95, label: 'Finalizing' },
];

const UNINSTALL_PHASES: Phase[] = [
  { match: '[Cortex] Revoking Call Assistant access', progress: 50, label: 'Revoking access' },
  { match: '[Cortex] Call Assistant removed', progress: 95, label: 'Finalizing' },
];

function computeProgressAndPhase(s: CallAssistantOpStore): { progress: number; phase: string } {
  if (s.state === 'idle') return { progress: 0, phase: 'Idle' };
  if (s.state === 'success') return { progress: 100, phase: s.op === 'uninstall' ? 'Removed' : 'Installed' };

  const phases = s.op === 'uninstall' ? UNINSTALL_PHASES : INSTALL_PHASES;
  const text = s.log.join('\n');
  let progress = 4;
  let phase = 'Starting…';
  for (const ph of phases) {
    if (text.includes(ph.match) && ph.progress >= progress) {
      progress = ph.progress;
      phase = ph.label;
    }
  }
  if (s.state === 'error') return { progress, phase: 'Failed' };
  return { progress: Math.min(progress, 97), phase };
}

export interface CallAssistantOpStatus {
  op: CallAssistantOp | null;
  state: CallAssistantOpState;
  progress: number;
  phase: string;
  startedAt: number | null;
  finishedAt: number | null;
  error: string | null;
  log: string[];
  /** Host dependency report, so the card can show what is missing before install. */
  dependencies: CallAssistantDependencyPlan;
  /** Whether the Electron host must be restarted before calling is enabled. */
  restartRequired: boolean;
  /** Explicit user-facing action or limitation for an install result. */
  restartMessage: string | null;
  /** Persisted Windows reboot proof, independent of the Cortex process lifetime. */
  windowsReboot: WindowsCallAudioRebootStatus;
  machineRestartRequired: boolean;
}

export function callAssistantRestartNotice(input: {
  op: CallAssistantOp | null;
  state: CallAssistantOpState;
  platform?: NodeJS.Platform;
  nodeEnv?: string;
  machineRestartRequired?: boolean;
}): { required: boolean; message: string | null } {
  if (input.op !== 'install' || input.state !== 'success') {
    return { required: false, message: null };
  }
  const platform = input.platform || process.platform;
  const nodeEnv = input.nodeEnv || process.env.NODE_ENV;
  if (platform === 'win32' && nodeEnv === 'production') {
    return {
      required: false,
      message: `${input.machineRestartRequired ? 'Restart Windows before using the installed audio drivers. ' : ''}Windows audio prerequisites are installed, but packaged Windows calling remains disabled until the signed Phone Link audio route is certified.`,
    };
  }
  if (platform === 'win32') {
    return {
      required: true,
      message: input.machineRestartRequired
        ? 'Call Assistant installed. Restart Windows, then open Cortex before using automatic Windows Phone Link calling.'
        : 'Call Assistant installed. Restart Cortex before using automatic Windows Phone Link calling.',
    };
  }
  return {
    required: true,
    message: 'Call Assistant installed. Restart Cortex before using calling.',
  };
}

export function getCallAssistantOpStatus(options: { recheckReboot?: boolean } = {}): CallAssistantOpStatus {
  const s = store();
  const { progress, phase } = computeProgressAndPhase(s);
  const windowsReboot = getWindowsCallAudioRebootStatus({ installed: callAssistantInstalled(), fresh: options.recheckReboot });
  const restart = callAssistantRestartNotice({ op: s.op, state: s.state, machineRestartRequired: windowsReboot.required });
  return {
    op: s.op,
    state: s.state,
    progress,
    phase,
    startedAt: s.startedAt,
    finishedAt: s.finishedAt,
    error: s.error,
    log: s.log.slice(-40),
    dependencies: callAssistantDependencyPlan(),
    restartRequired: restart.required,
    restartMessage: restart.message,
    windowsReboot,
    machineRestartRequired: windowsReboot.required,
  };
}

function failFast(op: CallAssistantOp, message: string): { ok: false; error: string; state: 'error' } {
  const s = store();
  const now = Date.now();
  s.op = op;
  s.state = 'error';
  s.startedAt = now;
  s.finishedAt = now;
  s.error = message;
  s.log = [`[Cortex] ${message}`];
  s.proc = undefined;
  appendInstallLog(CALL_ASSISTANT_PRODUCT_ID, op, `preflight failed: ${message}`);
  return { ok: false, error: message, state: 'error' };
}

function completeOp(
  op: CallAssistantOp,
  onSuccess: () => void,
): { ok: boolean; error?: string; state: CallAssistantOpState } {
  const s = store();
  if (s.state === 'running') return { ok: true, state: 'running' };
  const now = Date.now();
  s.op = op;
  s.state = 'running';
  s.startedAt = now;
  s.finishedAt = null;
  s.error = null;
  s.log = [];
  appendInstallLog(CALL_ASSISTANT_PRODUCT_ID, op, 'started');
  try {
    onSuccess();
    s.state = 'success';
    s.finishedAt = Date.now();
    s.log = [`[Cortex] Call Assistant ${op} completed.`];
    appendInstallLog(CALL_ASSISTANT_PRODUCT_ID, op, 'succeeded');
    return { ok: true, state: 'success' };
  } catch (error) {
    s.state = 'error';
    s.finishedAt = Date.now();
    s.error = error instanceof Error ? error.message : `Could not complete ${op}`;
    s.log = [`[Cortex] ${s.error}`];
    appendInstallLog(CALL_ASSISTANT_PRODUCT_ID, op, `failed: ${s.error}`);
    return { ok: false, error: s.error, state: 'error' };
  }
}

function runOp(
  op: CallAssistantOp,
  command: CallAssistantCommand,
  onSuccess: () => void,
): { ok: boolean; error?: string; state: CallAssistantOpState } {
  const s = store();
  if (s.state === 'running') return { ok: true, state: 'running' };

  s.op = op;
  s.state = 'running';
  s.startedAt = Date.now();
  s.finishedAt = null;
  s.error = null;
  s.log = [];

  appendInstallLog(CALL_ASSISTANT_PRODUCT_ID, op, 'started');

  const child = spawn(command.command, command.args, {
    cwd: command.cwd || STATE_DIR,
    env: { ...process.env },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: process.platform === 'win32',
  });
  s.proc = child;

  child.stdout?.on('data', (d) => {
    const text = d.toString();
    pushLog(s, text);
    appendInstallLogOutput(CALL_ASSISTANT_PRODUCT_ID, op, 'stdout', text);
  });
  child.stderr?.on('data', (d) => {
    const text = d.toString();
    pushLog(s, text);
    appendInstallLogOutput(CALL_ASSISTANT_PRODUCT_ID, op, 'stderr', text);
  });

  child.on('error', (err) => {
    s.state = 'error';
    s.error = err.message;
    s.finishedAt = Date.now();
    s.proc = undefined;
    cleanupRunDir(s);
    appendInstallLog(CALL_ASSISTANT_PRODUCT_ID, op, `failed to start: ${err.message}`);
  });

  child.on('close', (code) => {
    s.proc = undefined;
    s.finishedAt = Date.now();
    cleanupRunDir(s);
    // The host changed, so never answer a later status poll from the stale plan.
    cachedPlan = null;
    if (code === 0) {
      try {
        onSuccess();
        s.state = 'success';
        appendInstallLog(CALL_ASSISTANT_PRODUCT_ID, op, 'succeeded');
      } catch (e) {
        s.state = 'error';
        s.error = e instanceof Error ? e.message : `Failed to record ${op}`;
        appendInstallLog(CALL_ASSISTANT_PRODUCT_ID, op, `succeeded but failed to record: ${s.error}`);
      }
    } else {
      s.state = 'error';
      s.error = s.error || `${op === 'uninstall' ? 'Uninstaller' : 'Installer'} exited with code ${code}`;
      appendInstallLog(CALL_ASSISTANT_PRODUCT_ID, op, `failed: exited with code ${code}`);
    }
  });

  return { ok: true, state: 'running' };
}

function cleanupRunDir(s: CallAssistantOpStore): void {
  if (!s.runDir) return;
  try { fs.rmSync(s.runDir, { recursive: true, force: true }); } catch {}
  s.runDir = null;
}

function shellQuote(value: string): string {
  return `'${value.split("'").join("'\\''")}'`;
}

function appleScriptQuote(value: string): string {
  return `"${value.split('\\').join('\\\\').split('"').join('\\"')}"`;
}

/**
 * The only code that runs as root. Each line of `packages.txt` is one
 * Homebrew-verified `.pkg` path; the helper installs exactly those and reloads
 * CoreAudio so the new HAL plug-ins appear. It reads no argument, no
 * environment value, and nothing off the network.
 */
export const CALL_ASSISTANT_ELEVATED_HELPER_SCRIPT = [
  '#!/bin/sh',
  'set -eu',
  'DIR=$(/usr/bin/dirname "$0")',
  'while IFS= read -r pkg; do',
  '  [ -n "$pkg" ] || continue',
  '  echo "[Cortex] Installing $pkg"',
  '  /usr/sbin/installer -pkg "$pkg" -target /',
  'done < "$DIR/packages.txt"',
  'echo "[Cortex] Reloading CoreAudio."',
  '/usr/bin/killall coreaudiod 2>/dev/null || true',
  '',
].join('\n');

/**
 * Create the private run directory holding the elevated helper. The directory
 * and script are user-owned and 0700, and the script is written by Cortex
 * before any elevation happens — it never interpolates a value produced by the
 * privileged run itself.
 */
function createElevatedHelper(): { runDir: string; scriptPath: string; pkgListPath: string } {
  fs.mkdirSync(CALL_ASSISTANT_RUN_DIR, { recursive: true, mode: 0o700 });
  const runDir = fs.mkdtempSync(path.join(CALL_ASSISTANT_RUN_DIR, 'run-'));
  fs.chmodSync(runDir, 0o700);
  const scriptPath = path.join(runDir, 'install-drivers.sh');
  const pkgListPath = path.join(runDir, 'packages.txt');
  fs.writeFileSync(scriptPath, CALL_ASSISTANT_ELEVATED_HELPER_SCRIPT, { mode: 0o700 });
  fs.chmodSync(scriptPath, 0o700);
  fs.writeFileSync(pkgListPath, '', { mode: 0o600 });
  return { runDir, scriptPath, pkgListPath };
}

/**
 * Verify the exact-one endpoint rule the development launcher enforces.
 *
 * Every failure here must abort the install. This script runs without `set -e`
 * so that each refusal states its own cause, which means a bare
 * `verify_endpoint …` would only print to stderr and let the run continue —
 * observed granting the call gates on a Mac whose CoreAudio had lost
 * `BlackHole 2ch`, so dialing then failed with `automatic_phone_start_failed`.
 * Keep both calls guarded.
 */
function endpointVerificationScript(): string[] {
  return [
    'echo "[Cortex] Verifying CoreAudio endpoints."',
    'verify_endpoint() {',
    '  NAME="$1"',
    '  ATTEMPT=0',
    '  while [ "$ATTEMPT" -lt 15 ]; do',
    '    COUNT=$(/usr/sbin/system_profiler SPAudioDataType -detailLevel mini 2>/dev/null \\',
    '      | /usr/bin/awk -v target="$NAME:" \'{ line=$0; sub(/^[[:space:]]+/, "", line); sub(/[[:space:]]+$/, "", line); if (line == target) c += 1 } END { print c + 0 }\')',
    '    if [ "$COUNT" = "1" ]; then return 0; fi',
    '    if [ "$COUNT" -gt 1 ] 2>/dev/null; then',
    '      echo "[Cortex] CoreAudio exposes $COUNT devices named \\"$NAME\\". Remove the duplicates so exactly one remains." >&2',
    '      return 1',
    '    fi',
    '    ATTEMPT=$((ATTEMPT + 1))',
    '    sleep 1',
    '  done',
    // A driver bundle can be removed while CoreAudio still advertises its
    // device until coreaudiod reloads, so the plan can legitimately believe an
    // endpoint is present and only this post-reload check sees the truth. Run
    // Install again first: the fresh plan then knows to reinstall the driver.
    '  echo "[Cortex] CoreAudio never exposed \\"$NAME\\" after installation. Run Install again to reinstall its driver, or restart the Mac if it persists." >&2',
    '  return 1',
    '}',
    'verify_endpoint "BlackHole 2ch" || exit 1',
    'verify_endpoint "BlackHole 16ch" || exit 1',
    'if ! command -v SwitchAudioSource >/dev/null 2>&1; then',
    '  echo "[Cortex] SwitchAudioSource is still unavailable on PATH." >&2',
    '  exit 1',
    'fi',
  ];
}

export interface CallAssistantElevatedHelper {
  runDir: string;
  scriptPath: string;
  pkgListPath: string;
}

/**
 * Build the install script. Pure so the exact shell text — the riskiest part of
 * this installer — can be syntax-checked and inspected by the verifier.
 */
export interface CallAssistantGuardBuild {
  /** Checked-out development or signed packaged guard build script. */
  buildScript: string;
  outDir: string;
  /** Where the script records the built executable path for the Node side. */
  pathFile: string;
}

export function callAssistantInstallScript(input: {
  casks: readonly ('blackhole-2ch' | 'blackhole-16ch')[];
  needsSwitchAudio: boolean;
  helper: CallAssistantElevatedHelper | null;
  guard: CallAssistantGuardBuild | null;
}): string {
  const { casks, needsSwitchAudio, helper, guard } = input;
  const lines: string[] = [
    'set -o pipefail',
    'echo "[Cortex] Checking call audio dependencies."',
  ];

  if (needsSwitchAudio) {
    lines.push(
      'echo "[Cortex] Installing SwitchAudioSource."',
      `brew install ${CALL_ASSISTANT_BREW_FORMULA}`,
    );
  }

  if (helper) {
    lines.push(`: > ${shellQuote(helper.pkgListPath)}`);
    for (const cask of casks) {
      const name = CALL_ASSISTANT_BREW_CASKS[cask];
      lines.push(
        `echo "[Cortex] Fetching ${name}."`,
        // Homebrew downloads and checksum-verifies the upstream package. Cortex
        // installs only what landed in Homebrew's own verified cache.
        `brew fetch --cask ${shellQuote(name)}`,
        `PKG=$(brew --cache --cask ${shellQuote(name)})`,
        'if [ ! -f "$PKG" ]; then',
        `  echo "[Cortex] Homebrew did not produce a verified package for ${name}." >&2`,
        '  exit 1',
        'fi',
        'case "$PKG" in',
        '  *.pkg) ;;',
        `  *) echo "[Cortex] The ${name} download is not an installer package. Update Homebrew and retry." >&2; exit 1 ;;`,
        'esac',
        `printf '%s\\n' "$PKG" >> ${shellQuote(helper.pkgListPath)}`,
      );
    }
    lines.push(
      'echo "[Cortex] Requesting administrator approval."',
      // macOS collects the administrator password in its own dialog. The helper
      // script is fixed on disk before this call, so nothing the elevated run
      // sees comes from an untrusted source.
      `osascript -e ${shellQuote(
        `do shell script "/bin/sh " & quoted form of ${appleScriptQuote(helper.scriptPath)}`
        + ' with administrator privileges'
        + ' with prompt "Cortex needs your administrator password to install the macOS call audio drivers."',
      )}`,
    );
  }

  lines.push(...endpointVerificationScript());

  if (guard) {
    // The read-only CoreAudio contention guard Electron main executes before a
    // call. Without it the dual-BlackHole route cannot prove the endpoints are
    // free, so the dial preflight fails. Built from this checkout's source, the
    // same way the development launcher builds it. In a packaged app the
    // source lives under the signed standalone resource root, never mutable
    // user state.
    lines.push(
      'echo "[Cortex] Building the BlackHole contention guard."',
      `GUARD=$(${shellQuote(guard.buildScript)} ${shellQuote(guard.outDir)})`,
      'if [ ! -x "$GUARD" ] || [ -L "$GUARD" ]; then',
      '  echo "[Cortex] The read-only BlackHole usage guard could not be built. Install the Xcode command line tools, then retry." >&2',
      '  exit 1',
      'fi',
      `printf '%s\\n' "$GUARD" > ${shellQuote(guard.pathFile)}`,
    );
  }

  lines.push(
    'echo "[Cortex] Call audio dependencies are ready."',
    'echo "[Cortex] Restart Cortex to finish enabling calling: the call gates are read once at startup."',
  );
  return lines.join('\n');
}

export function startCallAssistantInstall(): { ok: boolean; error?: string; state: CallAssistantOpState } {
  const current = store();
  if (current.state === 'running') return { ok: true, state: 'running' };

  const plan = callAssistantDependencyPlan({ fresh: true });
  const blocked = callAssistantPlanBlockError(plan);
  if (blocked) return failFast('install', blocked);

  if (process.platform === 'win32') {
    if (plan.install.length === 0) {
      return completeOp('install', () => {
        recordWindowsCallAudioSetup({ bootAtSetup: readWindowsBootTime({ fresh: true }) });
        setInstalledFlag(true);
      });
    }
    try {
      const command = windowsCallAssistantCommand();
      const bootAtSetup = readWindowsBootTime({ fresh: true });
      // Preserve reboot evidence even if one vendor succeeds and a later phase fails.
      recordWindowsCallAudioSetup({ bootAtSetup, force: true });
      return runOp(
        'install',
        command,
        () => {
          assertWindowsDependenciesReady();
          setInstalledFlag(true);
        },
      );
    } catch (error) {
      return failFast(
        'install',
        error instanceof Error ? error.message : 'Could not prepare the Windows Call Assistant setup.',
      );
    }
  }

  const casks = plan.install.filter(
    (id): id is 'blackhole-2ch' | 'blackhole-16ch' => id === 'blackhole-2ch' || id === 'blackhole-16ch',
  );
  const needsSwitchAudio = plan.install.includes('switchaudio-osx');

  let helper: CallAssistantElevatedHelper | null = null;
  if (casks.length > 0) {
    try {
      helper = createElevatedHelper();
    } catch (error) {
      return failFast(
        'install',
        error instanceof Error
          ? `Could not stage the driver installation: ${error.message}`
          : 'Could not stage the driver installation.',
      );
    }
  }
  current.runDir = helper?.runDir || null;

  const guardSource = resolveCallAssistantGuardBuildSource();
  if (!guardSource) {
    return failFast(
      'install',
      process.env.NODE_ENV === 'production'
        ? 'The signed BlackHole usage guard source is unavailable in this Cortex installation.'
        : 'The BlackHole usage guard source is missing from this Cortex installation.',
    );
  }
  const guard: CallAssistantGuardBuild = {
    buildScript: guardSource.buildScript,
    outDir: path.join(STATE_DIR, '.cortex-run', 'local-concierge-native'),
    pathFile: path.join(CALL_ASSISTANT_RUN_DIR, 'guard-path.txt'),
  };
  try {
    fs.mkdirSync(CALL_ASSISTANT_RUN_DIR, { recursive: true, mode: 0o700 });
    fs.rmSync(guard.pathFile, { force: true });
  } catch (error) {
    return failFast(
      'install',
      error instanceof Error
        ? `Could not prepare the guard build directory: ${error.message}`
        : 'Could not prepare the guard build directory.',
    );
  }

  return runOp(
    'install',
    {
      command: 'bash',
      args: ['-lc', callAssistantInstallScript({ casks, needsSwitchAudio, helper, guard })],
      cwd: STATE_DIR,
    },
    () => {
      recordGuardPath(guard.pathFile);
      setInstalledFlag(true);
    },
  );
}

/**
 * Persist the guard the install just built, so both grant appliers can export
 * its path. A missing or unreadable file leaves the recorded path null rather
 * than guessing — the dial preflight then fails closed instead of executing
 * something unverified.
 */
function recordGuardPath(pathFile: string): void {
  let guardPath: string | null = null;
  try {
    const recorded = fs.readFileSync(pathFile, 'utf8').trim();
    if (recorded.length > 0 && path.isAbsolute(recorded) && fs.lstatSync(recorded).isFile()) {
      guardPath = recorded;
    }
  } catch {
    guardPath = null;
  }
  writeCallAssistantRunState({ blackHoleUsageGuardPath: guardPath });
}

export function startCallAssistantUninstall(): { ok: boolean; error?: string; state: CallAssistantOpState } {
  // The audio drivers are shared system resources that other apps may depend
  // on, so uninstall never removes them. It revokes the granted Local
  // Concierge flags, which is what actually turns the capability and its MCP
  // off.
  if (process.platform === 'win32') {
    return completeOp('uninstall', () => setInstalledFlag(false));
  }
  const inner = [
    'echo "[Cortex] Revoking Call Assistant access."',
    'echo "[Cortex] The BlackHole drivers and SwitchAudioSource stay installed; remove them with Homebrew if you no longer need them."',
    'echo "[Cortex] Call Assistant removed."',
  ].join('\n');
  return runOp(
    'uninstall',
    { command: 'bash', args: ['-lc', inner], cwd: STATE_DIR },
    () => setInstalledFlag(false),
  );
}
