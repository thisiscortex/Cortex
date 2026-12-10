import fs from 'fs';
import path from 'path';
import { execFileSync, spawn } from 'child_process';
import { Worker } from 'worker_threads';
import { COMPUTER_CONTROL_RECORDINGS_DIR, SCRIPTS_DIR, findNodeBin } from './paths';

// App-side controller for the desktop action recorder (scripts/computer-mcp/
// recorder.mjs) so the UI's "Action macro" button records without involving an
// agent turn. Shares the recordings dir + state/sentinel protocol with the MCP
// server's start_recording/stop_recording tools, so a macro recorded from the
// button is replayable by any computer-control session (replay_recording) and
// vice versa.

const STATE_FILE = path.join(COMPUTER_CONTROL_RECORDINGS_DIR, '.recorder-state.json');
const STOP_FILE = path.join(COMPUTER_CONTROL_RECORDINGS_DIR, '.recorder-stop');
const LOG_FILE = path.join(COMPUTER_CONTROL_RECORDINGS_DIR, '.recorder.log');
const LIVE_FILE = path.join(COMPUTER_CONTROL_RECORDINGS_DIR, '.macro-live.json');
const REPLAY_STATE_FILE = path.join(COMPUTER_CONTROL_RECORDINGS_DIR, '.replay-state.json');
const LIVE_STALE_MS = 2000;
const REPLAY_TERMINAL_STALE_MS = 5000;

export interface ActionMacroStatus {
  recording: boolean;
  replaying?: boolean;
  name?: string;
  startedAt?: string;
  /** Present when the last recorder run already finished. */
  lastSaved?: { name: string; stepCount: number; durationMs: number };
  replay?: ActionMacroReplayStatus;
  live?: ActionMacroLiveStatus;
  recordings?: ActionMacroSummary[];
  permissions?: ActionMacroPermissionStatus;
  permissionPrompt?: ActionMacroPermissionPrompt;
  warning?: string;
  error?: string;
}

export interface ActionMacroLiveStatus {
  mode: 'recording' | 'replaying';
  updatedAt: number;
  action: {
    kind: 'click' | 'double_click' | 'drag' | 'scroll' | 'type_text' | 'press_key' | 'hold_key' | 'idle';
    label: string;
    x?: number;
    y?: number;
    x2?: number;
    y2?: number;
  };
  stepIndex?: number;
  stepCount?: number;
  recordingName?: string;
}

export interface ActionMacroReplayStatus {
  status: 'replaying' | 'done' | 'error';
  pid?: number;
  recordingName?: string;
  startedAt?: string;
  updatedAt?: number;
  endedAt?: string;
  stepIndex?: number;
  stepCount?: number;
  error?: string;
}

interface RecorderState {
  pid?: number;
  name?: string;
  startedAt?: string;
  status?: 'recording' | 'done' | 'error';
  stepCount?: number;
  durationMs?: number;
  error?: string;
}

function readLiveStatus(): ActionMacroLiveStatus | undefined {
  try {
    const live = JSON.parse(fs.readFileSync(LIVE_FILE, 'utf8')) as ActionMacroLiveStatus;
    if (!live || typeof live !== 'object') return undefined;
    if (live.mode !== 'recording' && live.mode !== 'replaying') return undefined;
    if (!live.action || typeof live.action.label !== 'string') return undefined;
    if (typeof live.updatedAt !== 'number' || Date.now() - live.updatedAt > LIVE_STALE_MS) return undefined;
    return live;
  } catch {
    return undefined;
  }
}

function readReplayState(): ActionMacroReplayStatus | null {
  try {
    const state = JSON.parse(fs.readFileSync(REPLAY_STATE_FILE, 'utf8')) as ActionMacroReplayStatus;
    if (state?.status !== 'replaying' && state?.endedAt) {
      const endedAt = Date.parse(state.endedAt);
      if (Number.isFinite(endedAt) && Date.now() - endedAt > REPLAY_TERMINAL_STALE_MS) return null;
    }
    return state;
  } catch {
    return null;
  }
}

function replayAlive(state: ActionMacroReplayStatus | null): boolean {
  return !!state && state.status === 'replaying' && pidAlive(state.pid);
}

export interface ActionMacroSummary {
  name: string;
  createdAt?: string;
  durationMs?: number;
  stepCount: number;
  stopReason?: string;
  error?: string;
}

export interface ActionMacroStep {
  delayMs?: number;
  tool?: string;
  args?: Record<string, unknown>;
}

