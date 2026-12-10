import fs from 'fs';
import path from 'path';
import type { IPty } from 'node-pty';
import { scrubLocalConciergeProviderEnvironment } from '../local-concierge/mcp';
import { ensureNodePtySpawnHelperExecutable, loadNodePty } from '../node-pty-runtime';
import { CLAUDE_NO_AUTO_UPDATE_ENV, CLAUDE_REMOTE_CONTROL_PID_FILE, findClaudeBin } from '../paths';
import {
  clearSidecarPidFile,
  reapOrphanedSidecar,
  terminateProcessGroup,
  writeSidecarPidFile,
} from '../sidecar-process';
import { loadRemoteControlConfig, normalizeRemoteControlConfig, saveRemoteControlConfig } from './config';
import { interpretRemoteControlLines, remoteControlArgs, terminalChunkToLines } from './output';
import type {
  RemoteControlConfig,
  RemoteControlErrorCode,
  RemoteControlPhase,
  RemoteControlStatus,
} from './types';

/**
 * Supervises one `claude remote-control` server in a pty.
 *
 * A pty rather than a pipe: the CLI is interactive and exits silently without a
 * terminal. The pty also gives the orphan guard the messenger sidecars need a
 * script for — when this server dies the pty master closes and the CLI gets
 * SIGHUP. Exit cleanup and the pid file (layers 2 and 3 of sidecar-process)
 * cover the rest.
 *
 * Yes/no questions (first-run consent, folder trust) are never answered by
 * Cortex: they surface as `awaiting_confirmation` and the user answers in
 * Settings.
 */

/** Marker proving a recorded pid is still our server before it is signalled. */
const PROCESS_MARKER = 'remote-control --spawn';
const LOG_LIMIT = 200;
const PROMPT_TAIL = 8;
const RESTART_BASE_MS = 5_000;
const RESTART_MAX_MS = 5 * 60_000;
const STOP_GRACE_MS = 4_000;
/** Errors a restart cannot fix; the user has to act first. */
const TERMINAL_ERRORS: ReadonlySet<RemoteControlErrorCode> = new Set([
  'not_logged_in', 'subscription_required', 'claude_not_installed', 'directory_missing', 'pty_unavailable', 'declined',
]);

interface ManagerState {
  pty: IPty | null;
  phase: RemoteControlPhase;
  lines: string[];
  environmentUrl: string | null;
  label: string | null;
  capacity: string | null;
  prompt: string[] | null;
  errorCode: RemoteControlErrorCode | null;
  error: string | null;
  stopping: boolean;
  /** The user answered No to the CLI's question; its exit is final, not a crash. */
  declined: boolean;
  /** Start again once the current process exits (a config change while running). */
  restartAfterExit: boolean;
  restartTimer: NodeJS.Timeout | null;
  restartAt: number | null;
  restartAttempts: number;
  reaped: boolean;
  unregisterExit: (() => void) | null;
}

declare global {
  var __cortexClaudeRemoteControl: ManagerState | undefined;
}

function state(): ManagerState {
  global.__cortexClaudeRemoteControl ??= {
    pty: null,
    phase: 'stopped',
    lines: [],
    environmentUrl: null,
    label: null,
    capacity: null,
    prompt: null,
    errorCode: null,
    error: null,
    stopping: false,
    declined: false,
    restartAfterExit: false,
    restartTimer: null,
    restartAt: null,
    restartAttempts: 0,
    reaped: false,
    unregisterExit: null,
  };
  return global.__cortexClaudeRemoteControl;
}

export function getRemoteControlStatus(): RemoteControlStatus {
  const s = state();
  return {
    config: loadRemoteControlConfig(),
    phase: s.phase,
    pid: s.pty?.pid ?? null,
    environmentUrl: s.environmentUrl,
    label: s.label,
    capacity: s.capacity,
    prompt: s.phase === 'awaiting_confirmation' ? s.prompt : null,
    errorCode: s.errorCode,
    error: s.error,
    restartAt: s.restartAt,
    log: s.lines.slice(-LOG_LIMIT),
  };
}

/** Saves the config and reconciles the running server with it. */
export function updateRemoteControlConfig(patch: Partial<RemoteControlConfig>): RemoteControlStatus {
  const previous = loadRemoteControlConfig();
  const next = saveRemoteControlConfig(normalizeRemoteControlConfig({ ...previous, ...patch }));
  const s = state();
  if (!next.enabled) {
    stopServer();
  } else if (!s.pty) {
    s.restartAttempts = 0;
    clearRestartTimer();
    startServer(next);
  } else if (
    previous.directory !== next.directory
    || previous.spawnMode !== next.spawnMode
    || previous.permissionMode !== next.permissionMode
  ) {
    s.restartAfterExit = true;
    stopServer({ keepRestartIntent: true });
  }
  return getRemoteControlStatus();
}

