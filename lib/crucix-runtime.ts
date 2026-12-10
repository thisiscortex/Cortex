import { spawn, spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import {
  CRUCIX_ENABLED_FILE,
  CRUCIX_REPO_DIR,
  CRUCIX_RUN_DIR,
  SCRIPTS_DIR,
  findNodeBin,
} from './paths';
import { CRUCIX_MANAGED_KEYS } from './crucix-config-fields';
import { crucixBaseUrl, crucixUrl } from './crucix-env';
import { crucixInstalled } from './crucix-installer';

// Lifecycle for the local Crucix server. Cortex never spawns `server.mjs`
// directly: it writes an enabled-file sentinel and hands ownership to a detached
// supervisor (scripts/crucix-supervisor.js), so Crucix keeps sweeping when Cortex
// quits and gets restarted with backoff if it crashes.

const SUPERVISOR_SCRIPT = path.join(SCRIPTS_DIR, 'crucix-supervisor.js');
const SUPERVISOR_PID_FILE = path.join(CRUCIX_RUN_DIR, 'supervisor.pid');
const WORKER_PID_FILE = path.join(CRUCIX_RUN_DIR, 'worker.pid');
const STATUS_FILE = path.join(CRUCIX_RUN_DIR, 'status.json');
const OUTPUT_FILE = path.join(CRUCIX_RUN_DIR, 'crucix.log');
/** Substring that identifies our own supervisor in a `ps` command line. */
const SUPERVISOR_MARKER = 'crucix-supervisor.js';

// ---------------------------------------------------------------------------
// Process helpers (mirrors addons/dopamine-trading/scripts/service-manager.js)
// ---------------------------------------------------------------------------

function readPid(file: string): number {
  try {
    const value = Number(fs.readFileSync(file, 'utf8').trim());
    return Number.isSafeInteger(value) && value > 1 ? value : 0;
  } catch {
    return 0;
  }
}

function processAlive(pid: number): boolean {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch { return false; }
}

function processCommand(pid: number): string {
  if (!processAlive(pid)) return '';
  if (process.platform === 'win32') {
    const script = `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`;
    const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      encoding: 'utf8', windowsHide: true, timeout: 5_000,
    });
    return result.status === 0 ? String(result.stdout || '').trim() : '';
  }
  const result = spawnSync('ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8', timeout: 5_000 });
  return result.status === 0 ? String(result.stdout || '').trim() : '';
}

/**
 * A live pid whose command line still names our supervisor. Checking the command
 * matters because pids are recycled — without it a stop could kill an unrelated
 * process that happened to inherit the number.
 */
function ownsProcess(pid: number, marker: string): boolean {
  return processAlive(pid) && processCommand(pid).includes(marker);
}

// ---------------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------------

export interface CrucixServiceStatus {
  installed: boolean;
  /** The sentinel exists: the user has asked for Crucix to be running. */
  desired: boolean;
  /** A supervisor process we own is alive. */
  supervisorRunning: boolean;
  supervisorPid: number | null;
  workerPid: number | null;
  restartCount: number;
  lastExitCode: number | null;
  updatedAt: string | null;
  baseUrl: string;
}

export function getCrucixServiceStatus(): CrucixServiceStatus {
  const supervisorPid = readPid(SUPERVISOR_PID_FILE);
  const supervisorRunning = ownsProcess(supervisorPid, SUPERVISOR_MARKER);
  let status: Record<string, unknown> = {};
  try { status = JSON.parse(fs.readFileSync(STATUS_FILE, 'utf8')); } catch {}

  return {
    installed: crucixInstalled(),
    desired: fs.existsSync(CRUCIX_ENABLED_FILE),
    supervisorRunning,
    supervisorPid: supervisorRunning ? supervisorPid : null,
    workerPid: supervisorRunning && typeof status.workerPid === 'number' ? status.workerPid : null,
    restartCount: typeof status.restartCount === 'number' ? status.restartCount : 0,
    lastExitCode: typeof status.lastExitCode === 'number' ? status.lastExitCode : null,
    updatedAt: typeof status.updatedAt === 'string' ? status.updatedAt : null,
    baseUrl: crucixBaseUrl(),
  };
}

