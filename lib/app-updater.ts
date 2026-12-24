import { spawn } from 'child_process';
import type { ChildProcess } from 'child_process';
import { randomUUID } from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import buildVersion from '@/version.json';
import { CORTEX_DATA_DIR } from '@/lib/paths';
import { isNewerReleaseTag, latestReleaseTagFromRedirect, normalizeTag } from './version-tag';
import { resolveWindowsReleaseTag } from './windows-app-release';
import { launchWindowsUpdate } from './windows-update-launcher';

/**
 * Self-update for the Cortex app.
 *
 * Updating IS re-running the public installer release asset: install.sh
 * resolves the latest release from the public dist repo, swaps
 * /Applications/Cortex.app, re-runs setup.command, and relaunches the app.
 * It's explicitly safe to re-run.
 *
 * Two things make this different from the App Store installers in
 * callbot-installer.ts:
 *
 *  1. install.sh QUITS the running app partway through (to replace the bundle).
 *     That kills Electron, which kills the Next server, which would kill any
 *     normal child it spawned — mid-update. So the updater runs independently
 *     (a POSIX session or hidden Windows worker, closed stdio, unref'd) and we
 *     rely on install.sh's trailing `open` to relaunch us.
 *
 *  2. Because the spawning process is gone by the time the update finishes, we
 *     can't track progress through the child's pipes. Instead the updater logs
 *     to a stable file in the data dir, and getUpdateStatus() re-derives state
 *     from that file on every call — so a freshly relaunched app can still show
 *     the final result.
 */

// Public distribution repo that hosts install.sh and the release assets.
// Overridable for testing, mirroring install.sh's CORTEX_PUBLIC_REPO.
//
// A build records the channel it was actually published to (see
// release-macos-local.sh), and that wins over the upstream default: a Cortex
// released through Cortex Builder goes to the releaser's own dist repository,
// and without this it would compare itself against upstream's releases and
// offer to replace itself with a different app's build.
//
// The value reaches a URL and the updater's shell command, so only the exact
// owner/name form is accepted from either source.
const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const PUBLIC_REPO = [process.env.CORTEX_PUBLIC_REPO, buildVersion.publishRepo]
  .find((candidate) => candidate && REPO_PATTERN.test(candidate))
  || 'thisiscortex/Cortex';

// The installer writes here; getUpdateStatus tails it. Lives in the data dir,
// which (unlike the .app bundle) is never replaced during an update.
const DATA_DIR = CORTEX_DATA_DIR;
const UPDATE_LOG = path.join(DATA_DIR, 'update.log');

// Sentinels the spawned shell prints so we can detect start/finish from the log
// alone, without holding the child's stdio.
const START_MARKER = '__CORTEX_UPDATE_START__';
const DONE_MARKER = '__CORTEX_UPDATE_DONE__';
const RUN_MARKER = '__CORTEX_UPDATE_RUN__';
const LAUNCH_FAILURE_MARKER = '__CORTEX_UPDATE_LAUNCH_FAILED__';

// Match the renderer's one-minute polling interval so a newly published
// release is not hidden behind a longer server-side cache.
const LATEST_TAG_TTL_MS = 60 * 1000;
const MAX_LOG_LINES = 60;

// If the log hasn't grown in this long with no DONE_MARKER, the installer's
// own process has gone away (killed, machine slept, etc.) rather than just
// working through a slow step — otherwise getUpdateStatus would report
// "running" forever with no way for the UI to recover.
const STALE_LOG_MS = 5 * 60 * 1000;

// ── Version check ───────────────────────────────────────

let latestTagCache: { tag: string; at: number } | null = null;

/**
 * Resolve the dist repo's latest release tag by following the
 * `releases/latest` redirect (same approach install.sh uses, which avoids the
 * anonymous GitHub API rate limit). Windows instead selects the newest stable
 * release containing its complete asset set. Cached for LATEST_TAG_TTL_MS.
 */
