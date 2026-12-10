const fs = require('fs');
const os = require('os');
const path = require('path');
const { randomUUID } = require('crypto');
const { spawnSync } = require('child_process');
const pty = require('node-pty');

const TERMINAL_BUFFER_LIMIT = 240_000;

function createTerminalController({ ipcMain, getMainWindow, projectDir, onEvent }) {
  const sessions = new Map();
  const retiredSessionOwners = new Map();

  const list = (input) => {
    const owner = requestedTerminalOwner(input);
    return Array.from(sessions.values())
      .filter((session) => session.owner === owner)
      .map(publicSession);
  };

  const send = (channel, payload) => {
    onEvent?.(channel, payload);
    const win = getMainWindow?.();
    if (!win || win.isDestroyed()) return;
    win.webContents.send(channel, payload);
  };

  const create = (options = {}) => {
    const id = randomUUID();
    const owner = normalizeTerminalOwner(options.owner);
    const cwd = resolveCwd(options.cwd, projectDir);
    const cols = boundedInt(options.cols, 20, 300, 100);
    const rows = boundedInt(options.rows, 6, 120, 28);
    const env = terminalEnv();
    const { shell, proc } = spawnTerminal({ cols, rows, cwd, env });
    const shellName = path.basename(shell);

    const session = {
      id,
      owner,
      pid: proc.pid,
      proc,
      title: shellName,
      shell,
      cwd,
      cols,
      rows,
      createdAt: new Date().toISOString(),
      exited: false,
      exitCode: null,
      signal: null,
      buffer: '',
      listeners: [],
      resourcesReleased: false,
      killRequested: false,
      killFallbackTimer: null,
    };
    sessions.set(id, session);

    session.listeners.push(proc.onData((data) => {
      session.buffer = `${session.buffer}${data}`.slice(-TERMINAL_BUFFER_LIMIT);
      send('terminal:data', { id, owner: session.owner, data });
    }));
    session.listeners.push(proc.onExit(({ exitCode, signal }) => {
      if (session.exited) return;
      session.exited = true;
      session.exitCode = exitCode;
      session.signal = signal || null;
      if (session.killFallbackTimer) clearTimeout(session.killFallbackTimer);
      // A finished PTY is not an available terminal session. Removing it here
      // keeps subsequent renderer mounts from restoring stale "done" tabs.
      sessions.delete(id);
      rememberRetiredSession(retiredSessionOwners, id, session.owner);
      disposeSessionListeners(session);
      releaseWindowsPtyResources(session);
      send('terminal:exit', { id, owner: session.owner, exitCode, signal: signal || null });
    }));

    return publicSession(session);
  };

  const write = (input = {}) => {
    const { id, data } = input;
    const session = sessions.get(id);
    if (!session || !terminalOwnerMatches(session, input) || session.exited || typeof data !== 'string') return false;
    session.proc.write(data);
    return true;
  };
  const resize = (input = {}) => {
    const { id, cols, rows } = input;
    const session = sessions.get(id);
    if (!session || !terminalOwnerMatches(session, input) || session.exited) return false;
    const nextCols = boundedInt(cols, 20, 300, session.cols);
    const nextRows = boundedInt(rows, 6, 120, session.rows);
    session.cols = nextCols;
    session.rows = nextRows;
    session.proc.resize(nextCols, nextRows);
    return true;
  };
  const kill = (input = {}) => {
    const { id } = input;
    const session = sessions.get(id);
    if (!session) return retiredSessionOwners.get(id) === requestedTerminalOwner(input);
    if (!terminalOwnerMatches(session, input)) return false;
    if (session.exited || session.killRequested) return true;
    session.killRequested = true;
    try {
      terminateSession(session);
    } catch {
      // Process may already be gone.
    }
    return true;
  };
  const adopt = (input = {}) => {
    const fromOwner = normalizeTerminalOwner(input.fromOwner);
    const toOwner = normalizeTerminalOwner(input.toOwner);
    if (!fromOwner.startsWith('conversation:draft:') || !toOwner.startsWith('session:')) {
      throw Object.assign(new Error('Invalid terminal owner adoption.'), { code: 'TERMINAL_INVALID_ADOPTION' });
    }
    if (Array.from(sessions.values()).some((session) => session.owner === toOwner)) {
      throw Object.assign(new Error('The target session already has a terminal.'), { code: 'TERMINAL_ADOPTION_BUSY' });
    }
    for (const session of sessions.values()) {
      if (session.owner === fromOwner) session.owner = toOwner;
    }
    return list({ owner: toOwner });
  };

  ipcMain.handle('terminal-list', (_event, input) => list(input));
  ipcMain.handle('terminal-create', (_event, options) => create(options));
  ipcMain.handle('terminal-write', (_event, input) => write(input));
  ipcMain.handle('terminal-resize', (_event, input) => resize(input));
  ipcMain.handle('terminal-kill', (_event, input) => kill(input));
  ipcMain.handle('terminal-adopt', (_event, input) => adopt(input));

  return {
    list,
    create,
    write,
    resize,
    kill,
    adopt,
    killAll() {
      for (const session of sessions.values()) {
        if (session.exited || session.killRequested) continue;
        session.killRequested = true;
        try {
          terminateSession(session);
        } catch {
          // ignore shutdown races
        }
        disposeSessionListeners(session);
        releaseWindowsPtyResources(session);
      }
      sessions.clear();
    },
  };
}

