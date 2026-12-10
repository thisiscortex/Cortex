import { execFileSync, spawn, type ChildProcess } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { loadSettings, saveSettings } from './settings';
import { checkCallbotUpdate, installedSelectedCallbotVersion } from './callbot-updates';
import { CALLBOT_PRODUCT_ID } from './appstore';
import { appendInstallLog, appendInstallLogOutput } from './install-log';
import { builderPublishChannel, ownBuildOptIn, type BuilderPublishChannel } from './builder/product-channel';
import { bundledReleaseFile } from './builder/process';
import {
  builderCallbotAppPath,
  callbotConfigPaths,
  CALLBOT_APP_PATH,
  installedCallbotApp,
  selectedCallbotApp,
} from './callbot-config';
import {
  callbotWindowsExe,
  installCallbotWindows,
  uninstallCallbotWindows,
  windowsCallbotSupported,
} from './callbot-windows';

const OFFICIAL_CALLBOT_DIST_REPO = 'thisiscortex/callbot-dist';
const OFFICIAL_CALLBOT_APP_NAME = 'CallBot';
const OFFICIAL_CALLBOT_BUNDLE_ID = 'com.agentsmarketcap.callbot';

const MAX_LOG_LINES = 200;

export type CallbotOp = 'install' | 'update' | 'uninstall';
export type CallbotOpState = 'idle' | 'running' | 'success' | 'error';

interface CallbotOpStore {
  op: CallbotOp | null;
  state: CallbotOpState;
  startedAt: number | null;
  finishedAt: number | null;
  error: string | null;
  log: string[];
  proc?: ChildProcess;
}

// Survive Next.js hot-module reloads by anchoring to the global object.
declare global {
  // eslint-disable-next-line no-var
  var __callbotOp: CallbotOpStore | undefined;
}

function store(): CallbotOpStore {
  if (!global.__callbotOp) {
    global.__callbotOp = {
      op: null,
      state: 'idle',
      startedAt: null,
      finishedAt: null,
      error: null,
      log: [],
    };
  }
  return global.__callbotOp;
}

function pushLog(s: CallbotOpStore, chunk: string) {
  for (const line of chunk.split(/\r?\n/)) {
    const trimmed = line.trimEnd();
    if (trimmed) s.log.push(trimmed);
  }
  if (s.log.length > MAX_LOG_LINES) s.log.splice(0, s.log.length - MAX_LOG_LINES);
}

function setInstalledFlag(installed: boolean) {
  const current = loadSettings();
  if ((current.installedProducts[CALLBOT_PRODUCT_ID] === true) === installed) return;
  const next = { ...current.installedProducts };
  if (installed) next[CALLBOT_PRODUCT_ID] = true;
  else delete next[CALLBOT_PRODUCT_ID];
  saveSettings({ ...current, installedProducts: next });
}

// Ordered phases per operation. Each marker is a substring the scripts print; the
// furthest marker seen in the log drives a real, monotonic progress percentage.
type Phase = { match: string; progress: number; label: string };

const INSTALL_PHASES: Phase[] = [
  { match: 'Requesting administrator access', progress: 5, label: 'Requesting admin access' },
  { match: 'Resolving verified release', progress: 12, label: 'Resolving release' },
  { match: 'Downloading release manifest', progress: 20, label: 'Downloading manifest' },
  { match: 'Downloading prebuilt CallBot', progress: 40, label: 'Downloading prebuilt app' },
  { match: 'Verifying release', progress: 62, label: 'Verifying release' },
  { match: 'Installing prebuilt WA Audio Bridge driver', progress: 76, label: 'Installing audio driver' },
  { match: 'Installing prebuilt CallBot.app', progress: 88, label: 'Installing to Applications' },
  { match: 'Installing VB-CABLE audio driver', progress: 70, label: 'Installing VB-CABLE driver' },
  { match: 'Running CallBot installer', progress: 82, label: 'Installing CallBot' },
  { match: 'CallBot installation complete', progress: 96, label: 'Finalizing' },
];