export async function resolveLatestTag(): Promise<string | null> {
  if (latestTagCache && Date.now() - latestTagCache.at < LATEST_TAG_TTL_MS) {
    return latestTagCache.tag;
  }
  try {
    if (process.platform === 'win32') {
      // Match the installer's native host architecture, including x64 processes
      // running under Windows ARM64 emulation.
      const windowsArch = /^(arm64|aarch64)$/i.test(os.machine()) ? 'arm64' : 'x64';
      const tag = await resolveWindowsReleaseTag(PUBLIC_REPO, `Cortex-win-${windowsArch}.zip`);
      if (tag) latestTagCache = { tag, at: Date.now() };
      return tag;
    }
    const res = await fetch(`https://github.com/${PUBLIC_REPO}/releases/latest`, {
      method: 'HEAD',
      redirect: 'manual',
      signal: AbortSignal.timeout(15_000),
    });
    // A stable release redirects to /releases/tag/<TAG>. A repo containing
    // prereleases only redirects back to /releases; that is not a tag.
    const location = res.headers.get('location') || '';
    const tag = latestReleaseTagFromRedirect(location, PUBLIC_REPO);
    if (!tag) return null;
    latestTagCache = { tag, at: Date.now() };
    return tag;
  } catch {
    return null;
  }
}

/**
 * Compare two release tags. Returns true when `latest` is strictly newer than
 * `current`; malformed/non-numeric tags fail closed.
 */
function isNewer(current: string, latest: string): boolean {
  return isNewerReleaseTag(current, latest);
}

export interface UpdateCheck {
  current: string;
  latest: string | null;
  updateAvailable: boolean;
}

/**
 * Compare the installed build tag against the latest published release.
 * `currentTag` is the bundled version.json tag (empty in local dev).
 */
export async function checkForUpdate(currentTag: string): Promise<UpdateCheck> {
  const latest = await resolveLatestTag();
  const current = currentTag || '';
  return {
    current,
    latest,
    // Only claim an update when we can actually compare two real tags.
    updateAvailable: Boolean(current && latest && isNewer(current, latest)),
  };
}

// ── Running the update ──────────────────────────────────

export type UpdateState = 'idle' | 'running' | 'success' | 'error';

// Furthest install.sh `step` marker seen drives a monotonic progress percent.
// The old renderer reaches "Installing Cortex.app" before the short restart;
// the new renderer then reads the same log and resumes progress during setup.
const PHASES: Array<{ match: string; progress: number; label: string }> = [
  { match: 'Preflight', progress: 4, label: 'Checking your system' },
  { match: 'Locating release', progress: 10, label: 'Locating release' },
  { match: 'Preparing update assets', progress: 18, label: 'Downloading update' },
  { match: 'Installing Cortex.app', progress: 28, label: 'Restarting into the new app' },
  { match: 'Provisioning', progress: 45, label: 'Provisioning support files' },
  { match: 'Bun', progress: 55, label: 'Checking Bun' },
  { match: 'Dependencies (delegating', progress: 68, label: 'Installing dependencies' },
  { match: 'Checking local Jarvis voice', progress: 74, label: 'Checking local Jarvis voice' },
  { match: 'Installing local Jarvis voice', progress: 76, label: 'Installing local Jarvis voice' },
  { match: 'Realtime speech model', progress: 82, label: 'Checking realtime speech model' },
  // The self-update updates the provider CLIs as part of the same run, so the
  // group marker must sit below the per-CLI markers that follow it: progress is
  // the maximum matched phase, and a higher group value would hide them.
  { match: 'Provider CLI updates', progress: 83, label: 'Updating provider CLIs' },
  { match: 'Claude CLI', progress: 84, label: 'Updating Claude CLI' },
  { match: 'Codex CLI', progress: 87, label: 'Updating Codex CLI' },
  { match: 'Antigravity CLI', progress: 90, label: 'Updating Antigravity CLI' },
  { match: 'Grok CLI', progress: 92, label: 'Updating Grok CLI' },
  { match: 'Google Chrome', progress: 94, label: 'Checking Chrome' },
];

