import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Socket client for the skyreverse daemon (`skyreverse --daemon
 * --socket PATH --i-accept-risk`). Unlike the one-shot CLI, the daemon holds
 * no per-task process spawn: the caller connects, sends run_task, and gets
 * live events (command/results/done) back over the same socket, so Jarvis
 * can narrate a run, steer it, or cancel it mid-task.
 *
 * Wire protocol (NDJSON, see skyreverse/src/daemon.rs):
 *   -> {"cmd":"run_task","id","prompt","effort","wait_secs","screen":true,"owner"}
 *   <- {"event":"started|command|results|message","id",...}
 *   <- {"event":"done","id","reason","tail":[]}
 *   -> {"cmd":"cancel","id"}  (no reply; the run ends with done/cancelled)
 *   -> {"cmd":"status"} <- {"event":"status","busy","task"}
 *   -> {"cmd":"shutdown"} <- {"event":"bye"}
 */

const DEFAULT_SOCKET = process.platform === 'win32'
  ? String.raw`\\.\pipe\cortex-skyreverse-${randomBytes(24).toString('hex')}`
  : `${process.env.HOME || '/tmp'}/.cortex-ai-sessions/skyreverse.sock`;

export function resolveDaemonSocket(env = process.env) {
  const override = String(env.SKYREVERSE_SOCKET || '').trim();
  // Never connect to a network pipe or arbitrary filesystem path.
  if (process.platform === 'win32' && !/^\\\\\.\\pipe\\cortex-skyreverse-[a-f0-9]{32,64}$/i.test(override)) return DEFAULT_SOCKET;
  if (override) return override;
  return DEFAULT_SOCKET;
}

function connect(socketPath, { timeoutMs = 5000 } = {}) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(socketPath);
    socket.setEncoding('utf8');
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error(`skyreverse daemon: no reply within ${timeoutMs}ms on ${socketPath}`));
    }, timeoutMs);
    socket.once('connect', () => {
      clearTimeout(timer);
      resolve(socket);
    });
    socket.once('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

function sendLine(socket, obj) {
  socket.write(`${JSON.stringify(obj)}\n`);
}

/** One request, first reply wins. Used for status/shutdown. */
async function requestOne(socketPath, cmd, { timeoutMs = 10000 } = {}) {
  const socket = await connect(socketPath, { timeoutMs });
  return new Promise((resolve, reject) => {
    let pending = '';
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error('skyreverse daemon: reply timeout'));
    }, timeoutMs);
    socket.on('data', (chunk) => {
      pending += chunk.toString();
      const at = pending.indexOf('\n');
      if (at === -1) return;
      clearTimeout(timer);
      const line = pending.slice(0, at);
      socket.end();
      try {
        resolve(JSON.parse(line));
      } catch (err) {
        reject(new Error(`skyreverse daemon: bad reply: ${line.slice(0, 200)}`));
      }
    });
    socket.once('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    sendLine(socket, cmd);
  });
}

export async function daemonStatus(socketPath = resolveDaemonSocket(), { timeoutMs = 10000 } = {}) {
  return requestOne(socketPath, { cmd: 'status' }, { timeoutMs });
}

export async function daemonShutdown(socketPath = resolveDaemonSocket()) {
  return requestOne(socketPath, { cmd: 'shutdown' });
}

/** Fire-and-forget cancel: the run's socket still receives done/cancelled. */
export async function daemonCancel(socketPath, id) {
  const socket = await connect(socketPath);
  sendLine(socket, { cmd: 'cancel', id });
  socket.end();
}

/**
 * Drive one screen task through the daemon. Resolves with
 * { ok, reason, tail, batches } when the daemon emits done.
 * onEvent receives every live event (started/command/results/message) for
 * narration or steering. idleTimeoutMs guards a dead daemon that never
 * says done: the socket is closed and the promise rejects.
 */