const UNINSTALL_PHASES: Phase[] = [
  { match: 'Requesting administrator access', progress: 6, label: 'Requesting admin access' },
  { match: 'Quitting Callbot', progress: 18, label: 'Quitting app' },
  { match: 'Removing the selected development bundle', progress: 55, label: 'Removing app bundle' },
  { match: 'Removing the official CallBot application', progress: 55, label: 'Removing app bundle' },
  { match: 'Removing the prebuilt WA Audio Bridge driver', progress: 82, label: 'Removing audio driver' },
  { match: 'Callbot removed', progress: 97, label: 'Finalizing' },
];

function computeProgressAndPhase(s: CallbotOpStore): { progress: number; phase: string } {
  if (s.state === 'idle') return { progress: 0, phase: 'Idle' };
  if (s.state === 'success') return { progress: 100, phase: s.op === 'uninstall' ? 'Removed' : s.op === 'update' ? 'Updated' : 'Installed' };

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
  // Freeze at the failure point on error; otherwise hold just below 100 until close.
  if (s.state === 'error') return { progress, phase: 'Failed' };
  return { progress: Math.min(progress, 97), phase };
}

export interface CallbotOpStatus {
  op: CallbotOp | null;
  state: CallbotOpState;
  progress: number;
  phase: string;
  startedAt: number | null;
  finishedAt: number | null;
  error: string | null;
  log: string[];
  /** Filesystem-backed installation state; also reconciles a stale settings flag. */
  installed: boolean;
  /** The exact public Builder release a new install would use, or null when
   *  the explicit per-target opt-in/ownership/tag checks do not pass. */
  builderChannel: BuilderPublishChannel | null;
  /** Whether this Mac can run Callbot at all, so the store can say so before
   *  the user starts an install that cannot succeed. */
  systemRequirement: CallbotSystemRequirement;
}

export interface CallbotSystemRequirement {
  ok: boolean;
  /** Minimum macOS version, as a display string; empty when this OS is not
   *  supported at all, so the store says so instead of naming a macOS version. */
  minimum: string;
  /** This machine's macOS version, or null when it could not be read (or on Windows). */
  current: string | null;
  /** User-facing explanation, present only when `ok` is false. */
  reason: string | null;
  /** An action the store can offer to clear this specific blocker. A macOS that
   *  is simply too old has none — nothing the store does can fix it. */
  remedy: 'install-xcode' | null;
}

// Call audio capture builds on the CoreAudio process-tap APIs
// (AudioHardware{Create,Destroy}ProcessTap), which Apple added in macOS 14.2.
// Below that the installer cannot even compile its audio helper, so the install
// is refused up front rather than failing several minutes in with a compiler
// error the user has no way to act on.
export const CALLBOT_MIN_MACOS = '14.2';

function macosProductVersion(): string | null {
  if (process.platform !== 'darwin') return null;
  try {
    const out = execFileSync('sw_vers', ['-productVersion'], { encoding: 'utf8' }).trim();
    return /^\d+(\.\d+)*$/.test(out) ? out : null;
  } catch {
    return null;
  }
}

function versionAtLeast(current: string, minimum: string): boolean {
  const c = current.split('.').map((p) => Number.parseInt(p, 10) || 0);
  const m = minimum.split('.').map((p) => Number.parseInt(p, 10) || 0);
  for (let i = 0; i < Math.max(c.length, m.length); i += 1) {
    const ci = c[i] ?? 0;
    const mi = m[i] ?? 0;
    if (ci > mi) return true;
    if (ci < mi) return false;
  }
  return true;
}

