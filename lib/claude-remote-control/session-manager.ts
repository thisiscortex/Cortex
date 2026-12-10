import fs from 'fs';
import path from 'path';
import type { IPty } from 'node-pty';
import { scrubLocalConciergeProviderEnvironment } from '../local-concierge/mcp';
import { ensureNodePtySpawnHelperExecutable, loadNodePty } from '../node-pty-runtime';
import { CLAUDE_NO_AUTO_UPDATE_ENV, findClaudeBin } from '../paths';
import { terminateProcessGroup } from '../sidecar-process';
import {
  interpretSessionRemoteControlLines,
  sessionMenuAnswerKeys,
  sessionComposerInput,
  sessionRemoteControlArgs,
  terminalChunkToLines,
  type SessionMenu,
} from './output';
import type {
  RemoteControlErrorCode,
  SessionRemoteControlPhase,
  SessionRemoteControlStatus,
} from './types';

/**
 * Per-session Remote Control, the Cortex counterpart of Claude Desktop's
 * "Remote Control" switch on a session.
 *
 * Turning it on resumes that Claude session in an interactive CLI with
 * `--remote-control`, in a pty, in the session's own folder. The CLI then
 * mirrors the session — with its history — to claude.ai/code and the Claude
 * mobile app, and runs turns sent from there on this machine. Cortex keeps
 * showing the session through its usual transcript observation.
 *
 * One process owns the session while this is on: a message typed in Cortex is
 * pasted into that same process instead of starting a separate `claude -p`
 * turn, so the transcript never has two writers.
 *
 * Unlike the folder server in manager.ts nothing is persisted and nothing is
 * restarted: the switch is off after an app restart or a CLI exit, as it is in
 * Claude Desktop. The pty hangs the CLI up if this server dies; an exit hook
 * covers the ordinary shutdown.
 */

const LOG_LIMIT = 120;
const PROMPT_TAIL = 8;
const STOP_GRACE_MS = 3_000;
const SUBMIT_DELAY_MS = 120;
const STATUS_LOG_LINES = 30;
/** The trust menu is redrawn in full, so it needs a longer tail than a one-line question. */
const MENU_TAIL = 24;

interface SessionEntry {
  sessionId: string;
  pty: IPty;
  phase: SessionRemoteControlPhase;
  lines: string[];
  sessionUrl: string | null;
  prompt: string[] | null;
  /** Open arrow-key menu (folder trust), answered with arrow keys + Enter. */
  menu: SessionMenu | null;
  errorCode: RemoteControlErrorCode | null;
  error: string | null;
  unregisterExit: () => void;
}

interface SessionRegistry {
  entries: Map<string, SessionEntry>;
  /** Last error per session after its process exited, until the next start. */
  failures: Map<string, { code: RemoteControlErrorCode; message: string; log: string[] }>;
}

declare global {
  var __cortexClaudeSessionRemoteControl: SessionRegistry | undefined;
}

function registry(): SessionRegistry {
  global.__cortexClaudeSessionRemoteControl ??= { entries: new Map(), failures: new Map() };
  return global.__cortexClaudeSessionRemoteControl;
}

export function getSessionRemoteControl(sessionId: string): SessionRemoteControlStatus {
  const entry = registry().entries.get(sessionId);
  if (!entry) {
    const failure = registry().failures.get(sessionId);
    return {
      sessionId,
      phase: failure ? 'error' : 'off',
      sessionUrl: null,
      prompt: null,
      errorCode: failure?.code ?? null,
      error: failure?.message ?? null,
      log: failure?.log ?? [],
    };
  }
  return {
    sessionId,
    phase: entry.phase,
    sessionUrl: entry.sessionUrl,
    prompt: entry.phase === 'awaiting_confirmation' ? entry.prompt : null,
    errorCode: entry.errorCode,
    error: entry.error,
    log: entry.lines.slice(-STATUS_LOG_LINES),
  };
}

/** True while a Remote Control process owns this session (Cortex must not start its own turn). */
export function isSessionRemoteControlRunning(sessionId: string): boolean {
  const entry = registry().entries.get(sessionId);
  return !!entry && entry.phase !== 'stopping';
}

export function startSessionRemoteControl(input: { sessionId: string; cwd: string; name: string }): SessionRemoteControlStatus {
  const { sessionId, cwd, name } = input;
  const reg = registry();
  if (reg.entries.has(sessionId)) return getSessionRemoteControl(sessionId);
  reg.failures.delete(sessionId);

  const fail = (code: RemoteControlErrorCode, message: string) => {
    reg.failures.set(sessionId, { code, message, log: [] });
    return getSessionRemoteControl(sessionId);
  };
  if (!isDirectory(cwd)) return fail('directory_missing', `Folder not found: ${cwd}`);
  const claudeBin = findClaudeBin();
  if (path.isAbsolute(claudeBin) && !fs.existsSync(claudeBin)) {
    return fail('claude_not_installed', `Claude Code CLI not found at ${claudeBin}.`);
  }

  let pty: IPty;
  try {
    ensureNodePtySpawnHelperExecutable();
    pty = loadNodePty().spawn(claudeBin, sessionRemoteControlArgs(sessionId, name), {
      name: 'xterm-256color',
      cols: 140,
      rows: 40,
      cwd,
      env: scrubLocalConciergeProviderEnvironment({ ...process.env, ...CLAUDE_NO_AUTO_UPDATE_ENV }) as Record<string, string>,
    });
  } catch (error) {
    return fail('pty_unavailable', error instanceof Error ? error.message : String(error));
  }

  const pid = pty.pid;
  const onParentExit = () => terminateProcessGroup(pid);
  process.once('exit', onParentExit);
  const entry: SessionEntry = {
    sessionId,
    pty,
    phase: 'connecting',
    lines: [],
    sessionUrl: null,
    prompt: null,
    menu: null,
    errorCode: null,
    error: null,
    unregisterExit: () => process.off('exit', onParentExit),
  };
  reg.entries.set(sessionId, entry);
  pty.onData((chunk) => onOutput(entry, chunk));
  pty.onExit(({ exitCode }) => onExit(entry, exitCode));
  return getSessionRemoteControl(sessionId);
}

