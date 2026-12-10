import { handleMessengerSendResult, requestMessengerSend, type MessengerSendResult, type SendRecipient } from './messengers/send-rpc';
import { handleMessengerResolveResult, requestTelegramResolve, type ResolveResult } from './messengers/resolve-rpc';
import type { TelegramRef } from './messengers/contacts';
import { spawn, type ChildProcess } from 'child_process';
import fs from 'fs';
import { resolveMessengerRuntime, reapMessengerOrphan } from './messengers/runtime';
import { handleMessengerSessionMessage } from './messengers/session-map';
import { findNodeBin, STATE_DIR } from './paths';
import {
  TELEGRAM_BOT_STATE_FILE,
  TELEGRAM_BOT_QR_FILE,
  TELEGRAM_BOT_LOG_FILE,
  TELEGRAM_BOT_PID_FILE,
} from './paths';
import { loadTelegramCredentials } from './telegram-config';
import {
  clearSidecarPidFile,
  drainDetachedProcessGroup,
  registerParentExitCleanup,
  terminateDetachedProcessGroup,
  writeSidecarPidFile,
} from './sidecar-process';

const PROJECT_DIR = STATE_DIR;
// Survive Next.js hot-module reloads by anchoring to the global object.
declare global {
  // eslint-disable-next-line no-var
  var __telegramBotProcess: ChildProcess | undefined;
  // eslint-disable-next-line no-var
  var __telegramBotStoppingProcess: ChildProcess | undefined;
  // eslint-disable-next-line no-var
  var __telegramBotReaped: boolean | undefined;
}

// Layer 3, on the first import of this module in a server process: stop a
// sidecar that outlived a previous app run before anything can observe or add
// to it. Guarded so a Next hot reload does not repeat the sweep.
function reapOnce(): void {
  if (global.__telegramBotReaped) return;
  global.__telegramBotReaped = true;
  reapMessengerOrphan('telegram-autoreply');
}
reapOnce();

// `password` is Telegram's two-step verification state: the sidecar is waiting
// for a cloud password it can only get from the user. `needs_credentials` and
// `missing_dependency` are terminal startup refusals.
export type TelegramBotState =
  | 'stopped'
  | 'stopping'
  | 'loading'
  | 'qr'
  | 'password'
  | 'authenticated'
  | 'ready'
  | 'disconnected'
  | 'auth_failure'
  | 'needs_credentials'
  | 'missing_dependency';

export interface TelegramBotStatus {
  running: boolean;
  state: TelegramBotState;
  pid?: number;
  /** Whether api_id/api_hash are stored, so the UI can explain a refused start. */
  credentialsConfigured: boolean;
  /** Telegram's own hint for the cloud password, when it supplied one. */
  passwordHint?: string;
}

function getProc(): ChildProcess | undefined {
  return global.__telegramBotProcess;
}

function setProc(p: ChildProcess | undefined) {
  global.__telegramBotProcess = p;
}

function isStopping(proc: ChildProcess | undefined): boolean {
  return !!proc && global.__telegramBotStoppingProcess === proc;
}

function readFileState(): { state: TelegramBotState; passwordHint?: string } {
  try {
    const raw = JSON.parse(fs.readFileSync(TELEGRAM_BOT_STATE_FILE, 'utf8'));
    return {
      state: (raw.state as TelegramBotState) || 'loading',
      passwordHint: typeof raw.passwordHint === 'string' ? raw.passwordHint : undefined,
    };
  } catch {
    return { state: 'loading' };
  }
}

export function getTelegramBotStatus(): TelegramBotStatus {
  const credentialsConfigured = !!loadTelegramCredentials();
  const proc = getProc();
  if (isStopping(proc)) return { running: true, state: 'stopping', pid: proc!.pid, credentialsConfigured };
  const running = !!proc?.pid && proc.exitCode === null;
  if (!running) {
    return { running: false, state: 'stopped', credentialsConfigured };
  }
  const { state, passwordHint } = readFileState();
  return { running: true, state, pid: proc!.pid, credentialsConfigured, passwordHint };
}

