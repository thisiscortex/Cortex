import { spawn, spawnSync, type ChildProcess } from 'child_process';
import fs from 'fs';
import path from 'path';
import { loadSettings, saveSettings } from './settings';
import { CRUCIX_PRODUCT_ID } from './appstore';
import {
  CRUCIX_DIR,
  CRUCIX_INSTALL_STATE_FILE,
  CRUCIX_LEGACY_DIR,
  CRUCIX_REPO_DIR,
  CRUCIX_RUN_DIR,
  CRUCIX_SKILLS_DIR,
} from './paths';
import { appendInstallLog, appendInstallLogOutput } from './install-log';
import { configuredCrucixPort } from './crucix-env';
import { installWindowsCrucix, windowsCrucixPreflight } from './crucix-windows-install';
import { findNodeBin } from './paths';
import { appStoreNodeEnvironment, appStoreShellPrelude } from './appstore/node-runtime';
import { removeAppRoot } from './appstore/engine/removal';
import { stopCrucixService } from './crucix-runtime';

// Bootstrap installer for the Crucix App Store add-on
// (https://github.com/calesthio/Crucix, AGPL-3.0).
//
// Crucix is installed as an UNMODIFIED upstream checkout pinned to a specific
// commit, and Cortex talks to it only over its own HTTP/SSE interface. We never
// patch its source: the sole file we write inside the checkout is `.env`, which
// upstream gitignores. That keeps `git status --porcelain` empty after install —
// an assertion the verify script makes, because it is what makes the arm's-length
// boundary checkable rather than merely intended.
//
// Unlike OpenMontage (same author) this pins a revision instead of tracking the
// branch: the delta payload we parse in lib/crucix-events.ts is an undocumented
// internal shape, so an unattended `git pull` could silently change the events
// that drive a user's skill. Bumping the pin is a deliberate, reviewable act.
const CRUCIX_REPO_URL = 'https://github.com/calesthio/Crucix.git';
/** calesthio/Crucix@master, 2026-05-20 ("Merge pull request #99 …"). */
export const CRUCIX_REVISION = '3db7068817e0c815df353fa0f19657c85142789d';

/** Upstream declares `"node": ">=22"` in its engines field. */
const MIN_NODE_MAJOR = 22;

const MAX_LOG_LINES = 200;

// ---------------------------------------------------------------------------
// Preflight
// ---------------------------------------------------------------------------

const PROBE = {
  ok: '__CORTEX_CRUCIX_OK__',
  gitMissing: '__CORTEX_CRUCIX_GIT_MISSING__',
  nodeMissing: '__CORTEX_CRUCIX_NODE_MISSING__',
  nodeOld: '__CORTEX_CRUCIX_NODE_OLD__',
  npmMissing: '__CORTEX_CRUCIX_NPM_MISSING__',
  portBusy: '__CORTEX_CRUCIX_PORT_BUSY__',
} as const;

/**
 * Map raw probe output to an actionable message, or null when everything is
 * present. Pure and exported so the verify script can assert each failure names
 * a remedy rather than collapsing to a generic "install failed".
 */
export function crucixPreflightError(probeOutput: string): string | null {
  if (probeOutput.includes(PROBE.gitMissing)) {
    return 'git is not installed. Install the Xcode Command Line Tools (xcode-select --install) or git for your platform, then try again.';
  }
  if (probeOutput.includes(PROBE.nodeMissing)) {
    return `Node.js is not installed. Crucix runs on its own Node process and needs Node ${MIN_NODE_MAJOR} or newer — install it from nodejs.org, then try again.`;
  }
  if (probeOutput.includes(PROBE.nodeOld)) {
    const found = probeOutput.match(new RegExp(`${PROBE.nodeOld}:(\\S+)`))?.[1];
    return `Crucix requires Node ${MIN_NODE_MAJOR} or newer${found ? `, but Node ${found} is on your PATH` : ''}. Upgrade Node (nodejs.org, or "nvm install ${MIN_NODE_MAJOR}"), then try again.`;
  }
  if (probeOutput.includes(PROBE.npmMissing)) {
    return 'npm is not installed. It normally ships with Node.js — reinstall Node from nodejs.org, then try again.';
  }
  if (probeOutput.includes(PROBE.portBusy)) {
    const holder = probeOutput.match(new RegExp(`${PROBE.portBusy}:(\\S+)`))?.[1];
    const port = configuredCrucixPort();
    return `Port ${port} is already in use${holder && holder !== '-' ? ` by "${holder}"` : ''}. Change the Crucix port in its Store settings, or free the port, then try again.`;
  }
  if (probeOutput.includes(PROBE.ok)) return null;
  return 'Cortex could not verify the tools Crucix needs (git, Node 22+, npm). Make sure they are installed and on your PATH, then try again.';
}

