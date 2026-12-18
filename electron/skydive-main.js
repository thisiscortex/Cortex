'use strict';

// Launches and hosts OpenAI's real Skydive.app (installed by ChatGPT.app) from
// Cortex, the same way Jarvis voice is launched: an Electron-main controller,
// trusted-renderer IPC, and a preload surface. Cortex does not reimplement
// Skydive; it is the *host* that Skydive's settings channel expects:
//   - a unix socket + one-shot random token (line 1 from Skydive must be the token)
//   - env SKYDIVE_SETTINGS_SOCKET / SKYDIVE_SETTINGS_TOKEN on the child
//   - newline-delimited JSON: Skydive -> host launcher state / open-composer,
//     host -> Skydive {sequence, stop} and {sequence, login}
// The voice session and the computer-use model live inside Skydive and OpenAI;
// no audio or screen data passes through this module.

const { spawn: nodeSpawn, execFile } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const readline = require('node:readline');

const SKYDIVE_BUNDLE_ID = 'com.openai.sky.dive';
const CONNECT_TIMEOUT_MS = 5000;

function parseOrigin(value) {
  try { return new URL(value).origin; } catch { return ''; }
}

function candidateBundles(home = os.homedir()) {
  return [
    path.join(home, '.codex', 'skydive', 'Skydive.app'),
    '/Applications/ChatGPT.app/Contents/Resources/Skydive.app',
  ];
}

function findBundle({ exists = fs.existsSync, home } = {}) {
  for (const bundle of candidateBundles(home)) {
    if (exists(path.join(bundle, 'Contents', 'MacOS', 'Skydive'))) return bundle;
  }
  return null;
}

/** Map Skydive's launcher flags to one state word (same precedence ChatGPT uses). */
function launcherState(message) {
  if (message?.working) return 'working';
  if (message?.visible) return 'visible';
  if (message?.returning) return 'returning';
  return 'closed';
}

/** PIDs of running Skydive processes whose executable lives in `bundle`. */
function listRunningPids(bundle, { run = execFile } = {}) {
  const exe = path.join(bundle, 'Contents', 'MacOS', 'Skydive');
  return new Promise((resolve) => {
    run('/bin/ps', ['-axo', 'pid=,command='], { timeout: 4000 }, (err, stdout) => {
      if (err) return resolve([]);
      const pids = [];
      for (const line of String(stdout).split('\n')) {
        const match = /^\s*(\d+)\s+(.*)$/.exec(line);
        if (match && match[2] === exe) pids.push(Number(match[1]));
      }
      resolve(pids);
    });
  });
}