/** Answers the CLI's open yes/no question. Returns false when none is open. */
export function answerRemoteControlPrompt(yes: boolean): boolean {
  const s = state();
  if (s.phase !== 'awaiting_confirmation' || !s.pty) return false;
  s.pty.write(yes ? 'y\r' : 'n\r');
  if (!yes) s.declined = true;
  s.prompt = null;
  setPhase('connecting');
  return true;
}

/** Called once at server boot: honours a persisted "enabled". */
export function resumeRemoteControlIfEnabled(): void {
  const config = loadRemoteControlConfig();
  if (config.enabled && !state().pty) startServer(config);
}

function setPhase(phase: RemoteControlPhase): void {
  state().phase = phase;
}

function setError(code: RemoteControlErrorCode, message: string): void {
  const s = state();
  s.errorCode = code;
  s.error = message;
  setPhase('error');
}

function clearRestartTimer(): void {
  const s = state();
  if (s.restartTimer) clearTimeout(s.restartTimer);
  s.restartTimer = null;
  s.restartAt = null;
}

const ERROR_RANK: Partial<Record<RemoteControlErrorCode, number>> = {
  exited: 1,
  subscription_required: 2,
  not_logged_in: 3,
};

function errorRank(code: RemoteControlErrorCode | null): number {
  return code ? ERROR_RANK[code] ?? 0 : 0;
}

function appendLines(lines: string[]): void {
  const s = state();
  for (const line of lines) {
    // Spinner frames redraw the same text with a different glyph; compare
    // without leading symbols so the log keeps one line per message.
    const key = line.replace(/^[^\p{L}\p{N}]+/u, '');
    const last = s.lines[s.lines.length - 1];
    if (last !== undefined && last.replace(/^[^\p{L}\p{N}]+/u, '') === key) continue;
    s.lines.push(line);
  }
  if (s.lines.length > LOG_LIMIT * 2) s.lines.splice(0, s.lines.length - LOG_LIMIT);
}

function onOutput(chunk: string): void {
  const s = state();
  const fresh = terminalChunkToLines(chunk);
  if (fresh.length === 0) return;
  appendLines(fresh);

  const signals = interpretRemoteControlLines(fresh);
  if (signals.environmentUrl) s.environmentUrl = signals.environmentUrl;
  if (signals.capacity) s.capacity = signals.capacity;
  // The CLI prints a login error as several lines that can arrive in separate
  // chunks; a later, less specific line must not replace the first.
  if (signals.error && errorRank(signals.error.code) >= errorRank(s.errorCode)) {
    s.errorCode = signals.error.code;
    s.error = signals.error.message;
  }
  if (signals.readyLabel) {
    s.label = signals.readyLabel;
    s.restartAttempts = 0;
    s.errorCode = null;
    s.error = null;
    setPhase('ready');
  } else if (signals.connecting) {
    setPhase('connecting');
  }

  // A question may have been drawn across chunks, so read it from the tail.
  const prompt = interpretRemoteControlLines(s.lines.slice(-PROMPT_TAIL)).prompt;
  if (prompt) {
    s.prompt = prompt;
    setPhase('awaiting_confirmation');
  } else if (s.phase === 'awaiting_confirmation') {
    s.prompt = null;
    setPhase('connecting');
  }
}