export interface UpdateStatus {
  state: UpdateState;
  progress: number;
  phase: string;
  error: string | null;
  log: string[];
  // Absolute path to the installer log, so the UI can reveal it in Finder
  // when an update fails instead of hard-coding the path in a message.
  logPath: string;
  platform?: 'win32';
}

function readLog(): string[] {
  try {
    return fs.readFileSync(UPDATE_LOG, 'utf8').split(/\r?\n/);
  } catch {
    return [];
  }
}

/** A later standalone install can supersede an abandoned in-app attempt. */
function reconcileWindowsInstallHistory(logMtimeMs: number): 'success' | 'idle' | null {
  if (process.platform !== 'win32' || !logMtimeMs) return null;
  const current = normalizeTag(buildVersion.tag || '');
  if (!/^\d+(?:\.\d+)*$/.test(current)) return null;
  const now = Date.now();
  try {
    const receiptPath = path.join(DATA_DIR, 'app-install-result.json');
    if (fs.statSync(receiptPath).size > 4096) throw new Error('Oversized installation record');
    const receiptText = fs.readFileSync(receiptPath, 'utf8');
    if (receiptText.length <= 4096) {
      const receipt = JSON.parse(receiptText);
      const completedAt = typeof receipt.completedAt === 'string' ? Date.parse(receipt.completedAt) : NaN;
      if (receipt.schemaVersion === 1 && receipt.source === 'standalone-installer'
          && typeof receipt.version === 'string' && normalizeTag(receipt.version) === current
          && completedAt > logMtimeMs && completedAt <= now) return 'success';
    }
  } catch { /* Older installers did not write completion receipts. */ }
  // A log predating this binary's build cannot describe this installation.
  // Treat it as historical, without inventing a successful installer result.
  const builtAt = Date.parse(buildVersion.builtAt || '');
  return builtAt > logMtimeMs && builtAt <= now ? 'idle' : null;
}

/** The installer's own `✗ reason` line, without terminal colors. */
function installerFailureReason(lines: string[]): string | null {
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    // eslint-disable-next-line no-control-regex
    const line = lines[index].replace(/\x1b\[[0-9;]*m/g, '').trim();
    if (line.startsWith('✗ ')) return line.slice(2).trim().slice(0, 500) || null;
  }
  return null;
}

/**
 * Derive update status from persisted installer evidence, so it survives the
 * app being quit/relaunched or a later standalone installation.
 */
export function getUpdateStatus(): UpdateStatus {
  const lines = readLog();
  const text = lines.join('\n');
  const windowsMetadata = process.platform === 'win32' ? { platform: 'win32' as const } : {};

  if (!text.includes(START_MARKER)) {
    return { ...windowsMetadata, state: 'idle', progress: 0, phase: 'Idle', error: null, log: [], logPath: UPDATE_LOG };
  }

  const tail = lines.filter((l) => l.trim()).slice(-MAX_LOG_LINES);
  const doneLine = lines.find((l) => l.includes(DONE_MARKER));
  let mtimeMs = 0;
  try { mtimeMs = fs.statSync(UPDATE_LOG).mtimeMs; } catch { /* retain the original running fallback */ }
  const stale = Boolean(mtimeMs && Date.now() - mtimeMs > STALE_LOG_MS);
  const rcMatch = doneLine?.match(/rc=(\d+)/);
  const completedRc = rcMatch ? parseInt(rcMatch[1], 10) : 1;
  const failed = doneLine && completedRc !== 0;
  if (failed || (!doneLine && stale)) {
    const reconciled = reconcileWindowsInstallHistory(mtimeMs);
    if (reconciled) {
      return { ...windowsMetadata, state: reconciled, progress: reconciled === 'success' ? 100 : 0,
        phase: reconciled === 'success' ? 'Up to date' : 'Idle', error: null, log: tail, logPath: UPDATE_LOG };
    }
  }

  if (doneLine) {
    const rc = completedRc;
    if (rc === 0) {
      return { ...windowsMetadata, state: 'success', progress: 100, phase: 'Up to date', error: null, log: tail, logPath: UPDATE_LOG };
    }
    return {
      ...windowsMetadata,
      state: 'error',
      progress: 100,
      phase: 'Failed',
      error: lines.find((line) => line.startsWith(`${LAUNCH_FAILURE_MARKER} `))
        ?.slice(LAUNCH_FAILURE_MARKER.length + 1)
        || installerFailureReason(lines) || `Installer exited with code ${rc}`,
      log: tail,
      logPath: UPDATE_LOG,
    };
  }

  if (stale) {
    return {
      ...windowsMetadata,
      state: 'error',
      progress: 100,
      phase: 'Failed',
      error: 'The updater stopped responding (no progress for several minutes) — it was likely interrupted. Try again.',
      log: tail,
      logPath: UPDATE_LOG,
    };
  }

  let progress = 2;
  let phase = 'Starting…';
  for (const ph of PHASES) {
    if (text.includes(ph.match) && ph.progress >= progress) {
      progress = ph.progress;
      phase = ph.label;
    }
  }
  return { ...windowsMetadata, state: 'running', progress: Math.min(progress, 97), phase, error: null, log: tail, logPath: UPDATE_LOG };
}