/** Shell fragment shared by the preflight probe and the installer script. */
function preflightScript(port: number): string {
  return [
    `if ! command -v git >/dev/null 2>&1; then printf '${PROBE.gitMissing}'; exit 0; fi`,
    `if ! command -v node >/dev/null 2>&1; then printf '${PROBE.nodeMissing}'; exit 0; fi`,
    `if ! command -v npm >/dev/null 2>&1; then printf '${PROBE.npmMissing}'; exit 0; fi`,
    'NODE_VERSION=$(node -v 2>/dev/null | sed "s/^v//")',
    'NODE_MAJOR=${NODE_VERSION%%.*}',
    `if [ -z "$NODE_MAJOR" ] || [ "$NODE_MAJOR" -lt ${MIN_NODE_MAJOR} ] 2>/dev/null; then printf '${PROBE.nodeOld}:%s' "$NODE_VERSION"; exit 0; fi`,
    // A busy port is only fatal when something *other* than our own Crucix holds
    // it; a running instance is the normal state for a repair/reinstall.
    `PORT=${port}`,
    'if command -v lsof >/dev/null 2>&1 && lsof -nP -iTCP:$PORT -sTCP:LISTEN >/dev/null 2>&1; then',
    '  if ! curl -fsS --max-time 2 "http://127.0.0.1:$PORT/api/health" 2>/dev/null | grep -q \'"status"\'; then',
    '    HOLDER=$(lsof -nP -iTCP:$PORT -sTCP:LISTEN 2>/dev/null | awk \'NR==2{print $1}\')',
    `    printf '${PROBE.portBusy}:%s' "\${HOLDER:--}"`,
    '    exit 0',
    '  fi',
    'fi',
    `printf '${PROBE.ok}'`,
  ].join('\n');
}

/** Run the preflight probe. Returns an actionable message, or null when ready. */
export function checkCrucixPrerequisites(): string | null {
  if (process.platform === 'win32') return crucixPreflightError(windowsCrucixPreflight(configuredCrucixPort(), MIN_NODE_MAJOR));
  const probe = spawnSync('bash', ['-lc', appStoreShellPrelude() + preflightScript(configuredCrucixPort())], {
    encoding: 'utf8',
    timeout: 20_000,
    env: { ...process.env },
  });
  if (probe.error) return crucixPreflightError('');
  return crucixPreflightError(`${probe.stdout || ''}\n${probe.stderr || ''}`);
}

// ---------------------------------------------------------------------------
// Install record
// ---------------------------------------------------------------------------

export interface CrucixInstallRecord {
  version: 1;
  /** The commit actually checked out, so a stale pin is detectable. */
  revision: string | null;
  installedAt: string | null;
  updatedAt: string | null;
  /** `node -v` of the runtime the supervisor will use. */
  nodeVersion: string | null;
  dependenciesInstalled: boolean;
  lastError: string | null;
}

function defaultRecord(): CrucixInstallRecord {
  return {
    version: 1,
    revision: null,
    installedAt: null,
    updatedAt: null,
    nodeVersion: null,
    dependenciesInstalled: false,
    lastError: null,
  };
}