function startServer(config: RemoteControlConfig): void {
  const s = state();
  if (s.pty) return;
  clearRestartTimer();
  s.stopping = false;
  s.declined = false;
  s.restartAfterExit = false;
  s.errorCode = null;
  s.error = null;
  s.prompt = null;
  s.environmentUrl = null;
  s.label = null;
  s.capacity = null;

  if (!s.reaped) {
    s.reaped = true;
    // A server left by a previous app run holds this machine's registration;
    // starting beside it would register twice.
    if (reapOrphanedSidecar(CLAUDE_REMOTE_CONTROL_PID_FILE, PROCESS_MARKER, 'Claude Remote Control server')) {
      scheduleRestart(1_500);
      return;
    }
  }

  const directory = config.directory;
  if (!directory || !isDirectory(directory)) {
    setError('directory_missing', directory ? `Folder not found: ${directory}` : 'Choose a folder for Remote Control.');
    return;
  }

  const claudeBin = findClaudeBin();
  if (path.isAbsolute(claudeBin) && !fs.existsSync(claudeBin)) {
    setError('claude_not_installed', `Claude Code CLI not found at ${claudeBin}.`);
    return;
  }

  let pty: IPty;
  try {
    ensureNodePtySpawnHelperExecutable();
    pty = loadNodePty().spawn(claudeBin, remoteControlArgs(config), {
      name: 'xterm-256color',
      cols: 120,
      rows: 40,
      cwd: directory,
      env: scrubLocalConciergeProviderEnvironment({ ...process.env, ...CLAUDE_NO_AUTO_UPDATE_ENV }) as Record<string, string>,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const code: RemoteControlErrorCode = /ENOENT|not found|No such file/i.test(message) ? 'claude_not_installed' : 'pty_unavailable';
    setError(code, message);
    return;
  }

  s.pty = pty;
  s.lines = [];
  setPhase('connecting');
  writeSidecarPidFile(CLAUDE_REMOTE_CONTROL_PID_FILE, pty, PROCESS_MARKER);
  const pid = pty.pid;
  const onParentExit = () => terminateProcessGroup(pid);
  process.once('exit', onParentExit);
  s.unregisterExit = () => process.off('exit', onParentExit);

  pty.onData(onOutput);
  pty.onExit(({ exitCode }) => onServerExit(pty, exitCode));
}

function onServerExit(pty: IPty, exitCode: number): void {
  const s = state();
  if (s.pty !== pty) return;
  s.pty = null;
  s.unregisterExit?.();
  s.unregisterExit = null;
  clearSidecarPidFile(CLAUDE_REMOTE_CONTROL_PID_FILE);
  s.prompt = null;

  if (s.restartAfterExit) {
    s.restartAfterExit = false;
    const config = loadRemoteControlConfig();
    if (config.enabled) {
      startServer(config);
      return;
    }
  }
  if (s.stopping) {
    s.stopping = false;
    s.errorCode = null;
    s.error = null;
    setPhase('stopped');
    return;
  }
  if (s.declined) {
    // Restarting would only ask the same question again. Turn the toggle off
    // so a declined server also stays off across app restarts.
    s.declined = false;
    saveRemoteControlConfig({ ...loadRemoteControlConfig(), enabled: false });
    setError('declined', s.lines[s.lines.length - 1] ?? 'Remote Control was not started.');
    return;
  }
  if (s.errorCode && TERMINAL_ERRORS.has(s.errorCode)) {
    setPhase('error');
    return;
  }
  if (!s.errorCode) {
    s.errorCode = 'exited';
    s.error = `claude remote-control exited (code ${exitCode}).`;
  }
  if (!loadRemoteControlConfig().enabled) {
    setPhase('error');
    return;
  }
  const delay = Math.min(RESTART_BASE_MS * 2 ** s.restartAttempts, RESTART_MAX_MS);
  s.restartAttempts += 1;
  scheduleRestart(delay);
}

function scheduleRestart(delayMs: number): void {
  const s = state();
  clearRestartTimer();
  s.restartAt = Date.now() + delayMs;
  setPhase('restarting');
  s.restartTimer = setTimeout(() => {
    s.restartTimer = null;
    s.restartAt = null;
    const config = loadRemoteControlConfig();
    if (config.enabled) startServer(config);
    else setPhase('stopped');
  }, delayMs);
  s.restartTimer.unref?.();
}

function stopServer(options: { keepRestartIntent?: boolean } = {}): void {
  const s = state();
  clearRestartTimer();
  if (!options.keepRestartIntent) s.restartAfterExit = false;
  const pty = s.pty;
  if (!pty) {
    s.errorCode = null;
    s.error = null;
    s.prompt = null;
    setPhase('stopped');
    return;
  }
  if (s.stopping) return;
  s.stopping = !options.keepRestartIntent;
  // Ctrl+C lets the CLI deregister the environment before it exits; the
  // process group is signalled only if it does not.
  try { pty.write('\u0003'); } catch { /* already closed */ }
  const pid = pty.pid;
  const escalate = setTimeout(() => {
    if (state().pty !== pty) return;
    terminateProcessGroup(pid, 'SIGTERM');
    const kill = setTimeout(() => {
      if (state().pty === pty) terminateProcessGroup(pid, 'SIGKILL');
    }, STOP_GRACE_MS);
    kill.unref?.();
  }, STOP_GRACE_MS);
  escalate.unref?.();
}

function isDirectory(dir: string): boolean {
  try {
    return fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
}