export interface ActionMacroRecording {
  version?: number;
  name: string;
  createdAt?: string;
  endedAt?: string;
  durationMs?: number;
  platform?: string;
  stopReason?: string;
  meta?: Record<string, unknown>;
  steps: ActionMacroStep[];
}

export interface ActionMacroPermissionStatus {
  accessibility?: string;
  inputMonitoring?: string;
}

export interface ActionMacroPermissionPrompt {
  kind: 'accessibility' | 'inputMonitoring';
  settingsPane: 'accessibility' | 'inputMonitoring';
  status: string;
  step: 1 | 2;
  title: string;
  message: string;
  detail: string;
}

let permissionCache: { key: string; expiresAt: number; status?: ActionMacroPermissionStatus } | null = null;
let recorderWorker: Worker | null = null;

function emptyRecordingWarning(name?: string): string {
  const permissionDetail = recorderPermissionWarning();
  return [
    `Macro${name ? ` "${name}"` : ''} saved with 0 steps, so there is nothing to replay.`,
    permissionDetail || (
      process.platform === 'darwin'
        ? 'macOS permissions currently report authorized, but no input events reached the recorder. Record with real keyboard/mouse input in the Cortex app; scripted input from Terminal may be blocked by macOS.'
        : 'No input events reached the recorder. Record with real keyboard/mouse input while the recorder is running.'
    ),
  ].join(' ');
}

function currentProcessMacPermissions(): ActionMacroPermissionStatus | undefined {
  if (process.platform !== 'darwin') return undefined;
  try {
    const req = eval('require') as (id: string) => any;
    const permissions = req('@nut-tree-fork/node-mac-permissions');
    return {
      accessibility: permissions.getAuthStatus('accessibility'),
      inputMonitoring: permissions.getAuthStatus('input-monitoring'),
    };
  } catch {
    return undefined;
  }
}

function runtimeMacPermissions(nodeBin: string): ActionMacroPermissionStatus | undefined {
  const cacheKey = `${nodeBin}\0${process.cwd()}`;
  const now = Date.now();
  if (permissionCache && permissionCache.key === cacheKey && permissionCache.expiresAt > now) {
    return permissionCache.status;
  }

  let status = currentProcessMacPermissions();
  if (nodeBin && path.resolve(nodeBin) !== path.resolve(process.execPath)) {
    try {
      const script = [
        "const permissions = require('@nut-tree-fork/node-mac-permissions');",
        "const read = (type) => { try { return permissions.getAuthStatus(type); } catch (e) { return `error:${e?.message || e}`; } };",
        "process.stdout.write(JSON.stringify({ accessibility: read('accessibility'), inputMonitoring: read('input-monitoring') }));",
      ].join('');
      status = JSON.parse(execFileSync(nodeBin, ['-e', script], {
        cwd: process.cwd(),
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 3000,
      })) as ActionMacroPermissionStatus;
    } catch {
      status = currentProcessMacPermissions();
    }
  }

  permissionCache = { key: cacheKey, expiresAt: now + 2000, status };
  return status;
}

function macRecorderPermissions(nodeBin?: string): ActionMacroPermissionStatus | undefined {
  if (process.platform !== 'darwin') return undefined;
  try {
    return runtimeMacPermissions(nodeBin || findNodeBin());
  } catch {
    return currentProcessMacPermissions();
  }
}

function recorderPermissionWarning(status = macRecorderPermissions()): string {
  const prompt = nextRecorderPermissionPrompt(status);
  return prompt ? `${prompt.title}. ${prompt.message} ${prompt.detail}` : '';
}

function nextRecorderPermissionPrompt(status = macRecorderPermissions()): ActionMacroPermissionPrompt | undefined {
  if (process.platform !== 'darwin' || !status) return undefined;
  const accessibility = status.accessibility || 'unknown';
  if (accessibility !== 'authorized') {
    return {
      kind: 'accessibility',
      settingsPane: 'accessibility',
      status: accessibility,
      step: 1,
      title: 'Step 1: Grant Accessibility',
      message: `macOS reports Accessibility=${accessibility}. Cortex needs Accessibility before it can record clicks and keyboard shortcuts.`,
      detail: 'Open System Settings -> Privacy & Security -> Accessibility, enable Cortex, then quit and reopen Cortex. After reopening, try Action macro again and Cortex will check the next permission.',
    };
  }
  const inputMonitoring = status.inputMonitoring || 'unknown';
  if (inputMonitoring !== 'authorized') {
    return {
      kind: 'inputMonitoring',
      settingsPane: 'inputMonitoring',
      status: inputMonitoring,
      step: 2,
      title: 'Step 2: Grant Input Monitoring',
      message: `macOS reports Input Monitoring=${inputMonitoring}. Cortex needs Input Monitoring to receive keyboard and mouse events.`,
      detail: 'Open System Settings -> Privacy & Security -> Input Monitoring, enable Cortex, then quit and reopen Cortex. After reopening, start Action macro again.',
    };
  }
  return undefined;
}

