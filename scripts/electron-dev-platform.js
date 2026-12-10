'use strict';

const fs = require('node:fs');
const path = require('node:path');

function quoteCmdToken(value) {
  const text = String(value);
  if (/\0|\r|\n/.test(text)) throw new Error('Windows command arguments cannot contain NUL or newlines.');
  return `"${text.replace(/%/g, '%%').replace(/"/g, '""')}"`;
}

function cmdInvocation(command, args) {
  return `"${[command, ...args].map(quoteCmdToken).join(' ')}"`;
}

function localBinLaunch(binDir, name, args, options = {}) {
  const platform = options.platform || process.platform;
  const exists = options.exists || fs.existsSync;
  if (platform !== 'win32') {
    return { command: path.posix.join(binDir, name), args: [...args], kind: 'posix' };
  }

  const exe = path.join(binDir, `${name}.exe`);
  if (exists(exe)) return { command: exe, args: [...args], kind: 'exe' };

  const cmd = path.join(binDir, `${name}.cmd`);
  const comspec = options.comspec || process.env.ComSpec || 'cmd.exe';
  return {
    command: comspec,
    args: ['/d', '/s', '/c', cmdInvocation(cmd, args)],
    kind: 'cmd',
    shim: cmd,
    windowsVerbatimArguments: true,
  };
}

/**
 * Signals that shut the whole development tree down, each with the
 * conventional 128 + signal-number exit code.
 *
 * SIGHUP is here because the launcher spawns Next and Electron detached, in
 * their own process groups. When the terminal — or a tool session that started
 * the launcher — goes away, only the launcher receives the hangup. Without a
 * handler it exited on the spot, skipped the shutdown coordinator, and left
 * Next and Electron running as orphans with a dead stdout and stderr.
 */
const LAUNCHER_SHUTDOWN_SIGNALS = Object.freeze({ SIGHUP: 129, SIGINT: 130, SIGTERM: 143 });

function childExitCode(code, signal) {
  if (Number.isInteger(code)) return code;
  if (typeof signal === 'string' && Object.hasOwn(LAUNCHER_SHUTDOWN_SIGNALS, signal)) return LAUNCHER_SHUTDOWN_SIGNALS[signal];
  return 1;
}

module.exports = { LAUNCHER_SHUTDOWN_SIGNALS, childExitCode, cmdInvocation, localBinLaunch, quoteCmdToken };