export function getCrucixInstallRecord(): CrucixInstallRecord {
  try {
    const parsed = JSON.parse(fs.readFileSync(CRUCIX_INSTALL_STATE_FILE, 'utf8')) as Partial<CrucixInstallRecord>;
    return { ...defaultRecord(), ...parsed, version: 1 };
  } catch {
    return defaultRecord();
  }
}

function writeRecord(record: CrucixInstallRecord): void {
  fs.mkdirSync(CRUCIX_DIR, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(CRUCIX_DIR, 0o700); } catch {}
  const tmp = `${CRUCIX_INSTALL_STATE_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600 });
  try { fs.chmodSync(tmp, 0o600); } catch {}
  fs.renameSync(tmp, CRUCIX_INSTALL_STATE_FILE);
}

/**
 * True only when the checkout, its dependencies, and a matching install record
 * all exist. Everything downstream (the supervisor, the SSE bridge, dispatch)
 * gates on this, so a partial install can never start dispatching turns.
 */
export function crucixInstalled(): boolean {
  const record = getCrucixInstallRecord();
  if (!record.dependenciesInstalled || record.revision !== CRUCIX_REVISION) return false;
  try {
    return fs.existsSync(crucixServerEntry()) && fs.existsSync(`${CRUCIX_REPO_DIR}/node_modules`);
  } catch {
    return false;
  }
}

/** Absolute path to upstream's server entry point. */
export function crucixServerEntry(): string {
  return `${CRUCIX_REPO_DIR}/server.mjs`;
}

// ---------------------------------------------------------------------------
// Operation store (HMR-safe)
// ---------------------------------------------------------------------------

export type CrucixOp = 'install' | 'uninstall';
export type CrucixOpState = 'idle' | 'running' | 'success' | 'error';

interface CrucixOpStore {
  op: CrucixOp | null;
  state: CrucixOpState;
  startedAt: number | null;
  finishedAt: number | null;
  error: string | null;
  log: string[];
  proc?: ChildProcess;
}

// Survive Next.js hot-module reloads by anchoring to the global object.
declare global {
  // eslint-disable-next-line no-var
  var __crucixOp: CrucixOpStore | undefined;
}

function store(): CrucixOpStore {
  if (!global.__crucixOp) {
    global.__crucixOp = {
      op: null,
      state: 'idle',
      startedAt: null,
      finishedAt: null,
      error: null,
      log: [],
    };
  }
  return global.__crucixOp;
}

function pushLog(s: CrucixOpStore, chunk: string) {
  for (const line of chunk.split(/\r?\n/)) {
    const trimmed = line.trimEnd();
    if (trimmed) s.log.push(trimmed);
  }
  if (s.log.length > MAX_LOG_LINES) s.log.splice(0, s.log.length - MAX_LOG_LINES);
}

function setInstalledFlag(installed: boolean) {
  const current = loadSettings();
  const next = { ...current.installedProducts };
  if (installed) next[CRUCIX_PRODUCT_ID] = true;
  else delete next[CRUCIX_PRODUCT_ID];
  saveSettings({ ...current, installedProducts: next });
}

// Ordered phases per operation. Each marker is a substring the script prints; the
// furthest marker seen in the log drives a real, monotonic progress percentage.
type Phase = { match: string; progress: number; label: string };

const INSTALL_PHASES: Phase[] = [
  { match: '[Cortex] Checking prerequisites', progress: 6, label: 'Checking prerequisites' },
  { match: '[Cortex] Fetching Crucix', progress: 15, label: 'Fetching source' },
  { match: 'Resolving deltas', progress: 30, label: 'Fetching source' },
  { match: '[Cortex] Checked out', progress: 42, label: 'Fetching source' },
  { match: '[Cortex] Installing dependencies', progress: 50, label: 'Installing dependencies' },
  { match: 'added ', progress: 80, label: 'Installing dependencies' },
  { match: '[Cortex] Crucix installed', progress: 95, label: 'Finalizing' },
];

const UNINSTALL_PHASES: Phase[] = [
  { match: '[Cortex] Stopping Crucix', progress: 25, label: 'Stopping service' },
  { match: '[Cortex] Removing Crucix', progress: 55, label: 'Removing files' },
  { match: '[Cortex] Crucix removed', progress: 95, label: 'Finalizing' },
];

function computeProgressAndPhase(s: CrucixOpStore): { progress: number; phase: string } {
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
  // Freeze at the failure point on error; otherwise hold just below 100 until close.
  if (s.state === 'error') return { progress, phase: 'Failed' };
  return { progress: Math.min(progress, 97), phase };
}

export interface CrucixOpStatus {
  op: CrucixOp | null;
  state: CrucixOpState;
  progress: number;
  phase: string;
  startedAt: number | null;
  finishedAt: number | null;
  error: string | null;
  log: string[];
}

export function getCrucixOpStatus(): CrucixOpStatus {
  const s = store();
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
  };
}

function failOp(op: CrucixOp, message: string): { ok: false; error: string; state: CrucixOpState } {
  const s = store();
  const now = Date.now();
  s.op = op;
  s.state = 'error';
  s.startedAt = now;
  s.finishedAt = now;
  s.error = message;
  s.log = [`[Cortex] ${message}`];
  s.proc = undefined;
  appendInstallLog(CRUCIX_PRODUCT_ID, op, `preflight failed: ${message}`);
  return { ok: false, error: message, state: 'error' };
}

function runOp(
  op: CrucixOp,
  inner: string | (() => Promise<void>),
  onSuccess: () => void,
): { ok: boolean; error?: string; state: CrucixOpState } {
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

  appendInstallLog(CRUCIX_PRODUCT_ID, op, 'started');

  if (typeof inner === 'function') {
    void inner().then(() => {
      onSuccess();
      s.state = 'success';
      appendInstallLog(CRUCIX_PRODUCT_ID, op, 'succeeded');
    }).catch((error) => {
      s.state = 'error';
      s.error = error instanceof Error ? error.message : 'Crucix operation failed.';
      appendInstallLog(CRUCIX_PRODUCT_ID, op, `failed: ${s.error}`);
    }).finally(() => { s.finishedAt = Date.now(); });
    return { ok: true, state: 'running' };
  }

  const child = spawn('bash', ['-lc', appStoreShellPrelude() + inner], {
    cwd: process.env.CORTEX_PROJECT_DIR || process.cwd(),
    env: appStoreNodeEnvironment({ ...process.env }),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  s.proc = child;

  child.stdout?.on('data', (d) => {
    const text = d.toString();
    pushLog(s, text);
    appendInstallLogOutput(CRUCIX_PRODUCT_ID, op, 'stdout', text);
  });
  child.stderr?.on('data', (d) => {
    const text = d.toString();
    pushLog(s, text);
    appendInstallLogOutput(CRUCIX_PRODUCT_ID, op, 'stderr', text);
  });

  child.on('error', (err) => {
    s.state = 'error';
    s.error = err.message;
    s.finishedAt = Date.now();
    s.proc = undefined;
    appendInstallLog(CRUCIX_PRODUCT_ID, op, `failed to start: ${err.message}`);
  });

  child.on('close', (code) => {
    s.proc = undefined;
    s.finishedAt = Date.now();
    if (code === 0) {
      try {
        onSuccess();
        s.state = 'success';
        appendInstallLog(CRUCIX_PRODUCT_ID, op, 'succeeded');
      } catch (e) {
        s.state = 'error';
        s.error = e instanceof Error ? e.message : `Failed to record ${op}`;
        appendInstallLog(CRUCIX_PRODUCT_ID, op, `succeeded but failed to record: ${s.error}`);
      }
    } else {
      s.state = 'error';
      // The preflight already caught the common causes, so surface the tail of
      // the real output instead of a bare exit code.
      const tail = s.log.filter((line) => line.trim()).slice(-3).join(' / ');
      s.error = s.error
        || `${op === 'uninstall' ? 'Uninstaller' : 'Installer'} exited with code ${code}${tail ? `: ${tail}` : ''}`;
      appendInstallLog(CRUCIX_PRODUCT_ID, op, `failed: exited with code ${code}`);
    }
  });

  return { ok: true, state: 'running' };
}

/**
 * Move a pre-fix install out of ~/.cortex-ai-sessions-w3i.
 *
 * That location silently breaks upstream's dashboard: `send`'s `dotfiles:
 * 'ignore'` default 404s every path with a dot-prefixed segment, so the
 * pre-first-sweep loading screen never renders (see the CRUCIX_DIR comment in
 * lib/paths.ts). Migrating preserves the checkout, saved keys, and skills so a
 * user who already installed does not have to clone again.
 *
 * Only runs when the destination is absent, so it can never clobber a newer
 * install, and a failure is non-fatal — the install below simply re-clones.
 */
function migrateLegacyCrucixInstall(): void {
  if (CRUCIX_DIR === CRUCIX_LEGACY_DIR) return;
  if (fs.existsSync(CRUCIX_DIR) || !fs.existsSync(CRUCIX_LEGACY_DIR)) return;
  try {
    fs.mkdirSync(path.dirname(CRUCIX_DIR), { recursive: true });
    fs.renameSync(CRUCIX_LEGACY_DIR, CRUCIX_DIR);
    appendInstallLog(CRUCIX_PRODUCT_ID, 'install', `migrated install from ${CRUCIX_LEGACY_DIR}`);
  } catch (error) {
    appendInstallLog(
      CRUCIX_PRODUCT_ID,
      'install',
      `could not migrate legacy install (will reinstall): ${(error as Error).message}`,
    );
  }
}

export function startCrucixInstall(): { ok: boolean; error?: string; state: CrucixOpState } {
  const current = store();
  if (current.state === 'running') return { ok: true, state: 'running' };

  migrateLegacyCrucixInstall();

  const preflightError = checkCrucixPrerequisites();
  if (preflightError) return failOp('install', preflightError);

  try {
    fs.mkdirSync(CRUCIX_DIR, { recursive: true, mode: 0o700 });
    try { fs.chmodSync(CRUCIX_DIR, 0o700); } catch {}
    fs.mkdirSync(CRUCIX_RUN_DIR, { recursive: true, mode: 0o700 });
    fs.mkdirSync(CRUCIX_SKILLS_DIR, { recursive: true, mode: 0o700 });
  } catch (error) {
    return failOp('install', error instanceof Error ? error.message : 'Could not create the Crucix data directory');
  }

  const inner = [
    'set -o pipefail',
    `ROOT=${JSON.stringify(CRUCIX_REPO_DIR)}`,
    `REV=${JSON.stringify(CRUCIX_REVISION)}`,
    'echo "[Cortex] Checking prerequisites."',
    preflightScript(configuredCrucixPort()),
    'echo',
    // Fetch exactly the pinned commit rather than cloning a branch, so a repair
    // converges on the pin instead of drifting to whatever master became.
    'echo "[Cortex] Fetching Crucix."',
    'mkdir -p "$ROOT"',
    'if [ ! -d "$ROOT/.git" ]; then git -C "$ROOT" init -q; fi',
    `git -C "$ROOT" remote get-url origin >/dev/null 2>&1 || git -C "$ROOT" remote add origin ${CRUCIX_REPO_URL}`,
    `git -C "$ROOT" remote set-url origin ${CRUCIX_REPO_URL}`,
    'git -C "$ROOT" fetch --depth 1 origin "$REV"',
    // reset --hard, not checkout: a previous install may have left the tree at a
    // different pin. Upstream is never modified by us, so nothing is lost.
    'git -C "$ROOT" reset --hard FETCH_HEAD',
    'echo "[Cortex] Checked out $REV."',
    'echo "[Cortex] Installing dependencies."',
    // --ignore-scripts: we never need upstream lifecycle scripts, and running
    // third-party postinstall hooks is the kind of thing an add-on should not do
    // silently. --omit=optional skips discord.js, which upstream only loads via
    // a dynamic import when Discord alerts are configured.
    'if [ -f "$ROOT/package-lock.json" ]; then',
    '  npm --prefix "$ROOT" ci --omit=dev --omit=optional --ignore-scripts',
    'else',
    '  npm --prefix "$ROOT" install --omit=dev --omit=optional --ignore-scripts',
    'fi',
    'echo "[Cortex] Crucix installed."',
  ].join('\n');

  const operation = process.platform === 'win32'
    ? () => installWindowsCrucix(CRUCIX_REPO_DIR, CRUCIX_REPO_URL, CRUCIX_REVISION, (text) => {
      pushLog(store(), text);
      appendInstallLogOutput(CRUCIX_PRODUCT_ID, 'install', 'stdout', text);
    }) : inner;
  return runOp('install', operation, () => {
    const nodeVersion = process.platform === 'win32'
      ? spawnSync(findNodeBin(), ['--version'], { encoding: 'utf8', timeout: 10_000, windowsHide: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } })
      : spawnSync('bash', ['-lc', `${appStoreShellPrelude()}node -v`], { encoding: 'utf8', timeout: 10_000 });
    const existing = getCrucixInstallRecord();
    const now = new Date().toISOString();
    writeRecord({
      ...existing,
      version: 1,
      revision: CRUCIX_REVISION,
      installedAt: existing.installedAt || now,
      updatedAt: now,
      nodeVersion: (nodeVersion.stdout || '').trim() || null,
      dependenciesInstalled: true,
      lastError: null,
    });
    setInstalledFlag(true);
  });
}

export function startCrucixUninstall(): { ok: boolean; error?: string; state: CrucixOpState } {
  const current = store();
  if (current.state === 'running') return { ok: true, state: 'running' };

  if (process.platform === 'win32') return runOp('uninstall', async () => {
    pushLog(store(), '[Cortex] Stopping Crucix.');
    const stopped = await stopCrucixService();
    if (stopped.supervisorRunning) throw new Error('Crucix is still running. Stop its service before removing it.');
    pushLog(store(), '[Cortex] Removing Crucix.');
    removeAppRoot(CRUCIX_DIR);
    pushLog(store(), '[Cortex] Crucix removed.');
  }, () => setInstalledFlag(false));

  // Removing the enabled-file sentinel first asks the supervisor to shut down
  // cleanly; the rm -rf below is what actually reclaims the disk. A missing
  // supervisor or checkout is not an error here — the flag still clears.
  const inner = [
    `ROOT=${JSON.stringify(CRUCIX_DIR)}`,
    `ENABLED=${JSON.stringify(`${CRUCIX_RUN_DIR}/enabled`)}`,
    `PIDFILE=${JSON.stringify(`${CRUCIX_RUN_DIR}/supervisor.pid`)}`,
    'echo "[Cortex] Stopping Crucix."',
    'rm -f "$ENABLED" || true',
    'if [ -f "$PIDFILE" ]; then',
    '  SUPERVISOR_PID=$(cat "$PIDFILE" 2>/dev/null || true)',
    '  if [ -n "$SUPERVISOR_PID" ]; then',
    '    for _ in 1 2 3 4 5 6 7 8 9 10; do kill -0 "$SUPERVISOR_PID" 2>/dev/null || break; sleep 0.5; done',
    '    kill -0 "$SUPERVISOR_PID" 2>/dev/null && kill "$SUPERVISOR_PID" 2>/dev/null || true',
    '  fi',
    'fi',
    'echo "[Cortex] Removing Crucix."',
    // Everything Crucix owns lives under CRUCIX_DIR, including the checkout,
    // saved API keys, and per-subscription skill credentials.
    'rm -rf "$ROOT"',
    'echo "[Cortex] Crucix removed."',
  ].join('\n');

  return runOp('uninstall', inner, () => setInstalledFlag(false));
}