function assertRecorderPermissions(nodeBin?: string) {
  const warning = recorderPermissionWarning(macRecorderPermissions(nodeBin));
  if (warning) throw new Error(`Action macro recording is blocked. ${warning}`);
}

function readState(): RecorderState | null {
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) as RecorderState;
  } catch {
    return null;
  }
}

function pidAlive(pid?: number): boolean {
  if (!Number.isInteger(pid) || !pid || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function recorderAlive(state: RecorderState | null): boolean {
  if (!state || state.status !== 'recording') return false;
  if (state.pid === process.pid) return !!recorderWorker;
  return pidAlive(state.pid);
}

function shouldUseWorkerRecorder(): boolean {
  // The packaged macOS app's utility process can hold TCC permissions while a
  // detached ELECTRON_RUN_AS_NODE child can be treated as a separate client.
  // Run the UI recorder in-process there so it uses the authorized app identity.
  return process.platform === 'darwin' && !!process.env.CORTEX_NODE_BIN;
}

function logTail(): string {
  try {
    const text = fs.readFileSync(LOG_FILE, 'utf8').trim();
    return text ? text.slice(-400) : '';
  } catch {
    return '';
  }
}

function recorderStartError(detail: string): string {
  const cleanDetail = detail.trim() || 'no recorder state appeared';
  const hint = /ERR_MODULE_NOT_FOUND|Cannot find package|Cannot find module/i.test(cleanDetail)
    ? 'The packaged app is missing a recorder dependency; rebuild/reinstall Cortex and try again.'
    : 'On macOS, grant Accessibility and Input Monitoring to Cortex, then relaunch the app.';
  return `Recorder failed to start: ${cleanDetail}. ${hint}`;
}

function slugifyRecordingName(value: string): string {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 64);
}

function recordingEntries(): string[] {
  try {
    return fs.readdirSync(COMPUTER_CONTROL_RECORDINGS_DIR)
      .filter((file) => file.endsWith('.json') && !file.startsWith('.'));
  } catch {
    return [];
  }
}

function resolveRecordingFile(name: string): { slug: string; file: string } {
  const requested = String(name || '').trim();
  const slug = slugifyRecordingName(requested);
  if (!slug) throw new Error('Recording name is required.');

  const direct = path.join(COMPUTER_CONTROL_RECORDINGS_DIR, `${slug}.json`);
  if (fs.existsSync(direct)) return { slug, file: direct };

  for (const entry of recordingEntries()) {
    const file = path.join(COMPUTER_CONTROL_RECORDINGS_DIR, entry);
    const fallbackName = entry.replace(/\.json$/, '');
    try {
      const data = JSON.parse(fs.readFileSync(file, 'utf8'));
      const dataName = typeof data.name === 'string' && data.name ? data.name : fallbackName;
      if (dataName === requested || slugifyRecordingName(dataName) === slug) {
        return { slug: fallbackName, file };
      }
    } catch {}
  }

  throw new Error(`No macro recording named "${slug}".`);
}

export function listActionMacros(): ActionMacroSummary[] {
  const entries = recordingEntries();

  const summaries = entries.map((entry): ActionMacroSummary => {
    const name = entry.replace(/\.json$/, '');
    try {
      const data = JSON.parse(fs.readFileSync(path.join(COMPUTER_CONTROL_RECORDINGS_DIR, entry), 'utf8'));
      return {
        name: typeof data.name === 'string' && data.name ? data.name : name,
        createdAt: typeof data.createdAt === 'string' ? data.createdAt : undefined,
        durationMs: typeof data.durationMs === 'number' ? data.durationMs : undefined,
        stepCount: Array.isArray(data.steps) ? data.steps.length : 0,
        stopReason: typeof data.stopReason === 'string' ? data.stopReason : undefined,
      };
    } catch (e: any) {
      return {
        name,
        stepCount: 0,
        error: e?.message || 'Could not read recording',
      };
    }
  });

  return summaries
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
    .slice(0, 25);
}

export function readActionMacro(name: string): ActionMacroRecording {
  const { file, slug } = resolveRecordingFile(name);
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(data.steps)) {
    throw new Error(`Macro recording "${slug}" has no steps array.`);
  }
  return {
    version: typeof data.version === 'number' ? data.version : undefined,
    name: typeof data.name === 'string' && data.name ? data.name : slug,
    createdAt: typeof data.createdAt === 'string' ? data.createdAt : undefined,
    endedAt: typeof data.endedAt === 'string' ? data.endedAt : undefined,
    durationMs: typeof data.durationMs === 'number' ? data.durationMs : undefined,
    platform: typeof data.platform === 'string' ? data.platform : undefined,
    stopReason: typeof data.stopReason === 'string' ? data.stopReason : undefined,
    meta: data.meta && typeof data.meta === 'object' && !Array.isArray(data.meta) ? data.meta : undefined,
    steps: data.steps,
  };
}