export async function runDaemonTask(
  socketPath,
  { id, prompt, effort, waitSecs = 150, screen = true, owner, onEvent, signal, idleTimeoutMs = 120000 } = {},
) {
  if (!id || !prompt) throw new Error('runDaemonTask needs id + prompt');
  const socket = await connect(socketPath);
  return new Promise((resolve, reject) => {
    let pending = '';
    let settled = false;
    const batches = new Set();
    const done = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(idleTimer);
      try { socket.end(); } catch {}
      resolve(result);
    };
    const fail = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(idleTimer);
      try { socket.destroy(); } catch {}
      reject(err);
    };
    // Dead-daemon watchdog: re-armed on EVERY event, so a long healthy run
    // (drive + idle tail can exceed wait_secs + 30) never trips it — only a
    // truly silent socket does. A fixed deadline killed healthy long tasks.
    let idleTimer = null;
    const armIdle = () => {
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(() => fail(new Error('skyreverse daemon: no event within idle timeout')), idleTimeoutMs);
      idleTimer.unref?.();
    };
    armIdle();
    socket.on('data', (chunk) => {
      if (settled) return;
      pending += chunk.toString();
      const lines = pending.split('\n');
      pending = lines.pop();
      armIdle();
      for (const line of lines) {
        if (!line.trim()) continue;
        let ev;
        try {
          ev = JSON.parse(line);
        } catch {
          continue;
        }
        if (ev.id !== undefined && ev.id !== id) continue;
        if (ev.event === 'command' && ev.batch !== undefined) batches.add(String(ev.batch));
        if (ev.event === 'done') {
          const reason = String(ev.reason || '');
          // A run that only stopped because its caller-set time budget ran
          // out is NOT done (the model was still active): report failure so
          // Jarvis continues instead of claiming success. A long silent
          // idle tail still counts as done — the model holds the session
          // open when it is finished. The tail keeps partial progress.
          const incomplete = /^error|busy|cancelled|wait budget exhausted/.test(reason);
          done({ ok: reason !== '' && !incomplete, reason, tail: ev.tail || [], batches: batches.size });
          return;
        }
        if (ev.event === 'error' && !ev.id) {
          fail(new Error(`skyreverse daemon: ${ev.error || 'unknown error'}`));
          return;
        }
        if (ev.event === 'error' && ev.id === id) {
          // Refusals (busy) arrive as error+id instead of done.
          done({ ok: false, reason: String(ev.error || 'refused'), tail: [], batches: batches.size });
          return;
        }
        try { onEvent?.(ev); } catch {}
        if (settled) return;
      }
    });
    socket.once('error', (err) => fail(err));
    socket.once('close', () => {
      if (!settled) fail(new Error('skyreverse daemon: socket closed before done'));
    });
    // Dropping the owning connection also cancels the task when a separate
    // cancel request cannot open a second pipe instance.
    const onAbort = () => fail(new Error('skyreverse daemon: cancelled'));
    if (signal?.aborted) return onAbort();
    signal?.addEventListener('abort', onAbort, { once: true });
    socket.once('close', () => signal?.removeEventListener('abort', onAbort));
    sendLine(socket, { cmd: 'run_task', id, prompt, effort, wait_secs: waitSecs, screen, owner });
  });
}

/** True when a daemon socket answers status. The CLI remains the fallback. */
export async function daemonAvailable(socketPath = resolveDaemonSocket(), timeoutMs = 3000) {
  try {
    if (process.platform !== 'win32') fs.accessSync(socketPath, fs.constants.W_OK);
    return (await daemonStatus(socketPath, { timeoutMs }))?.event === 'status';
  } catch {
    return false;
  }
}

/**
 * Force the socket lane: return true when a daemon answers the socket,
 * starting one first if it is down. The daemon is spawned detached (it
 * outlives the MCP server and is reused by later sessions) with stderr to
 * a log file; a second concurrent starter just loses the bind race and
 * uses the winner. Returns false only when the daemon cannot be started,
 * in which case the caller falls back to the one-shot CLI.
 *
 * No auto-start when the sticky entitlement cache says the account is not
 * entitled: that lane fails by design and must surface, not spin daemons.
 */
export async function ensureDaemonSocket(
  socketPath = resolveDaemonSocket(),
  {
    bin,
    daemonArgs,
    env = process.env,
    spawnImpl = spawn,
    logFile,
    waitMs,
    pollMs = 250,
  } = {},
) {
  if (waitMs === undefined) {
    const fromEnv = Number(env.SKYREVERSE_DAEMON_WAIT_MS);
    waitMs = Number.isSafeInteger(fromEnv) && fromEnv >= 0 ? fromEnv : 10000;
  }
  if (await daemonAvailable(socketPath)) return true;
  if (!bin) return false;
  if (stickyNotEntitled(env)) return false;
  const args = daemonArgs || ['--daemon', '--socket', socketPath, '--i-accept-risk'];
  let spawnFailed = false;
  let stderrFd = null;
  try {
    const logPath = logFile || path.join(os.homedir(), '.cortex-ai-sessions', 'skyreverse-daemon.log');
    fs.mkdirSync(path.dirname(logPath), { recursive: true });
    stderrFd = fs.openSync(logPath, 'a');
    // Daemon stderr goes to a log file with RUST_LOG capped at info: the
    // MCP wrapper's rtc_ice=trace default would otherwise flood gigabytes
    // of ICE chatter per long-lived daemon. SKYREVERSE_DAEMON_RUST_LOG
    // restores trace when actually diagnosing.
    const childEnv = {
      ...env,
      RUST_LOG: env.SKYREVERSE_DAEMON_RUST_LOG || 'info',
    };
    const child = spawnImpl(bin, args, {
      detached: process.platform !== 'win32',
      windowsHide: true,
      stdio: ['ignore', 'ignore', stderrFd],
      env: childEnv,
    });
    child.once?.('error', () => { spawnFailed = true; });
    child.unref?.();
  } catch {
    return false;
  } finally {
    if (stderrFd !== null) { try { fs.closeSync(stderrFd); } catch {} }
  }
  const t0 = Date.now();
  while (!spawnFailed && Date.now() - t0 < waitMs) {
    if (await daemonAvailable(socketPath, pollMs)) return true;
    await new Promise((r) => setTimeout(r, pollMs));
  }
  return false;
}

/** The same sticky not-entitled marker the CLI path records on 401/403. */
function stickyNotEntitled(env = process.env) {
  try {
    const override = String(env.SKYREVERSE_ENTITLEMENT_FILE || '').trim();
    const filePath = override || path.join(os.homedir(), '.cortex-ai-sessions', 'skydive-reverse-entitlement.json');
    const record = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    // Same TTLs as lib/skydive-reverse-entitlement.ts.
    const ttlMs = record?.reason === 'unavailable' ? 10 * 60_000 : 24 * 3600_000;
    return record?.entitled === false && Date.now() - record.checkedAt <= ttlMs;
  } catch {
    return false;
  }
}