export interface StartResult {
  ok: boolean;
  error?: string;
  state: UpdateState;
}

/**
 * Kick off the update. Starts the public installer independently so it
 * survives the app being quit during the bundle swap; install.sh relaunches the
 * app when it finishes.
 */
export async function startUpdate(options: { repairLocalVoice?: boolean } = {}): Promise<StartResult> {
  const status = getUpdateStatus();
  if (status.state === 'running') {
    return { ok: true, state: 'running' };
  }

  // Resolve before seeding the log or launching anything. Pin Windows' script
  // and artifacts to this tag even if a macOS-only release is published later.
  const windowsTag = process.platform === 'win32' ? await resolveLatestTag() : null;
  if (process.platform === 'win32' && !windowsTag) {
    return { ok: false, error: 'Could not find a public release with complete Windows assets', state: 'error' };
  }
  // Another request may have started the installer while release lookup awaited.
  if (getUpdateStatus().state === 'running') return { ok: true, state: 'running' };

  const runMarker = `${RUN_MARKER} ${randomUUID()}`;
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    // Truncate any previous run so getUpdateStatus reflects only this attempt,
    // and seed it with START_MARKER right away. The detached child echoes the
    // marker too, but only once it's actually scheduled — which can lag the
    // synchronous getUpdateStatus() call in the POST handler, making it report
    // "idle" and the first click appear to do nothing (so the user clicks
    // again). Seeding here makes the run observable the instant we return.
    fs.writeFileSync(UPDATE_LOG, process.platform === 'win32'
      ? `${START_MARKER}\n${runMarker}\n` : `${START_MARKER}\n`);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Could not prepare update log', state: 'error' };
  }

  // Use the immutable installer attached to the latest published app release.
  // The dist repository's raw main branch is also kept in sync for bootstrap
  // commands, but it must not be a second mutable dependency of an already
  // installed app. A release is usable only when this asset and the matching
  // app/support artifacts were published together.
  const installAsset = process.platform === 'win32' ? 'install.ps1' : 'install.sh';
  const installUrl = windowsTag
    ? `https://github.com/${PUBLIC_REPO}/releases/download/${encodeURIComponent(windowsTag)}/${installAsset}?download=1`
    : `https://github.com/${PUBLIC_REPO}/releases/latest/download/${installAsset}?download=1`;

  try {
    const child = process.platform === 'win32'
      ? spawnWindowsUpdater(installUrl, options.repairLocalVoice === true, windowsTag!)
      : spawnPosixUpdater(installUrl, options.repairLocalVoice === true);
    // The POSIX bootstrap intentionally exits after handing off a background
    // installer. Its exit is not the installer outcome; preserve that path.
    if (process.platform === 'win32') await observeUpdaterLaunch(child, runMarker);
    child.unref();
  } catch (e) {
    const message = process.platform === 'win32' ? updaterLaunchError(e)
      : e instanceof Error ? e.message : 'Could not start updater';
    if (process.platform === 'win32') recordUpdaterLaunchFailure(runMarker, message);
    else { try { fs.writeFileSync(UPDATE_LOG, ''); } catch { /* previous POSIX recovery */ } }
    return { ok: false, error: message, state: 'error' };
  }

  return { ok: true, state: 'running' };
}