export function deleteActionMacro(name: string): { deleted: string; recordings: ActionMacroSummary[] } {
  const recording = readActionMacro(name);
  const { file } = resolveRecordingFile(recording.name);
  fs.unlinkSync(file);
  const state = readState();
  if (state?.name === recording.name) {
    try {
      fs.unlinkSync(STATE_FILE);
    } catch {}
  }
  return { deleted: recording.name, recordings: listActionMacros() };
}

export function renameActionMacro(
  name: string,
  newName: string,
): { renamed: string; recording: ActionMacroRecording; recordings: ActionMacroSummary[] } {
  const source = resolveRecordingFile(name);
  const nextSlug = slugifyRecordingName(newName);
  if (!nextSlug) throw new Error('New recording name is required.');
  const nextFile = path.join(COMPUTER_CONTROL_RECORDINGS_DIR, `${nextSlug}.json`);
  // Both paths are path.join results on the same directory, so compare them
  // directly: path.resolve() on this pattern made Next's file tracer pack every
  // *.json in the build checkout (including private session state) into the app.
  const renaming = source.file !== nextFile;
  if (renaming && fs.existsSync(nextFile)) {
    throw new Error(`A macro recording named "${nextSlug}" already exists.`);
  }

  const data = JSON.parse(fs.readFileSync(source.file, 'utf8'));
  const previousName = typeof data.name === 'string' && data.name ? data.name : source.slug;
  data.name = nextSlug;
  fs.writeFileSync(source.file, JSON.stringify(data, null, 2));
  if (renaming) fs.renameSync(source.file, nextFile);

  const state = readState();
  if (state?.name === previousName || state?.name === source.slug) {
    try {
      fs.writeFileSync(STATE_FILE, JSON.stringify({ ...state, name: nextSlug }, null, 2));
    } catch {}
  }

  return {
    renamed: previousName,
    recording: readActionMacro(nextSlug),
    recordings: listActionMacros(),
  };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForState(
  predicate: (state: RecorderState) => boolean,
  timeoutMs: number,
): Promise<RecorderState | null> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const state = readState();
    if (state && predicate(state)) return state;
    if (Date.now() >= deadline) return state;
    await sleep(150);
  }
}

export function actionMacroStatus(): ActionMacroStatus {
  const state = readState();
  const replay = readReplayState();
  const live = readLiveStatus();
  const recordings = listActionMacros();
  const permissions = macRecorderPermissions();
  const permissionPrompt = nextRecorderPermissionPrompt(permissions);
  const permissionWarning = recorderPermissionWarning(permissions);
  const replaying = replayAlive(replay);
  const replayStatus = replay ? { replay, replaying } : { replaying };
  const liveStatus = live ? { live } : {};
  if (!state) {
    return {
      recording: false,
      recordings,
      permissions,
      ...(permissionPrompt ? { permissionPrompt } : {}),
      ...replayStatus,
      ...liveStatus,
      ...(permissionWarning ? { warning: permissionWarning } : {}),
    };
  }
  if (state.status === 'recording' && recorderAlive(state)) {
    return {
      recording: true,
      name: state.name,
      startedAt: state.startedAt,
      recordings,
      permissions,
      ...(permissionPrompt ? { permissionPrompt } : {}),
      ...replayStatus,
      ...liveStatus,
    };
  }
  if (state.status === 'done' && state.name) {
    const stepCount = state.stepCount ?? 0;
    return {
      recording: false,
      lastSaved: {
        name: state.name,
        stepCount,
        durationMs: state.durationMs ?? 0,
      },
      recordings,
      permissions,
      ...(permissionPrompt ? { permissionPrompt } : {}),
      ...replayStatus,
      ...liveStatus,
      ...(stepCount === 0 ? { warning: emptyRecordingWarning(state.name) } : {}),
      ...(stepCount !== 0 && permissionWarning ? { warning: permissionWarning } : {}),
    };
  }
  if (state.status === 'error') {
    return {
      recording: false,
      recordings,
      permissions,
      ...(permissionPrompt ? { permissionPrompt } : {}),
      error: state.error,
      ...replayStatus,
      ...liveStatus,
    };
  }
  return {
    recording: false,
    recordings,
    permissions,
    ...(permissionPrompt ? { permissionPrompt } : {}),
    ...replayStatus,
    ...liveStatus,
    ...(permissionWarning ? { warning: permissionWarning } : {}),
  };
}

