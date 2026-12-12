import { spawn, type ChildProcess } from 'child_process';
import { appStoreNodeEnvironment, appStoreShellPrelude } from './appstore/node-runtime';
import path from 'path';
import { loadSettings, saveSettings } from './settings';
import { OPENMONTAGE_PRODUCT_ID } from './appstore';
import { OPENMONTAGE_DIR } from './paths';
import { appendInstallLog, appendInstallLogOutput } from './install-log';
import { installWindowsOpenMontage } from './openmontage-windows-install';
import { removeAppRoot } from './appstore/engine/removal';

// The bootstrap installer for OpenMontage (https://github.com/calesthio/OpenMontage,
// AGPLv3). It's a public repo, so unlike Callbot this needs no token and no sudo
// elevation — it just clones into OPENMONTAGE_DIR and runs `make setup`.
const OPENMONTAGE_REPO_URL = 'https://github.com/calesthio/OpenMontage.git';

/** If `cwd` is inside the OpenMontage checkout, a system-prompt hint telling
 *  the agent to read its onboarding guide before doing video-production work.
 *  Null when the session isn't rooted there. */
export function openmontageSystemPromptHint(cwd: string): string | null {
  const resolved = path.resolve(cwd);
  if (resolved !== OPENMONTAGE_DIR && !resolved.startsWith(OPENMONTAGE_DIR + path.sep)) return null;
  return (
    `OpenMontage (an agentic video-production toolkit) is installed at ${OPENMONTAGE_DIR}, and this ` +
    `session's working directory is inside it. Before doing any video-production work, read ` +
    `${OPENMONTAGE_DIR}/AGENT_GUIDE.md first and follow it as the operating contract.`
  );
}

const MAX_LOG_LINES = 200;

export type OpenMontageOp = 'install' | 'uninstall';
export type OpenMontageOpState = 'idle' | 'running' | 'success' | 'error';

interface OpenMontageOpStore {
  op: OpenMontageOp | null;
  state: OpenMontageOpState;
  startedAt: number | null;
  finishedAt: number | null;
  error: string | null;
  log: string[];
  proc?: ChildProcess;
}

// Survive Next.js hot-module reloads by anchoring to the global object.
declare global {
  // eslint-disable-next-line no-var
  var __openmontageOp: OpenMontageOpStore | undefined;
}

function store(): OpenMontageOpStore {
  if (!global.__openmontageOp) {
    global.__openmontageOp = {
      op: null,
      state: 'idle',
      startedAt: null,
      finishedAt: null,
      error: null,
      log: [],
    };
  }
  return global.__openmontageOp;
}

function pushLog(s: OpenMontageOpStore, chunk: string) {
  for (const line of chunk.split(/\r?\n/)) {
    const trimmed = line.trimEnd();
    if (trimmed) s.log.push(trimmed);
  }
  if (s.log.length > MAX_LOG_LINES) s.log.splice(0, s.log.length - MAX_LOG_LINES);
}

function setInstalledFlag(installed: boolean) {
  const current = loadSettings();
  const next = { ...current.installedProducts };
  if (installed) next[OPENMONTAGE_PRODUCT_ID] = true;
  else delete next[OPENMONTAGE_PRODUCT_ID];
  saveSettings({ ...current, installedProducts: next });
}

// Ordered phases per operation. Each marker is a substring the script prints; the
// furthest marker seen in the log drives a real, monotonic progress percentage.
type Phase = { match: string; progress: number; label: string };

const INSTALL_PHASES: Phase[] = [
  { match: '[Cortex] Checking prerequisites', progress: 8, label: 'Checking prerequisites' },
  { match: '[Cortex] Updating existing checkout', progress: 18, label: 'Fetching source' },
  { match: '[Cortex] Cloning OpenMontage', progress: 18, label: 'Fetching source' },
  { match: 'Resolving deltas', progress: 30, label: 'Fetching source' },
  { match: '[Cortex] Running make setup', progress: 40, label: 'Running setup (make setup)' },
  { match: '[Cortex] Running setup.', progress: 40, label: 'Running setup' },
  { match: 'Collecting ', progress: 55, label: 'Installing Python dependencies' },
  { match: 'Successfully installed', progress: 70, label: 'Installing Python dependencies' },
  { match: 'added ', progress: 82, label: 'Installing Node dependencies' },
  { match: '[Cortex] OpenMontage installed', progress: 95, label: 'Finalizing' },
];

const UNINSTALL_PHASES: Phase[] = [
  { match: '[Cortex] Removing OpenMontage checkout', progress: 40, label: 'Removing files' },
  { match: '[Cortex] OpenMontage removed', progress: 95, label: 'Finalizing' },
];