function updaterLaunchError(error: unknown): string {
  const code = error && typeof error === 'object' && 'code' in error ? error.code : null;
  return typeof code === 'string' && /^[A-Z0-9_]{1,40}$/.test(code)
    ? `Could not launch the updater (${code}). Try again.`
    : 'Could not launch the updater. Try again.';
}

function recordUpdaterLaunchFailure(runMarker: string, message: string): void {
  try {
    const log = fs.readFileSync(UPDATE_LOG, 'utf8');
    // An old child must never finish a later retry, or replace the installer's
    // own terminal result after the app restarts.
    if (!log.split(/\r?\n/).includes(runMarker) || log.includes(DONE_MARKER)) return;
    fs.appendFileSync(UPDATE_LOG, `${LAUNCH_FAILURE_MARKER} ${message}\n${DONE_MARKER} rc=1\n`);
  } catch { /* the stale-log fallback still handles an unavailable state root */ }
}

function observeUpdaterLaunch(child: ChildProcess, runMarker: string): Promise<void> {
  return new Promise((resolve, reject) => {
    child.once('error', (error) => {
      recordUpdaterLaunchFailure(runMarker, updaterLaunchError(error));
      reject(error);
    });
    child.once('exit', (code, signal) => {
      const result = code === null ? (signal || 'unknown') : `code ${code}`;
      recordUpdaterLaunchFailure(runMarker, `The updater exited before recording completion (${result}). Try again.`);
    });
    child.once('spawn', () => resolve());
  });
}

// Single-quote a string for safe embedding in a bash command.
function shq(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

function spawnPosixUpdater(installUrl: string, repairLocalVoice: boolean): ReturnType<typeof spawn> {
  // The inner job logs sentinels around the installer so the log alone tells us
  // start + final exit code. `$?` after `curl | bash` is the installer's exit.
  const inner = [
    'set -o pipefail',
    'unset CORTEX_TOKEN GH_TOKEN GITHUB_TOKEN',
    `echo "${START_MARKER}"`,
    // Pin the installer to the same channel the check used, or it would resolve
    // its own default and pull the upstream build over this one.
    // CORTEX_DATA_DIR pins the installer to this app's own state: an update
    // already knows which app it is updating, so it must not re-derive the path.
    `curl -qfsSL --connect-timeout 15 --max-time 60 ${installUrl} | env CORTEX_IN_APP_UPDATE=1 CORTEX_INSTALL_LOCAL_VOICE=${repairLocalVoice ? 1 : 0} CORTEX_PUBLIC_REPO=${PUBLIC_REPO} CORTEX_DATA_DIR=${shq(DATA_DIR)} bash`,
    `echo "${DONE_MARKER} rc=$?"`,
  ].join('\n');

  // nohup + detached (Node calls setsid) + closed stdio + unref => fully
  // decoupled from this Electron process group, so quitting the app mid-update
  // doesn't kill the installer. macOS has no `setsid` binary, hence detached.
  const launcher = `nohup bash -lc ${shq(inner)} >> ${shq(UPDATE_LOG)} 2>&1 < /dev/null &`;

  return spawn('/bin/bash', ['-lc', launcher], {
    cwd: DATA_DIR,
    env: { ...process.env, CORTEX_TOKEN: undefined, GH_TOKEN: undefined, GITHUB_TOKEN: undefined },
    detached: true,
    stdio: 'ignore',
  });
}

function spawnWindowsUpdater(installUrl: string, repairLocalVoice: boolean, releaseTag: string): ReturnType<typeof spawn> {
  return launchWindowsUpdate({
    installUrl, repairLocalVoice, releaseTag, publicRepo: PUBLIC_REPO,
    dataDir: DATA_DIR, logPath: UPDATE_LOG,
    startMarker: START_MARKER, doneMarker: DONE_MARKER,
  });
}