function rememberRetiredSession(retiredSessionOwners, id, owner) {
  retiredSessionOwners.set(id, owner);
  if (retiredSessionOwners.size > 128) {
    retiredSessionOwners.delete(retiredSessionOwners.keys().next().value);
  }
}

function normalizeTerminalOwner(value) {
  if (typeof value !== 'string') return '';
  const owner = value.trim();
  return owner && owner.length <= 1024 && !/[\0\r\n]/.test(owner) ? owner : '';
}

function requestedTerminalOwner(input) {
  return normalizeTerminalOwner(input?.owner);
}

function terminalOwnerMatches(session, input) {
  return session.owner === requestedTerminalOwner(input);
}

function disposeSessionListeners(session) {
  for (const listener of session.listeners.splice(0)) {
    try { listener?.dispose?.(); } catch { /* already detached */ }
  }
}

function terminateSession(session) {
  if (process.platform !== 'win32') {
    session.proc.kill();
    return;
  }

  // node-pty 1.1.x implements kill() by forking a helper that attaches to the
  // console. If the shell wins the race and exits first, that helper prints
  // "AttachConsole failed". taskkill owns Windows tree termination directly;
  // the normal node-pty exit notification then performs resource cleanup.
  const pid = session.proc?.pid;
  if (pid) {
    spawnSync('taskkill.exe', ['/pid', String(pid), '/T', '/F'], {
      windowsHide: true,
      stdio: 'ignore',
      timeout: 5_000,
    });
  }
  session.killFallbackTimer = setTimeout(() => {
    if (session.exited) return;
    releaseWindowsPtyResources(session);
  }, 1_500);
  session.killFallbackTimer.unref?.();
}

// node-pty 1.1.x closes the ConPTY output pipe after a normal child exit but
// leaves the input socket and conout worker referenced. Killing at that point
// launches its console-list helper too late and produces "AttachConsole
// failed". Release only the orphaned JS resources after onExit instead.
function releaseWindowsPtyResources(session) {
  if (process.platform !== 'win32' || session.resourcesReleased) return;
  session.resourcesReleased = true;
  const agent = session.proc?._agent;
  if (!agent) return;
  try {
    if (agent._closeTimeout) clearTimeout(agent._closeTimeout);
  } catch { /* private field changed in a future node-pty */ }
  for (const socket of [agent._inSocket, agent._outSocket]) {
    try { socket?.destroy?.(); } catch { /* already closed */ }
  }
  try { agent._conoutSocketWorker?.dispose?.(); } catch { /* already disposed */ }
}

function publicSession(session) {
  return {
    id: session.id,
    owner: session.owner,
    pid: session.pid,
    title: session.title,
    shell: session.shell,
    cwd: session.cwd,
    cols: session.cols,
    rows: session.rows,
    createdAt: session.createdAt,
    exited: session.exited,
    exitCode: session.exitCode,
    signal: session.signal,
    buffer: session.buffer,
  };
}