function computeProgressAndPhase(s: OpenMontageOpStore): { progress: number; phase: string } {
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

export interface OpenMontageOpStatus {
  op: OpenMontageOp | null;
  state: OpenMontageOpState;
  progress: number;
  phase: string;
  startedAt: number | null;
  finishedAt: number | null;
  error: string | null;
  log: string[];
}

export function getOpenMontageOpStatus(): OpenMontageOpStatus {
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

function runOp(
  op: OpenMontageOp,
  inner: string | (() => Promise<void>),
  onSuccess: () => void,
): { ok: boolean; error?: string; state: OpenMontageOpState } {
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

  appendInstallLog(OPENMONTAGE_PRODUCT_ID, op, 'started');

  if (typeof inner === 'function') {
    void inner().then(() => {
      onSuccess();
      s.state = 'success';
      appendInstallLog(OPENMONTAGE_PRODUCT_ID, op, 'succeeded');
    }).catch((error) => {
      s.state = 'error';
      s.error = error instanceof Error ? error.message : 'OpenMontage operation failed.';
      appendInstallLog(OPENMONTAGE_PRODUCT_ID, op, `failed: ${s.error}`);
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
    appendInstallLogOutput(OPENMONTAGE_PRODUCT_ID, op, 'stdout', text);
  });
  child.stderr?.on('data', (d) => {
    const text = d.toString();
    pushLog(s, text);
    appendInstallLogOutput(OPENMONTAGE_PRODUCT_ID, op, 'stderr', text);
  });

  child.on('error', (err) => {
    s.state = 'error';
    s.error = err.message;
    s.finishedAt = Date.now();
    s.proc = undefined;
    appendInstallLog(OPENMONTAGE_PRODUCT_ID, op, `failed to start: ${err.message}`);
  });

  child.on('close', (code) => {
    s.proc = undefined;
    s.finishedAt = Date.now();
    if (code === 0) {
      try {
        onSuccess();
        s.state = 'success';
        appendInstallLog(OPENMONTAGE_PRODUCT_ID, op, 'succeeded');
      } catch (e) {
        s.state = 'error';
        s.error = e instanceof Error ? e.message : `Failed to record ${op}`;
        appendInstallLog(OPENMONTAGE_PRODUCT_ID, op, `succeeded but failed to record: ${s.error}`);
      }
    } else {
      s.state = 'error';
      s.error = s.error || `${op === 'uninstall' ? 'Uninstaller' : 'Installer'} exited with code ${code}`;
      appendInstallLog(OPENMONTAGE_PRODUCT_ID, op, `failed: exited with code ${code}`);
    }
  });

  return { ok: true, state: 'running' };
}

export function startOpenMontageInstall(): { ok: boolean; error?: string; state: OpenMontageOpState } {
  if (process.platform === 'win32') return runOp('install', () => installWindowsOpenMontage(OPENMONTAGE_DIR, OPENMONTAGE_REPO_URL, (text) => {
    pushLog(store(), text);
    appendInstallLogOutput(OPENMONTAGE_PRODUCT_ID, 'install', 'stdout', text);
  }), () => setInstalledFlag(true));
  // OpenMontage requires Python 3.10+ and Node 18+, but version gating is left to
  // `make setup` itself — its own error output lands in the live install log.
  const inner = [
    'set -o pipefail',
    `ROOT=${JSON.stringify(OPENMONTAGE_DIR)}`,
    'echo "[Cortex] Checking prerequisites."',
    'MISSING=""',
    'for tool in git make python3 node; do',
    '  command -v "$tool" >/dev/null 2>&1 || MISSING="$MISSING $tool"',
    'done',
    'if [ -n "$MISSING" ]; then',
    '  echo "[Cortex] Missing required tools:$MISSING. Install them and retry." >&2',
    '  exit 1',
    'fi',
    'mkdir -p "$(dirname "$ROOT")"',
    'if [ -d "$ROOT/.git" ]; then',
    '  echo "[Cortex] Updating existing checkout."',
    '  git -C "$ROOT" pull --ff-only',
    'else',
    '  echo "[Cortex] Cloning OpenMontage."',
    `  git clone ${OPENMONTAGE_REPO_URL} "$ROOT"`,
    'fi',
    // The Makefile defaults to whichever `python3` is first on PATH, which is
    // Apple's 3.9 on a stock Mac. Hand it the newest interpreter that satisfies
    // its 3.10+ requirement so a Homebrew/pyenv Python is used when present.
    'PY=""',
    'for cand in python3.13 python3.12 python3.11 python3.10; do',
    '  if command -v "$cand" >/dev/null 2>&1; then PY="$(command -v "$cand")"; break; fi',
    'done',
    'echo "[Cortex] Running make setup."',
    'if [ -n "$PY" ]; then',
    '  echo "[Cortex] Using $PY."',
    '  make -C "$ROOT" setup BASE_PYTHON="$PY" || { echo "[Cortex] make setup failed." >&2; exit 1; }',
    'else',
    '  make -C "$ROOT" setup || { echo "[Cortex] make setup failed." >&2; exit 1; }',
    'fi',
    'echo "[Cortex] OpenMontage installed."',
  ].join('\n');
  return runOp('install', inner, () => setInstalledFlag(true));
}

export function startOpenMontageUninstall(): { ok: boolean; error?: string; state: OpenMontageOpState } {
  if (process.platform === 'win32') return runOp('uninstall', async () => {
    pushLog(store(), '[Cortex] Removing OpenMontage checkout.');
    removeAppRoot(OPENMONTAGE_DIR);
    pushLog(store(), '[Cortex] OpenMontage removed.');
  }, () => setInstalledFlag(false));
  const inner = [
    `ROOT=${JSON.stringify(OPENMONTAGE_DIR)}`,
    'echo "[Cortex] Removing OpenMontage checkout."',
    'rm -rf "$ROOT"',
    'echo "[Cortex] OpenMontage removed."',
  ].join('\n');
  return runOp('uninstall', inner, () => setInstalledFlag(false));
}
