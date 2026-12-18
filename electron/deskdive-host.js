'use strict';
// Runs the bundled `deskdive mcp --headless` as a child of the Electron main
// process (so macOS attributes Screen Recording / Accessibility / Input
// Monitoring to Cortex) and exposes it to per-session callers.
//
// One physical desktop means one owner at a time: a second session is refused
// with `desktop_busy` until the owner has been idle past the lease. Idle owners
// are released (child killed) so no HUD-less automation process lingers.
// DeskDive pushes no notification when the user takes over, so the host polls
// `session_status` while a child lives and reports state changes.
const os = require('node:os');
const { spawn: nodeSpawn } = require('node:child_process');
const { createStdioRpc, DeskDiveRpcError } = require('./deskdive-rpc');

// What an agent may call. `session_resume` is deliberately absent: after the
// user takes the mouse, only a user-intent path may resume (host.resume).
const AGENT_TOOLS = new Set(['desktop_observe', 'desktop_act', 'overlay_annotate', 'session_status', 'session_stop']);
const ENV_ALLOWLIST = ['PATH', 'HOME', 'USER', 'LOGNAME', 'TMPDIR', 'TMP', 'TEMP', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TZ',
  'SYSTEMROOT', 'WINDIR', 'PATHEXT', 'COMSPEC', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA'];
const CRASH_WINDOW_MS = 60_000;
const CRASH_LIMIT = 3;

class DeskDiveHostError extends Error {
  constructor(message, code, data) {
    super(message);
    this.name = 'DeskDiveHostError';
    this.code = code;
    this.data = data;
  }
}
const hostError = (message, code, data) => new DeskDiveHostError(message, code, data);

function classifyRpcError(error) {
  if (error instanceof DeskDiveHostError) return error;
  if (!(error instanceof DeskDiveRpcError)) return hostError(error?.message || 'DeskDive failed.', 'deskdive_error');
  const message = String(error.message || '');
  if (error.code === -32001) return hostError('The DeskDive session is not accepting actions.', 'session_not_active', error.data);
  if (error.code === -32602) return hostError(message, 'invalid_arguments');
  if (error.code === -32000) {
    if (message.includes('CGPreflightScreenCaptureAccess')) return hostError('Cortex needs Screen Recording permission.', 'screen_recording_denied');
    if (message.includes('Input control is not available')) return hostError('Cortex needs Accessibility permission to control the desktop.', 'input_control_unavailable');
    return hostError(message, 'desktop_unavailable');
  }
  return hostError(message, typeof error.code === 'string' ? error.code : 'deskdive_error', error.data);
}

function processEnv(source) {
  const env = {};
  for (const key of ENV_ALLOWLIST) if (source[key] !== undefined) env[key] = source[key];
  return env;
}

// A provider session id is unique on its own; the slug is not always known yet
// when a Jarvis relay mints its executor session, so it is not part of the key.
const ownerKey = (identity) => `${identity.provider}:${identity.sessionId}`;

function createDeskDiveHost({
  resolveBinary,
  spawn = nodeSpawn,
  env = process.env,
  now = Date.now,
  idleMs = 120_000,
  busyLeaseMs = 30_000,
  callTimeoutMs = 30_000,
  pollMs = 1000,
  log = () => {},
} = {}) {
  if (typeof resolveBinary !== 'function') throw new Error('createDeskDiveHost requires resolveBinary().');
  let current = null; // { key, identity, rpc, lastCallAt, lastState, idleTimer, pollTimer }
  let starting = null; // { key, promise }
  let disposed = false;
  const spawnTimes = [];
  const stateListeners = new Set();

  function emit(event) {
    for (const listener of stateListeners) { try { listener(event); } catch { /* listener bugs must not break the host */ } }
  }

  function teardown(owner, reason) {
    if (!owner) return;
    clearTimeout(owner.idleTimer);
    clearInterval(owner.pollTimer);
    if (current === owner) current = null;
    if (owner.rpc.alive()) owner.rpc.kill();
    log('deskdive child released', { reason });
    emit({ type: 'released', identity: owner.identity, reason });
  }

  function armIdle(owner) {
    clearTimeout(owner.idleTimer);
    owner.idleTimer = setTimeout(() => teardown(owner, 'idle'), idleMs);
    owner.idleTimer.unref?.();
  }

  function startPolling(owner) {
    owner.pollTimer = setInterval(async () => {
      if (current !== owner || !owner.rpc.alive()) return;
      try {
        const result = await owner.rpc.request('tools/call', { name: 'session_status', arguments: {} }, 2000);
        const state = result?.structuredContent?.state;
        if (typeof state === 'string' && state !== owner.lastState) {
          const previous = owner.lastState;
          owner.lastState = state;
          emit({ type: 'state', identity: owner.identity, state, previous });
        }
      } catch { /* the exit handler reports a dead child */ }
    }, pollMs);
    owner.pollTimer.unref?.();
  }

  async function launch(identity, key) {
    const resolved = resolveBinary();
    if (!resolved?.ok) throw hostError('The bundled DeskDive is not usable.', 'deskdive_unavailable', { problems: resolved?.problems || [] });
    const stamp = now();
    while (spawnTimes.length && stamp - spawnTimes[0] > CRASH_WINDOW_MS) spawnTimes.shift();
    if (spawnTimes.length >= CRASH_LIMIT) throw hostError('DeskDive keeps restarting; try again shortly.', 'deskdive_crash_loop');
    spawnTimes.push(stamp);

    // Headless on purpose (Cortex has its own HUD). Consequence: DeskDive's destructive-action gate
    // (`Reviewing`) can never be confirmed, because Confirm lives on the pill that headless omits.
    const child = spawn(resolved.binaryPath, ['mcp', '--headless'], { cwd: os.tmpdir(), env: processEnv(env), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    const rpc = createStdioRpc(child);
    const owner = { key, identity, rpc, lastCallAt: stamp, lastState: null, idleTimer: null, pollTimer: null };
    rpc.onExit((info) => {
      if (current === owner) {
        clearTimeout(owner.idleTimer);
        clearInterval(owner.pollTimer);
        current = null;
        emit({ type: 'exited', identity, info, stderr: rpc.stderrTail() });
      }
    });
    try {
      const init = await rpc.request('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'cortex', version: '1' } }, 10_000);
      if (init?.serverInfo?.name !== 'deskdive') throw hostError('The process is not DeskDive.', 'deskdive_unexpected_server');
      rpc.notify('notifications/initialized');
      // Prime the baseline so the first state change reports a real `previous`.
      const primed = await rpc.request('tools/call', { name: 'session_status', arguments: {} }, 5000);
      if (typeof primed?.structuredContent?.state === 'string') owner.lastState = primed.structuredContent.state;
    } catch (error) {
      rpc.kill();
      throw classifyRpcError(error);
    }
    current = owner;
    armIdle(owner);
    startPolling(owner);
    return owner;
  }

  async function ensureOwner(identity) {
    if (disposed) throw hostError('DeskDive host is shut down.', 'host_disposed');
    const key = ownerKey(identity);
    if (starting) {
      // Concurrent first calls for the same session share one launch.
      if (starting.key === key) return starting.promise;
      throw hostError('The desktop is being prepared for another session.', 'desktop_busy');
    }
    if (current && current.rpc.alive()) {
      if (current.key === key) return current;
      if (now() - current.lastCallAt < busyLeaseMs) throw hostError('Another session is controlling the desktop.', 'desktop_busy');
      teardown(current, 'superseded');
    }
    const promise = launch(identity, key).finally(() => { starting = null; });
    starting = { key, promise };
    return promise;
  }

  async function callTool(owner, name, args, timeoutMs = callTimeoutMs) {
    owner.lastCallAt = now();
    armIdle(owner);
    try {
      const result = await owner.rpc.request('tools/call', { name, arguments: args || {} }, timeoutMs);
      const state = result?.structuredContent?.state;
      if (name === 'session_status' && typeof state === 'string') owner.lastState = state;
      return result;
    } catch (error) {
      throw classifyRpcError(error);
    }
  }

  const isOwner = (identity) => !!current && current.rpc.alive() && current.key === ownerKey(identity);

  return {
    /** Agent-facing tool call (allowlisted). Starts the child on first use. */
    async call(identity, tool, args) {
      if (!AGENT_TOOLS.has(tool)) throw hostError(`Tool ${String(tool)} is not available.`, 'tool_not_allowed');
      const owner = await ensureOwner(identity);
      return callTool(owner, tool, args, tool === 'session_stop' ? 5000 : callTimeoutMs);
    },
    /** Never starts a child: reports whether this session owns a live one. */
    async status(identity) {
      if (!isOwner(identity)) return { running: false, busy: !!current && current.rpc.alive() };
      const result = await callTool(current, 'session_status', {}, 5000);
      return { running: true, busy: false, ...(result?.structuredContent || {}) };
    },
    /** Halts automation immediately; never starts a child. */
    async stop(identity) {
      if (!isOwner(identity)) return { running: false };
      const result = await callTool(current, 'session_stop', {}, 5000);
      return { running: true, ...(result?.structuredContent || {}) };
    },
    /** User-intent only (see AGENT_TOOLS): resumes after a takeover or stop. */
    async resume(identity) {
      if (!isOwner(identity)) return { running: false };
      const result = await callTool(current, 'session_resume', {}, 5000);
      return { running: true, ...(result?.structuredContent || {}) };
    },
    /** Stop, then kill the child (toggle-off, session end). */
    async release(identity) {
      if (!isOwner(identity)) return { released: false };
      const owner = current;
      try { await callTool(owner, 'session_stop', {}, 2000); } catch { /* killing it below is the real stop */ }
      teardown(owner, 'released');
      return { released: true };
    },
    onState(listener) { stateListeners.add(listener); return () => stateListeners.delete(listener); },
    dispose() {
      disposed = true;
      teardown(current, 'dispose');
      stateListeners.clear();
    },
  };
}

module.exports = { createDeskDiveHost, DeskDiveHostError, AGENT_TOOLS, classifyRpcError };