export async function startActionMacro(name?: string): Promise<ActionMacroStatus> {
  const nodeBin = findNodeBin();
  assertRecorderPermissions(nodeBin);
  const existing = readState();
  if (recorderAlive(existing)) {
    throw new Error(`Already recording "${existing?.name || 'unnamed'}" — stop it first.`);
  }

  const recorderPath = path.join(SCRIPTS_DIR, 'computer-mcp', 'recorder.mjs');
  if (!fs.existsSync(recorderPath)) throw new Error('recorder.mjs not found — computer-control scripts missing.');

  fs.mkdirSync(COMPUTER_CONTROL_RECORDINGS_DIR, { recursive: true });
  // A stale sentinel would stop the new recorder instantly; a stale state file
  // would satisfy the readiness wait below with the previous run's data.
  for (const stale of [STOP_FILE, STATE_FILE, LIVE_FILE, REPLAY_STATE_FILE]) {
    try {
      fs.unlinkSync(stale);
    } catch {}
  }

  const args = [recorderPath, '--dir', COMPUTER_CONTROL_RECORDINGS_DIR];
  if (name) args.push('--name', name);

  let state: RecorderState | null;
  if (shouldUseWorkerRecorder()) {
    const log = fs.createWriteStream(LOG_FILE, { flags: 'w' });
    const worker = new Worker(recorderPath, {
      argv: args.slice(1),
      stdout: true,
      stderr: true,
    });
    recorderWorker = worker;
    worker.stdout?.pipe(log, { end: false });
    worker.stderr?.pipe(log, { end: false });
    worker.once('exit', () => {
      if (recorderWorker === worker) recorderWorker = null;
      log.end();
    });
    worker.unref();
    state = await waitForState((s) => s.pid === process.pid && s.status !== undefined, 3000);
  } else {
    const logFd = fs.openSync(LOG_FILE, 'w');
    let child;
    try {
      child = spawn(nodeBin, args, {
        detached: true,
        stdio: ['ignore', logFd, logFd],
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
        windowsHide: true,
      });
      child.unref();
    } finally {
      fs.closeSync(logFd);
    }
    state = await waitForState((s) => s.pid === child.pid, 3000);
    if (state?.pid !== child.pid) state = null;
  }

  if (!state || state.status === 'error') {
    const detail = state?.error || logTail() || 'no recorder state appeared';
    throw new Error(recorderStartError(detail));
  }
  return { recording: true, name: state.name, startedAt: state.startedAt, permissions: macRecorderPermissions() };
}

export async function stopActionMacro(): Promise<ActionMacroStatus> {
  let state = readState();
  if (!state) throw new Error('No macro recording found.');
  if (state.status === 'recording' && !recorderAlive(state)) {
    throw new Error(`The recorder died before saving. ${logTail()}`.trim());
  }

  if (state.status === 'recording') {
    fs.writeFileSync(STOP_FILE, JSON.stringify({ ts: new Date().toISOString(), source: 'action-macro-button' }));
    state = await waitForState((s) => s.status !== 'recording', 7000);
    if (state?.status === 'recording' && recorderAlive(state)) {
      if (state.pid === process.pid) {
        await recorderWorker?.terminate().catch(() => undefined);
      } else {
        try {
          process.kill(state.pid!, 'SIGTERM');
        } catch {}
      }
      state = await waitForState((s) => s.status !== 'recording', 2000);
    }
  }
  if (!state || state.status !== 'done' || !state.name) {
    if (state?.status === 'recording' && !recorderAlive(state)) {
      throw new Error(`The recorder exited before saving. ${logTail()}`.trim());
    }
    throw new Error(`Recording did not finalize: ${state?.error || state?.status || 'unknown'}. ${logTail()}`.trim());
  }
  const stepCount = state.stepCount ?? 0;
  return {
    recording: false,
    lastSaved: {
      name: state.name,
      stepCount,
      durationMs: state.durationMs ?? 0,
    },
    recordings: listActionMacros(),
    permissions: macRecorderPermissions(),
    ...(stepCount === 0 ? { warning: emptyRecordingWarning(state.name) } : {}),
  };
}