// ---------------------------------------------------------------------------
// Readiness
// ---------------------------------------------------------------------------

export interface CrucixHealth {
  status: string;
  uptime: number;
  lastSweep: string | null;
  nextSweep: string | null;
  sweepInProgress: boolean;
  sourcesOk: number;
  sourcesFailed: number;
  llmEnabled: boolean;
  refreshIntervalMinutes: number;
}

/** Fetch `/api/health`, or null when Crucix is not answering. */
export async function crucixHealth(timeoutMs = 3_000): Promise<CrucixHealth | null> {
  try {
    const res = await fetch(crucixUrl('/api/health'), {
      signal: AbortSignal.timeout(timeoutMs),
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    const body = await res.json() as Partial<CrucixHealth>;
    if (typeof body?.status !== 'string') return null;
    return body as CrucixHealth;
  } catch {
    return null;
  }
}

export async function crucixResponds(timeoutMs = 3_000): Promise<boolean> {
  return (await crucixHealth(timeoutMs)) !== null;
}

/** Poll `/api/health` until Crucix answers or the deadline passes. */
export async function waitForCrucix(deadlineMs = 90_000): Promise<boolean> {
  const deadline = Date.now() + deadlineMs;
  while (Date.now() < deadline) {
    if (await crucixResponds(2_000)) return true;
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  return false;
}

/**
 * True once `/api/data` actually serves a sweep.
 *
 * Deliberately probes `/api/data` rather than trusting `health.lastSweep`:
 * upstream's sweep sets `lastSweepTime` right after writing latest.json, but
 * only assigns `currentData` several steps later (after synthesize, delta, LLM
 * ideas, and alerts). Between those, health reports a completed sweep while
 * `/api/data` still answers 503 — so gating on health would let the dashboard
 * open onto the stale baked-in snapshot anyway, which is the exact bug this
 * exists to prevent.
 */
export async function crucixHasData(): Promise<boolean> {
  try {
    const res = await fetch(crucixUrl('/api/data'), {
      signal: AbortSignal.timeout(5_000),
      headers: { Accept: 'application/json' },
    });
    // Discard the payload: this is a readiness probe, not a fetch, and the body
    // is megabytes of sweep data we would only throw away.
    try { await res.body?.cancel(); } catch {}
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Wait for the FIRST SWEEP, not just for the port to bind.
 *
 * This matters because upstream's dashboard ships a baked-in demo snapshot from
 * April 2026 (89 `Fri, 03 Apr 2026` strings in jarvis.html) so it can render
 * with no backend. On a cold start the page loads, shows that snapshot, then
 * calls `/api/data` — which answers 503 until the first sweep lands. The result
 * is a dashboard confidently displaying four-month-old headlines with no
 * indication anything is wrong, until an SSE update eventually replaces it.
 *
 * Waiting for real data before opening the window avoids showing that snapshot
 * at all. Returns false on timeout; the caller may still open, since the page
 * self-corrects on the next SSE update.
 */
export async function waitForCrucixData(deadlineMs = 75_000): Promise<boolean> {
  const deadline = Date.now() + deadlineMs;
  while (Date.now() < deadline) {
    if (await crucixHasData()) return true;
    await new Promise((resolve) => setTimeout(resolve, 1_500));
  }
  return false;
}

// ---------------------------------------------------------------------------
// Start / stop
// ---------------------------------------------------------------------------

function assertReady(): void {
  if (!crucixInstalled()) {
    throw new Error('Crucix is not installed yet. Install it from the App Store first.');
  }
  if (!fs.existsSync(SUPERVISOR_SCRIPT)) {
    throw new Error(`The Crucix supervisor is missing at ${SUPERVISOR_SCRIPT}. Reinstall Cortex to restore it.`);
  }
}

/**
 * Write the sentinel and hand ownership to a detached supervisor. Idempotent: a
 * supervisor we already own short-circuits, so this doubles as "make sure it's
 * up" without risking a second server fighting for the port.
 */
export function startCrucixService(): CrucixServiceStatus {
  assertReady();
  fs.mkdirSync(CRUCIX_RUN_DIR, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(CRUCIX_RUN_DIR, 0o700); } catch {}

  const existing = readPid(SUPERVISOR_PID_FILE);
  if (ownsProcess(existing, SUPERVISOR_MARKER)) {
    // Already supervised; just make sure the desired state agrees.
    if (!fs.existsSync(CRUCIX_ENABLED_FILE)) {
      fs.writeFileSync(CRUCIX_ENABLED_FILE, `${new Date().toISOString()}\n`, { mode: 0o600 });
    }
    return getCrucixServiceStatus();
  }
  // A stale pid file from a supervisor that died without cleaning up.
  if (existing) fs.rmSync(SUPERVISOR_PID_FILE, { force: true });

  fs.writeFileSync(CRUCIX_ENABLED_FILE, `${new Date().toISOString()}\n`, { mode: 0o600 });
  try { fs.chmodSync(CRUCIX_ENABLED_FILE, 0o600); } catch {}

  const child = spawn(findNodeBin(), [
    SUPERVISOR_SCRIPT,
    '--repo', CRUCIX_REPO_DIR,
    '--enabled-file', CRUCIX_ENABLED_FILE,
    '--supervisor-pid-file', SUPERVISOR_PID_FILE,
    '--worker-pid-file', WORKER_PID_FILE,
    '--status-file', STATUS_FILE,
    '--output-file', OUTPUT_FILE,
    '--node-bin', findNodeBin(),
    // Keeps the field table in one place; the supervisor is plain JS and cannot
    // import the TypeScript module that defines it.
    '--managed-env-keys', CRUCIX_MANAGED_KEYS.join(','),
  ], {
    cwd: CRUCIX_REPO_DIR,
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
  });
  child.unref();

  return getCrucixServiceStatus();
}

/**
 * Remove the sentinel and wait for the supervisor to notice. Falls back to
 * SIGTERM only for a process whose command line still names our supervisor.
 */
export async function stopCrucixService(timeoutMs = 12_000): Promise<CrucixServiceStatus> {
  fs.rmSync(CRUCIX_ENABLED_FILE, { force: true });

  const supervisorPid = readPid(SUPERVISOR_PID_FILE);
  if (!ownsProcess(supervisorPid, SUPERVISOR_MARKER)) {
    fs.rmSync(SUPERVISOR_PID_FILE, { force: true });
    return getCrucixServiceStatus();
  }

  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline && ownsProcess(supervisorPid, SUPERVISOR_MARKER)) {
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  if (ownsProcess(supervisorPid, SUPERVISOR_MARKER)) {
    try { process.kill(supervisorPid, 'SIGTERM'); } catch {}
    while (Date.now() < deadline + 5_000 && ownsProcess(supervisorPid, SUPERVISOR_MARKER)) {
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
  return getCrucixServiceStatus();
}

// A single in-flight ensure, so concurrent callers (the config route's "start"
// action and the SSE bridge reconnecting at the same moment) cannot race two
// supervisors onto the same port.
declare global {
  // eslint-disable-next-line no-var
  var __crucixEnsureRunning: Promise<boolean> | undefined;
}

/**
 * Make sure Crucix is up and answering. Resolves false when it is not installed
 * or never became ready — callers treat that as "no data", never as an error to
 * retry in a tight loop.
 */
export async function ensureCrucixRunning(): Promise<boolean> {
  if (global.__crucixEnsureRunning) return global.__crucixEnsureRunning;

  const run = (async () => {
    if (!crucixInstalled()) return false;
    if (await crucixResponds(2_000)) return true;
    try {
      startCrucixService();
    } catch {
      return false;
    }
    return waitForCrucix();
  })();

  global.__crucixEnsureRunning = run;
  try {
    return await run;
  } finally {
    global.__crucixEnsureRunning = undefined;
  }
}

/** Tail of the supervisor + Crucix output, for the App Store card. */
export function crucixLogTail(lines = 40): string[] {
  try {
    return fs.readFileSync(OUTPUT_FILE, 'utf8').split(/\r?\n/).filter(Boolean).slice(-lines);
  } catch {
    return [];
  }
}