function spawnTerminal({ cols, rows, cwd, env }) {
  const errors = [];
  ensureNodePtySpawnHelperExecutable();
  for (const shell of resolveShellCandidates()) {
    const args = shellArgs(shell);
    try {
      return {
        shell,
        proc: pty.spawn(shell, args, {
          name: 'xterm-256color',
          cols,
          rows,
          cwd,
          env: { ...env, SHELL: shell },
        }),
      };
    } catch (e) {
      errors.push(`${shell}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  throw new Error(`Could not start terminal (${errors.join('; ')})`);
}

function ensureNodePtySpawnHelperExecutable() {
  if (process.platform === 'win32') return;
  try {
    const utils = require('node-pty/lib/utils');
    const native = utils.loadNativeModule('pty');
    const unixTerminalDir = path.dirname(require.resolve('node-pty/lib/unixTerminal.js'));
    const helper = path
      .resolve(unixTerminalDir, `${native.dir}/spawn-helper`)
      .replace('app.asar', 'app.asar.unpacked')
      .replace('node_modules.asar', 'node_modules.asar.unpacked');
    const stat = fs.statSync(helper);
    if (!stat.isFile()) return;
    try {
      fs.accessSync(helper, fs.constants.X_OK);
    } catch {
      fs.chmodSync(helper, stat.mode | 0o111);
    }
  } catch {
    // If the helper cannot be repaired here, pty.spawn will surface the failure.
  }
}

function shellArgs(shell) {
  if (process.platform === 'win32') return [];
  return path.basename(shell) === 'fish' ? ['-l'] : ['-l'];
}

function resolveShellCandidates() {
  if (process.platform === 'win32') {
    return uniqueExistingExecutables([process.env.ComSpec, 'cmd.exe']);
  }

  return uniqueExistingExecutables([
    process.env.SHELL,
    userLoginShell(),
    '/bin/zsh',
    '/opt/homebrew/bin/zsh',
    '/usr/local/bin/zsh',
    '/bin/bash',
    '/bin/sh',
  ]);
}

function userLoginShell() {
  try {
    const passwd = fs.readFileSync('/etc/passwd', 'utf8');
    const home = os.homedir();
    const user = os.userInfo().username;
    const line = passwd
      .split('\n')
      .find((entry) => entry.startsWith(`${user}:`) || (home && entry.includes(`:${home}:`)));
    const shell = line?.split(':').at(-1)?.trim();
    return shell || null;
  } catch {
    return null;
  }
}

function uniqueExistingExecutables(values) {
  const seen = new Set();
  const out = [];
  for (const value of values) {
    if (typeof value !== 'string') continue;
    const shell = value.trim();
    if (!shell || seen.has(shell)) continue;
    if (path.isAbsolute(shell) && !isExecutableFile(shell)) continue;
    seen.add(shell);
    out.push(shell);
  }
  return out.length ? out : process.platform === 'win32' ? ['cmd.exe'] : ['/bin/sh'];
}

function isExecutableFile(value) {
  try {
    fs.accessSync(value, fs.constants.X_OK);
    return fs.statSync(value).isFile();
  } catch {
    return false;
  }
}

function terminalEnv() {
  return {
    ...process.env,
    SHELL:
      process.platform === 'win32'
        ? process.env.ComSpec || 'cmd.exe'
        : process.env.SHELL || userLoginShell() || '/bin/zsh',
    PATH: terminalPath(process.env.PATH),
    TERM: 'xterm-256color',
    COLORTERM: 'truecolor',
  };
}

function terminalPath(value) {
  if (process.platform === 'win32') return value || process.env.Path || '';
  return uniquePathEntries([
    path.join(os.homedir(), '.local/bin'),
    '/opt/homebrew/bin',
    '/opt/homebrew/sbin',
    '/usr/local/bin',
    '/usr/bin',
    '/bin',
    '/usr/sbin',
    '/sbin',
    ...(typeof value === 'string' ? value.split(':') : []),
  ]).join(':');
}

function uniquePathEntries(entries) {
  const seen = new Set();
  return entries.filter((entry) => {
    if (!entry || seen.has(entry)) return false;
    seen.add(entry);
    return true;
  });
}

function resolveCwd(value, projectDir) {
  const preferred = typeof value === 'string' && value.trim() ? value.trim() : projectDir;
  const fallback = os.homedir();
  const resolved = path.resolve((preferred || fallback).replace(/^~(?=$|\/)/, os.homedir()));
  try {
    if (fs.statSync(resolved).isDirectory()) return resolved;
  } catch {
    // fall through
  }
  return fallback;
}

function boundedInt(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.round(number)));
}

module.exports = { createTerminalController };