// The WA Audio Bridge driver is built with xcodebuild, which a Command Line
// Tools instance does not ship — `xcode-select -p` then points at
// /Library/Developer/CommandLineTools and the build dies with "tool 'xcodebuild'
// requires Xcode". Checking for the binary inside the active developer
// directory is exact and costs one stat, where running xcodebuild costs a spawn.
export function xcodeBuildAvailable(): boolean {
  if (process.platform !== 'darwin') return false;
  try {
    const developerDir = execFileSync('xcode-select', ['-p'], {
      encoding: 'utf8',
      timeout: 5000,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (!developerDir) return false;
    return fs.existsSync(path.join(developerDir, 'usr', 'bin', 'xcodebuild'));
  } catch {
    // No developer directory selected at all: xcodebuild cannot run either.
    return false;
  }
}

export function callbotSystemRequirement(): CallbotSystemRequirement {
  const minimum = CALLBOT_MIN_MACOS;
  if (process.platform === 'win32') {
    // The Windows release is a prebuilt x64 installer: no build tools needed.
    return windowsCallbotSupported()
      ? { ok: true, minimum: '', current: null, reason: null, remedy: null }
      : { ok: false, minimum: '', current: null, reason: `Callbot for Windows needs an x64 or Arm64 PC; this one is ${process.arch}.`, remedy: null };
  }
  if (process.platform !== 'darwin') {
    return { ok: false, minimum: '', current: null, reason: 'Callbot runs on macOS and Windows only.', remedy: null };
  }

  const current = macosProductVersion();
  // An unreadable version is not proof of an old Mac. Let the install proceed
  // and let the installer's own check be the authority, rather than blocking a
  // machine that may well be fine.
  if (current && !versionAtLeast(current, minimum)) {
    return {
      ok: false,
      minimum,
      current,
      reason: `Callbot needs macOS ${minimum} or newer; this Mac runs ${current}. `
        + 'Call audio capture uses CoreAudio process taps, which Apple added in macOS '
        + `${minimum}.`,
      remedy: null,
    };
  }

  return { ok: true, minimum, current, reason: null, remedy: null };
}

export function getCallbotOpStatus(): CallbotOpStatus {
  const s = store();
  const installed = installedCallbotApp() !== null;
  setInstalledFlag(installed);
  if ((s.op === 'install' || s.op === 'update') && s.state === 'success' && !installed) {
    s.state = 'error';
    s.error = 'Callbot installation did not produce an application bundle. Install it again from the App Store.';
  }
  const { progress, phase } = computeProgressAndPhase(s);
  return {
    op: s.op,
    state: s.state,
    progress,
    phase,
    startedAt: s.startedAt,
    finishedAt: s.finishedAt,
    error: s.error,
    log: s.log.slice(-40),
    builderChannel: builderPublishChannel(CALLBOT_PRODUCT_ID),
    systemRequirement: callbotSystemRequirement(),
    installed,
  };
}

// Wraps an inner shell command with the sudo-askpass elevation preamble: it points
// SUDO_ASKPASS at a helper that shows a native macOS auth dialog and pre-authorizes
// once with `sudo -A -v` to cache the credential, keeping it warm for the duration.
//
// Cortex's bundled release installer later makes plain `sudo` calls with no
// `-A` flag. There is no controlling tty in this spawned process, so a bare
// `sudo` refuses to reuse the cached credential. Shimming `sudo` on PATH to
// always add `-A` lets those fixed install/uninstall steps use the single
// native authorization dialog without passing a password through arguments,
// environment, or logs.
function buildElevatedScript(actionLabel: string, inner: string): { script: string; askpass: string; cleanup: () => void } {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-callbot-'));
  const askpass = path.join(workDir, 'askpass.sh');
  fs.writeFileSync(
    askpass,
    [
      '#!/bin/bash',
      // Native password dialog. The typed value is hidden and goes straight to
      // sudo via this program's stdout — it is never written to our logs.
      "/usr/bin/osascript \\",
      `  -e 'display dialog "Cortex needs administrator access to ${actionLabel} the Callbot audio driver (CoreAudio HAL)." with title "Callbot" default answer "" with hidden answer with icon caution' \\`,
      "  -e 'text returned of result'",
      '',
    ].join('\n'),
    { mode: 0o700 },
  );

  const shimDir = path.join(workDir, 'bin');
  fs.mkdirSync(shimDir);
  fs.writeFileSync(
    path.join(shimDir, 'sudo'),
    ['#!/bin/bash', 'exec /usr/bin/sudo -A "$@"', ''].join('\n'),
    { mode: 0o700 },
  );

  const script = [
    `export PATH=${JSON.stringify(shimDir)}:"$PATH"`,
    `export SUDO_ASKPASS=${JSON.stringify(askpass)}`,
    'set -o pipefail',
    'echo "[Cortex] Requesting administrator access (approve the macOS dialog)."',
    'if ! sudo -A -v; then echo "[Cortex] Administrator authorization was cancelled." >&2; exit 87; fi',
    '( while true; do sudo -n -v >/dev/null 2>&1 || exit; sleep 50; done ) &',
    'CORTEX_SUDO_KEEPALIVE=$!',
    inner,
    'CORTEX_OP_STATUS=$?',
    'kill "$CORTEX_SUDO_KEEPALIVE" >/dev/null 2>&1 || true',
    'exit $CORTEX_OP_STATUS',
  ].join('\n');

  const cleanup = () => { try { fs.rmSync(workDir, { recursive: true, force: true }); } catch { /* ignore */ } };
  return { script, askpass, cleanup };
}

function runOp(
  op: CallbotOp,
  actionLabel: string,
  inner: string,
  env: NodeJS.ProcessEnv,
  onSuccess: () => void,
): { ok: boolean; error?: string; state: CallbotOpState } {
  const s = store();
  if (s.state === 'running') {
    return { ok: true, state: 'running' };
  }

  s.op = op;
  s.state = 'running';
  s.startedAt = Date.now();
  s.finishedAt = null;
  s.error = null;
  s.log = [];

  appendInstallLog(CALLBOT_PRODUCT_ID, op, 'started');

  const { script, askpass, cleanup } = buildElevatedScript(actionLabel, inner);

  const child = spawn('bash', ['-lc', script], {
    cwd: process.env.CORTEX_PROJECT_DIR || process.cwd(),
    env: { ...env, SUDO_ASKPASS: askpass },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  s.proc = child;

  child.stdout?.on('data', (d) => {
    const text = d.toString();
    pushLog(s, text);
    appendInstallLogOutput(CALLBOT_PRODUCT_ID, op, 'stdout', text);
  });
  child.stderr?.on('data', (d) => {
    const text = d.toString();
    pushLog(s, text);
    appendInstallLogOutput(CALLBOT_PRODUCT_ID, op, 'stderr', text);
  });

  child.on('error', (err) => {
    s.state = 'error';
    s.error = err.message;
    s.finishedAt = Date.now();
    s.proc = undefined;
    cleanup();
    appendInstallLog(CALLBOT_PRODUCT_ID, op, `failed to start: ${err.message}`);
  });

  child.on('close', (code) => {
    s.proc = undefined;
    s.finishedAt = Date.now();
    cleanup();
    if (code === 0) {
      try {
        onSuccess();
        s.state = 'success';
        appendInstallLog(CALLBOT_PRODUCT_ID, op, 'succeeded');
      } catch (e) {
        s.state = 'error';
        s.error = e instanceof Error ? e.message : `Failed to record ${op}`;
        appendInstallLog(CALLBOT_PRODUCT_ID, op, `succeeded but failed to record: ${s.error}`);
      }
    } else if (code === 87) {
      s.state = 'error';
      s.error = 'Administrator access was required but the macOS auth dialog was cancelled.';
      appendInstallLog(CALLBOT_PRODUCT_ID, op, 'failed: administrator authorization cancelled');
    } else {
      s.state = 'error';
      s.error = s.error || `${op === 'uninstall' ? 'Uninstaller' : 'Installer'} exited with code ${code}`;
      appendInstallLog(CALLBOT_PRODUCT_ID, op, `failed: exited with code ${code}`);
    }
  });

  return { ok: true, state: 'running' };
}

// Windows counterpart of runOp: the work is an in-process task (download,
// verify, run the NSIS installer) rather than an elevated bash script, but it
// reports into the same store so progress polling and the UI are unchanged.
function runTask(
  op: CallbotOp,
  task: (log: (line: string) => void) => Promise<void>,
  onSuccess: () => void,
): { ok: boolean; error?: string; state: CallbotOpState } {
  const s = store();
  if (s.state === 'running') return { ok: true, state: 'running' };

  s.op = op;
  s.state = 'running';
  s.startedAt = Date.now();
  s.finishedAt = null;
  s.error = null;
  s.log = [];
  appendInstallLog(CALLBOT_PRODUCT_ID, op, 'started');

  const log = (line: string) => {
    pushLog(s, line);
    appendInstallLogOutput(CALLBOT_PRODUCT_ID, op, 'stdout', `${line}\n`);
  };
  void task(log)
    .then(() => {
      onSuccess();
      s.state = 'success';
      appendInstallLog(CALLBOT_PRODUCT_ID, op, 'succeeded');
    })
    .catch((error: unknown) => {
      s.state = 'error';
      s.error = error instanceof Error ? error.message : String(error);
      pushLog(s, s.error);
      appendInstallLog(CALLBOT_PRODUCT_ID, op, `failed: ${s.error}`);
    })
    .finally(() => { s.finishedAt = Date.now(); });

  return { ok: true, state: 'running' };
}

function startCallbotInstallWindows(op: 'install' | 'update' = 'install', tag?: string): { ok: boolean; error?: string; state: CallbotOpState } {
  // Builder publishes macOS archives only, so an own-build opt-in has nothing
  // to install here; installing the official build instead would be the
  // wrong-artifact fallback the macOS path also refuses.
  if (ownBuildOptIn(CALLBOT_PRODUCT_ID)) {
    const s = store();
    s.op = op;
    s.state = 'error';
    s.startedAt = Date.now();
    s.finishedAt = Date.now();
    s.error = 'Cortex Builder is set to install CallBot from your own build, which is published for macOS only. '
      + 'Turn off "Install CallBot from my own build" in Cortex Builder to install the official Windows release.';
    appendInstallLog(CALLBOT_PRODUCT_ID, op, `own-build channel unavailable on Windows: ${s.error}`);
    return { ok: false, error: s.error, state: 'error' };
  }
  return runTask(
    op,
    (log) => installCallbotWindows(
      { repo: OFFICIAL_CALLBOT_DIST_REPO, appName: OFFICIAL_CALLBOT_APP_NAME, bundleId: OFFICIAL_CALLBOT_BUNDLE_ID, tag },
      log,
    ),
    () => {
      recordInstalledBundle(callbotWindowsExe());
      if (tag && installedSelectedCallbotVersion() !== tag.slice(9)) throw new Error('CallBot update did not install the requested version.');
    },
  );
}

/** Builds the install command for the user's own Builder-published CallBot,
 *  when they explicitly opted into it — see lib/builder/product-channel.ts.
 *  The distribution repository is public (builderPublishChannel refuses a
 *  private one), so no token is needed or used here. */
function ownBuildInstallCommand(): { command: string; appPath: string } | null {
  const channel = builderPublishChannel(CALLBOT_PRODUCT_ID);
  if (!channel) return null;
  const appPath = builderCallbotAppPath(channel.targetId);
  if (!appPath) return null;
  const publicRepo = `${channel.owner}/${channel.repo}`;
  const installer = bundledReleaseFile('callbot-install.sh');
  return {
    // Run Cortex's immutable bundled installer, not a script supplied by the
    // selected repository. The public owner/repo and tag already passed the
    // Builder channel checks; the manifest must additionally prove the
    // collision-safe development bundle identity and exact artifact digest.
    command: `CALLBOT_PUBLIC_REPO=${JSON.stringify(publicRepo)} `
      + `CALLBOT_VERSION=${JSON.stringify(channel.tag)} `
      + `CALLBOT_EXPECTED_APP_NAME=${JSON.stringify('CallBot Development')} `
      + `CALLBOT_EXPECTED_BUNDLE_ID=${JSON.stringify('com.local.callbot.development')} `
      + `CALLBOT_EXPECTED_QUALIFICATION=development `
      + `/bin/bash ${JSON.stringify(installer)}`,
    appPath,
  };
}

function recordInstalledBundle(expectedAppPath: string): void {
  if (!fs.existsSync(expectedAppPath)) {
    throw new Error('The installer exited without installing the expected Callbot application bundle.');
  }
  setInstalledFlag(true);
}

function recordRemovedBundle(expectedAppPath: string): void {
  if (fs.existsSync(expectedAppPath)) {
    throw new Error('The uninstaller exited without removing the selected Callbot application bundle.');
  }
  setInstalledFlag(false);
}

export async function startCallbotInstall(op: 'install' | 'update' = 'install'): Promise<{ ok: boolean; error?: string; state: CallbotOpState }> {
  if (store().state === 'running') return { ok: true, state: 'running' };
  let tag: string | undefined;
  if (op === 'update') {
    try {
      const update = await checkCallbotUpdate(true);
      if (!update.installed || !update.installedVersion) throw new Error('Install CallBot before updating; the installed version could not be read.');
      if (!update.updateAvailable) {
        if (store().state === 'running') return { ok: true, state: 'running' };
        Object.assign(store(), { op: 'update', state: 'success', startedAt: Date.now(), finishedAt: Date.now(), error: null, log: ['CallBot is already up to date.'] });
        return { ok: true, state: 'success' };
      }
      tag = `callbot-v${update.availableVersion}`;
    } catch (error) {
      return { ok: false, state: 'error', error: error instanceof Error ? error.message : String(error) };
    }
  }
  // The store disables the button for an unsupported Mac, but the endpoint is
  // reachable on its own, so the supported OS check also runs here.
  const requirement = callbotSystemRequirement();
  if (!requirement.ok) {
    const s = store();
    s.op = op;
    s.state = 'error';
    s.startedAt = Date.now();
    s.finishedAt = Date.now();
    s.error = requirement.reason || `Callbot needs macOS ${requirement.minimum} or newer.`;
    appendInstallLog(CALLBOT_PRODUCT_ID, op, `blocked: ${s.error}`);
    return { ok: false, error: s.error, state: 'error' };
  }

  if (process.platform === 'win32') return startCallbotInstallWindows(op, tag);

  const ownBuild = ownBuildInstallCommand();
  if (ownBuild) {
    return runOp(
      op,
      op,
      ownBuild.command,
      {
        ...process.env,
        CALLBOT_VERSION: tag || '',
        CALLBOT_NODE_BIN: process.execPath,
        ELECTRON_RUN_AS_NODE: '1',
      },
      () => {
        recordInstalledBundle(ownBuild.appPath);
        if (tag && installedSelectedCallbotVersion() !== tag.slice(9)) throw new Error('CallBot update did not install the requested version.');
      },
    );
  }

  // Opted into your own build, but the channel does not resolve. Falling back
  // to the official build here would quietly install a different application
  // than the one that was asked for, so stop and say why instead.
  if (ownBuildOptIn(CALLBOT_PRODUCT_ID)) {
    const s = store();
    s.op = op;
    s.state = 'error';
    s.startedAt = Date.now();
    s.finishedAt = Date.now();
    s.error = 'Cortex Builder is set to install CallBot from your own build, but that build is not '
      + 'publishable right now. Open Cortex Builder, make sure it is connected to GitHub and its '
      + 'public distribution repository, and publish a release before installing.';
    appendInstallLog(CALLBOT_PRODUCT_ID, op, `own-build channel unavailable: ${s.error}`);
    return { ok: false, error: s.error, state: 'error' };
  }

  const installer = bundledReleaseFile('callbot-install.sh');
  const inner = `CALLBOT_PUBLIC_REPO=${JSON.stringify(OFFICIAL_CALLBOT_DIST_REPO)} `
    + `CALLBOT_EXPECTED_APP_NAME=${JSON.stringify(OFFICIAL_CALLBOT_APP_NAME)} `
    + `CALLBOT_EXPECTED_BUNDLE_ID=${JSON.stringify(OFFICIAL_CALLBOT_BUNDLE_ID)} `
    + `CALLBOT_EXPECTED_QUALIFICATION=prebuilt `
    + `/bin/bash ${JSON.stringify(installer)}`;
  return runOp(
    op,
    op,
    inner,
    {
      ...process.env,
      CALLBOT_VERSION: tag || '',
      CALLBOT_NODE_BIN: process.execPath,
      ELECTRON_RUN_AS_NODE: '1',
    },
    () => {
      recordInstalledBundle(CALLBOT_APP_PATH);
      if (tag && installedSelectedCallbotVersion() !== tag.slice(9)) throw new Error('CallBot update did not install the requested version.');
    },
  );
}

export function startCallbotUninstall(): { ok: boolean; error?: string; state: CallbotOpState } {
  if (process.platform === 'win32') {
    return runTask('uninstall', uninstallCallbotWindows, () => recordRemovedBundle(callbotWindowsExe()));
  }

  const selectedApp = selectedCallbotApp();
  const { dataDir } = callbotConfigPaths();

  // A Builder release is a self-contained development bundle with its own
  // Electron userData directory. It shares the prebuilt HAL driver with the
  // official app, so remove that driver only when no official bundle remains.
  // A separate source checkout is user-owned and never an uninstall target.
  if (selectedApp.ownBuild) {
    const inner = [
      'echo "[Cortex] Quitting the selected Callbot development build if it is running."',
      `osascript -e ${JSON.stringify(`tell application "${selectedApp.name}" to quit`)} >/dev/null 2>&1 || true`,
      'sleep 1',
      `pkill -x ${JSON.stringify(selectedApp.name)} >/dev/null 2>&1 || true`,
      'echo "[Cortex] Removing the selected development bundle and its private runtime data."',
      `sudo rm -rf ${JSON.stringify(selectedApp.path)}`,
      `rm -rf ${JSON.stringify(dataDir)}`,
      'if [ ! -d "/Applications/CallBot.app" ]; then',
      '  echo "[Cortex] Removing the prebuilt WA Audio Bridge driver."',
      '  sudo rm -rf /Library/Audio/Plug-Ins/HAL/WAAudioBridge.driver',
      '  sudo killall coreaudiod >/dev/null 2>&1 || true',
      'fi',
      'echo "[Cortex] Callbot removed."',
    ].join('\n');
    return runOp(
      'uninstall',
      'remove',
      inner,
      { ...process.env },
      () => recordRemovedBundle(selectedApp.path),
    );
  }

  // Official release installation owns only the application bundle and the
  // shared prebuilt HAL driver. A source checkout is user-owned development
  // data and is never an install prerequisite or uninstall target.
  const inner = [
    // Quit the running app first so file removal succeeds and no process lingers.
    // Graceful quit via osascript, then a force kill by exact process *name*
    // (pkill -x, not -f — `-f` would match this script's own command line, which
    // contains "CallBot.app", and kill the uninstall itself).
    'echo "[Cortex] Quitting Callbot if it is running."',
    `osascript -e 'tell application "CallBot" to quit' >/dev/null 2>&1 || true`,
    'sleep 1',
    'pkill -x CallBot >/dev/null 2>&1 || true',
    'echo "[Cortex] Removing the official CallBot application bundle."',
    'sudo rm -rf /Applications/CallBot.app',
    'if [ ! -d "/Applications/CallBot Development.app" ]; then',
    '  echo "[Cortex] Removing the prebuilt WA Audio Bridge driver."',
    '  sudo rm -rf /Library/Audio/Plug-Ins/HAL/WAAudioBridge.driver',
    '  sudo killall coreaudiod >/dev/null 2>&1 || true',
    'else',
    '  echo "[Cortex] Keeping the shared audio driver for CallBot Development."',
    'fi',
    'echo "[Cortex] Callbot removed."',
  ].join('\n');
  return runOp('uninstall', 'remove', inner, { ...process.env }, () => recordRemovedBundle(CALLBOT_APP_PATH));
}