export function stopSessionRemoteControl(sessionId: string): SessionRemoteControlStatus {
  const reg = registry();
  reg.failures.delete(sessionId);
  const entry = reg.entries.get(sessionId);
  if (!entry || entry.phase === 'stopping') return getSessionRemoteControl(sessionId);
  entry.phase = 'stopping';
  entry.prompt = null;
  // The TUI exits on a second Ctrl+C; the process group is signalled only if it does not.
  try { entry.pty.write('\u0003'); } catch { /* already closed */ }
  setTimeout(() => { try { entry.pty.write('\u0003'); } catch { /* already closed */ } }, 300).unref?.();
  const pid = entry.pty.pid;
  setTimeout(() => {
    if (reg.entries.get(sessionId) !== entry) return;
    terminateProcessGroup(pid, 'SIGTERM');
    setTimeout(() => {
      if (reg.entries.get(sessionId) === entry) terminateProcessGroup(pid, 'SIGKILL');
    }, STOP_GRACE_MS).unref?.();
  }, STOP_GRACE_MS).unref?.();
  return getSessionRemoteControl(sessionId);
}

/** Answers the CLI's open yes/no question. Returns false when none is open. */
export function answerSessionRemoteControl(sessionId: string, yes: boolean): boolean {
  const entry = registry().entries.get(sessionId);
  if (!entry || entry.phase !== 'awaiting_confirmation') return false;
  entry.pty.write(entry.menu ? sessionMenuAnswerKeys(entry.menu, yes) : (yes ? 'y\r' : 'n\r'));
  entry.prompt = null;
  entry.menu = null;
  entry.phase = 'connecting';
  return true;
}

/**
 * Sends a message typed in Cortex to the process that owns the session.
 * Returns false when Remote Control is not active for it.
 */
export function sendToSessionRemoteControl(sessionId: string, text: string): boolean {
  const entry = registry().entries.get(sessionId);
  if (!entry || entry.phase !== 'active') return false;
  const { paste, submit } = sessionComposerInput(text);
  entry.pty.write(paste);
  setTimeout(() => { try { entry.pty.write(submit); } catch { /* exited meanwhile */ } }, SUBMIT_DELAY_MS).unref?.();
  return true;
}

function onOutput(entry: SessionEntry, chunk: string): void {
  const fresh = terminalChunkToLines(chunk);
  if (fresh.length === 0) return;
  entry.lines.push(...fresh);
  if (entry.lines.length > LOG_LIMIT * 2) entry.lines.splice(0, entry.lines.length - LOG_LIMIT);
  if (entry.phase === 'stopping') return;

  const signals = interpretSessionRemoteControlLines(fresh);
  if (signals.error) {
    entry.errorCode = signals.error.code;
    entry.error = signals.error.message;
  }
  if (signals.sessionUrl) {
    entry.sessionUrl = signals.sessionUrl;
    entry.phase = 'active';
  }

  const prompt = interpretSessionRemoteControlLines(entry.lines.slice(-PROMPT_TAIL)).prompt;
  const menu = prompt ? undefined : interpretSessionRemoteControlLines(entry.lines.slice(-MENU_TAIL)).menu;
  if (prompt || menu) {
    entry.prompt = prompt ?? menu!.lines;
    entry.menu = menu ?? null;
    entry.phase = 'awaiting_confirmation';
  } else if (entry.phase === 'awaiting_confirmation') {
    entry.prompt = null;
    entry.menu = null;
    entry.phase = entry.sessionUrl ? 'active' : 'connecting';
  }
}

function onExit(entry: SessionEntry, exitCode: number): void {
  const reg = registry();
  if (reg.entries.get(entry.sessionId) !== entry) return;
  reg.entries.delete(entry.sessionId);
  entry.unregisterExit();
  if (entry.phase === 'stopping') return;
  const last = [...entry.lines].reverse().find((line) => /[\p{L}\p{N}]/u.test(line));
  reg.failures.set(entry.sessionId, {
    code: entry.errorCode ?? 'exited',
    message: entry.error ?? (last ? `${last}` : `Claude Code exited (code ${exitCode}).`),
    log: entry.lines.slice(-STATUS_LOG_LINES),
  });
}

function isDirectory(dir: string): boolean {
  try {
    return fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
}