export function startTelegramBot(): { ok: boolean; error?: string } {
  const proc = getProc();
  if (isStopping(proc)) return { ok: false, error: 'The messenger is still stopping. Please wait.' };
  if (proc && proc.exitCode === null) {
    return { ok: false, error: 'Telegram is already running' };
  }
  // A single MTProto session allows one live connection, and the sidecar exits
  // immediately without credentials. Refuse here so the UI gets a useful
  // message instead of a process that starts and dies.
  if (!loadTelegramCredentials()) {
    return { ok: false, error: 'Add your Telegram api_id and api_hash (from my.telegram.org) before connecting.' };
  }
  let runtime: ReturnType<typeof resolveMessengerRuntime>;
  try { runtime = resolveMessengerRuntime('telegram-autoreply'); }
  catch (error) { return { ok: false, error: error instanceof Error ? error.message : 'Repair the messenger package.' }; }
  // A leftover from a previous app run holds the same Telegram session; starting
  // beside it would put two clients on one login and answer every message twice.
  if (reapMessengerOrphan('telegram-autoreply')) return { ok: false, error: 'The previous messenger is stopping. Try again shortly.' };

  // Clean up stale state so the UI doesn't show an old state or a dead QR.
  try { fs.unlinkSync(TELEGRAM_BOT_STATE_FILE); } catch { /* fine */ }
  try { fs.unlinkSync(TELEGRAM_BOT_QR_FILE); } catch { /* fine */ }

  // Fresh log file per run so the UI shows only the current session's output.
  let logFd: number | undefined;
  try {
    logFd = fs.openSync(TELEGRAM_BOT_LOG_FILE, 'w');
  } catch {
    logFd = undefined;
  }

  const child = spawn(findNodeBin(), [runtime.script], {
    cwd: PROJECT_DIR,
    stdio: ['ignore', logFd ?? 'inherit', logFd ?? 'inherit', 'ipc'],
    detached: true,
    env: {
      ...runtime.env,
      CORTEX_APP_URL: cortexAppUrl(),
    },
  });

  writeSidecarPidFile(TELEGRAM_BOT_PID_FILE, child, runtime.script);
  // Layer 2: the ordinary shutdown path takes the sidecar with it.
  const unregisterParentExit = registerParentExitCleanup(child);

  child.on('message', (message) => handleMessengerSessionMessage(child, 'telegram', message));
  child.on('message', (message) => { handleMessengerSendResult(child, message); });
  child.on('message', (message) => { handleMessengerResolveResult(child, message); });
  child.once('close', async () => {
    global.__telegramBotStoppingProcess = child;
    try { await drainDetachedProcessGroup(child); }
    catch { console.error('[sidecar] Messenger descendants are still stopping; ownership retained.'); return; }
    terminateDetachedProcessGroup(child);
    unregisterParentExit();
    clearSidecarPidFile(TELEGRAM_BOT_PID_FILE);
    if (global.__telegramBotStoppingProcess === child) global.__telegramBotStoppingProcess = undefined;
    if (global.__telegramBotProcess === child) setProc(undefined);
    if (logFd !== undefined) {
      try { fs.closeSync(logFd); } catch { /* already closed */ }
    }
  });

  child.on('error', () => { /* close performs the owned cleanup; no secret-bearing error output */ });
  setProc(child);
  return { ok: true };
}

function cortexAppUrl(): string {
  if (process.env.CORTEX_APP_URL) return process.env.CORTEX_APP_URL.replace(/\/$/, '');
  return `http://127.0.0.1:${process.env.PORT || '3000'}`;
}

export function stopTelegramBot(): { ok: boolean; error?: string } {
  const proc = getProc();
  if (isStopping(proc)) return { ok: true };
  if (!proc || proc.exitCode !== null) {
    setProc(undefined);
    return { ok: false, error: 'Telegram is not running' };
  }
  global.__telegramBotStoppingProcess = proc;
  const sendTerminationSignal = () => {
    if (proc.exitCode === null) proc.kill('SIGTERM');
  };
  try {
    if (proc.connected && typeof proc.send === 'function') {
      proc.send({ type: 'cortex-stop' }, (error) => {
        if (error) sendTerminationSignal();
      });
      // A sidecar from an older dev run may not recognize the message; SIGTERM
      // reaches the same graceful handler.
      const fallback = setTimeout(sendTerminationSignal, 1_000);
      fallback.unref();
    } else {
      sendTerminationSignal();
    }
  } catch {
    sendTerminationSignal();
  }
  return { ok: true };
}

/** One message to a Telegram person (phone, @username or id), through the running worker. */
export async function sendTelegramMessage(recipient: SendRecipient, text: string): Promise<MessengerSendResult> {
  const proc = getProc();
  const status = getTelegramBotStatus();
  if (!proc || !status.running || status.state !== 'ready') {
    return { ok: false, code: 'not_connected', error: status.running ? `Telegram is not connected yet (state: ${status.state}).` : 'Telegram is not running. Start it first.' };
  }
  return requestMessengerSend(proc, 'Telegram', recipient, text);
}

/** The user id behind a phone, @username or id, through the running worker; nothing is sent. */
export async function resolveTelegramContact(ref: TelegramRef): Promise<ResolveResult> {
  const proc = getProc();
  const status = getTelegramBotStatus();
  if (!proc || !status.running || status.state !== 'ready') {
    return { ok: false, code: 'not_connected', error: 'Telegram is not connected.' };
  }
  return requestTelegramResolve(proc, ref);
}

/**
 * Hand Telegram's two-step verification password to the waiting sidecar.
 *
 * The value is forwarded over the private IPC channel and never persisted,
 * logged, or echoed back — the result says only whether the sidecar was in a
 * state to accept one.
 */
export function submitTelegramPassword(password: string): { ok: boolean; error?: string } {
  const proc = getProc();
  const status = getTelegramBotStatus();
  if (!proc || !status.running) {
    return { ok: false, error: 'Start Telegram before submitting the password.' };
  }
  if (status.state !== 'password') {
    return { ok: false, error: 'Telegram is not waiting for a password right now.' };
  }
  if (!proc.connected || typeof proc.send !== 'function') {
    return { ok: false, error: 'Restart Telegram and try connecting again.' };
  }
  try {
    proc.send({ type: 'telegram-password', password });
    return { ok: true };
  } catch {
    return { ok: false, error: 'Could not reach the Telegram process. Restart it and try again.' };
  }
}

// Return the tail of the running sidecar's captured output. Bounded so a
// long-lived process can't return a multi-megabyte payload.
export function getTelegramBotLogs(maxBytes = 64 * 1024): string {
  try {
    const { size } = fs.statSync(TELEGRAM_BOT_LOG_FILE);
    const start = Math.max(0, size - maxBytes);
    const fd = fs.openSync(TELEGRAM_BOT_LOG_FILE, 'r');
    try {
      const len = size - start;
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, start);
      return buf.toString('utf8');
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return '';
  }
}

export function getTelegramQrCode(): string | null {
  try {
    const qr = fs.readFileSync(TELEGRAM_BOT_QR_FILE, 'utf8').trim();
    return qr || null;
  } catch {
    return null;
  }
}