function createSkydiveController({
  ipcMain,
  getAppUrl,
  platform = process.platform,
  spawn = nodeSpawn,
  findSkydiveBundle = findBundle,
  runningPids = listRunningPids,
  tmpRoot = os.tmpdir(),
  notify = () => {},
  account = () => null,
  openBundle = (bundle) => new Promise((resolve) => {
    execFile('/usr/bin/open', ['-a', bundle], { timeout: 4000 }, () => resolve());
  }),
}) {
  let session = null; // { child, server, dir, socket, state, ready }
  let ipcRegistered = false;
  let launching = null;

  function emit(extra = {}) {
    notify('skydive:state', { ...snapshotSync(), ...extra });
  }

  function snapshotSync() {
    return {
      supported: platform === 'darwin',
      owned: session !== null,
      state: session?.state ?? 'closed',
      pid: session?.child?.pid ?? null,
    };
  }

  async function status() {
    if (platform !== 'darwin') return { ...snapshotSync(), installed: false, external: false };
    const bundle = findSkydiveBundle();
    const pids = bundle ? await runningPids(bundle) : [];
    const ownPid = session?.child?.pid;
    return {
      ...snapshotSync(),
      installed: bundle !== null,
      // Running, but hosted by something else (ChatGPT.app): we have no
      // settings channel to it, so state is unknown and we only re-open it.
      external: pids.some((pid) => pid !== ownPid),
    };
  }

  function teardown() {
    const current = session;
    if (!current) return;
    session = null;
    try { current.server.close(); } catch { /* already closed */ }
    try { fs.rmSync(current.dir, { recursive: true, force: true }); } catch { /* best effort */ }
    emit();
  }

  async function startOwned(bundle, { background }) {
    const dir = fs.mkdtempSync(path.join(tmpRoot, 'cortex-skydive-'));
    const socket = path.join(dir, 'settings.sock');
    const token = crypto.randomBytes(32).toString('hex');
    let hostConn = null;
    let sequence = 0;
    const connected = {};
    connected.promise = new Promise((resolve, reject) => { connected.resolve = resolve; connected.reject = reject; });

    const server = net.createServer((conn) => {
      conn.setTimeout(CONNECT_TIMEOUT_MS, () => conn.destroy());
      conn.on('error', () => conn.destroy());
      conn.once('close', () => { if (conn === hostConn) teardown(); });
      readline.createInterface({ input: conn }).on('line', (line) => {
        if (conn !== hostConn) {
          // The first line of an unauthenticated peer must be the token.
          if (hostConn || line !== token) return conn.destroy();
          hostConn = conn;
          conn.setTimeout(0);
          return connected.resolve();
        }
        if (!session) return;
        if (line === 'open-composer' || line === 'open-settings' || line.startsWith('agent-ready ')) return;
        try {
          const message = JSON.parse(line);
          if (message && message.sequence === -1 && message.visible != null) {
            session.state = launcherState(message);
            emit();
          }
        } catch { /* ignore unknown lines */ }
      });
    });
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(socket, () => { server.off('error', reject); resolve(); });
    });

    const child = spawn(path.join(bundle, 'Contents', 'MacOS', 'Skydive'), [], {
      detached: false,
      stdio: 'ignore',
      env: {
        ...process.env,
        SKYDIVE_HELPER: '0',
        SKYDIVE_SETTINGS_SOCKET: socket,
        SKYDIVE_SETTINGS_TOKEN: token,
        SKYDIVE_BACKGROUND_LAUNCH: background ? '1' : '0',
      },
    });
    session = {
      child, server, dir, socket, state: 'closed',
      send(payload) {
        if (hostConn?.writable) hostConn.write(`${JSON.stringify({ sequence: sequence += 1, ...payload })}\n`);
      },
    };
    child.once('exit', () => teardown());
    child.once('error', () => teardown());

    const timeout = setTimeout(() => connected.reject(new Error('Skydive did not connect to the host channel.')), CONNECT_TIMEOUT_MS);
    try {
      await connected.promise;
    } catch (error) {
      try { child.kill('SIGTERM'); } catch { /* gone */ }
      teardown();
      throw error;
    } finally {
      clearTimeout(timeout);
    }
    const login = account();
    if (login) hostConnWrite(login);
    emit();

    function hostConnWrite(loginPayload) {
      if (hostConn?.writable) hostConn.write(`${JSON.stringify({ sequence: 0, login: loginPayload })}\n`);
    }
  }

  /**
   * Bring Skydive up: re-open a running instance, or open it through
   * LaunchServices. Self-hosting (`host: true`) is opt-in and unproven.
   */
  async function launch({ background = false, host = false } = {}) {
    if (platform !== 'darwin') return { ok: false, reason: 'unsupported' };
    if (launching) return launching;
    launching = (async () => {
      const bundle = findSkydiveBundle();
      if (!bundle) return { ok: false, reason: 'not_installed' };
      if (session) return { ok: true, mode: 'owned', ...snapshotSync() };
      const pids = await runningPids(bundle);
      if (pids.length > 0) {
        await openBundle(bundle);
        return { ok: true, mode: 'external', external: true, pid: pids[0] };
      }
      // Skydive only accepts the real ChatGPT host on its settings channel,
      // so by default just open it. Hosting stays opt-in (`host: true`).
      if (!host) {
        await openBundle(bundle);
        return { ok: true, mode: 'opened', external: false };
      }
      try {
        await startOwned(bundle, { background });
      } catch (error) {
        return { ok: false, reason: 'launch_failed', message: String(error?.message || error) };
      }
      return { ok: true, mode: 'owned', ...snapshotSync() };
    })().finally(() => { launching = null; });
    return launching;
  }

  /** Ask Skydive to stop the in-flight task. Only possible for an owned session. */
  function stop() {
    if (!session || session.state !== 'working') return { ok: false, reason: session ? 'idle' : 'not_owned' };
    session.send({ stop: true });
    return { ok: true };
  }

  function isApprovedRenderer(event) {
    const frameUrl = event?.senderFrame?.url || event?.sender?.getURL?.() || '';
    const origin = parseOrigin(frameUrl);
    return !!origin && origin === parseOrigin(getAppUrl());
  }

  function registerIpc() {
    if (ipcRegistered) return;
    ipcRegistered = true;
    const guard = (fn) => async (event, ...args) => {
      if (!isApprovedRenderer(event)) throw new Error('Skydive is only available to the Cortex renderer');
      return fn(...args);
    };
    ipcMain.handle('skydive:status', guard(() => status()));
    ipcMain.handle('skydive:launch', guard(() => launch()));
    ipcMain.handle('skydive:stop', guard(() => stop()));
  }

  return {
    register: registerIpc,
    status,
    launch,
    stop,
    dispose() {
      if (session) {
        try { session.child.kill('SIGTERM'); } catch { /* gone */ }
        teardown();
      }
    },
  };
}

module.exports = { createSkydiveController, findBundle, launcherState, listRunningPids, SKYDIVE_BUNDLE_ID };
