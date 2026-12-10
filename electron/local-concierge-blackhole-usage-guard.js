'use strict';

// Development-only, read-only CoreAudio contention guard. The native helper
// owns the exact BlackHole identities and accepts no arguments; this wrapper
// reduces its diagnostic process list to one bounded readiness result before
// anything can cross Electron's native-host boundary.

const { execFile: execFileDefault } = require('node:child_process');
const fsDefault = require('node:fs');

const GUARD_PATH_ENV = 'CORTEX_LOCAL_CONCIERGE_BLACKHOLE_USAGE_GUARD';
const MAX_OUTPUT_BYTES = 32 * 1024;
const COMMAND_TIMEOUT_MS = 2_000;
const BLOCKERS = new Set(['blackhole_in_use', 'probe_failed']);
const BUNDLE_ID = /^(?:[A-Za-z0-9][A-Za-z0-9.-]{0,254})?$/;

function blocked(blocker = 'probe_failed') {
  return Object.freeze({ ready: false, blocker });
}

function exactKeys(value, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return actual.length === expected.length
    && actual.every((key, index) => key === expected[index]);
}

function parseProbe(stdout) {
  if (Buffer.byteLength(String(stdout || ''), 'utf8') > MAX_OUTPUT_BYTES) return blocked();
  let value;
  try { value = JSON.parse(String(stdout || '')); } catch { return blocked(); }
  if (!exactKeys(value, ['schemaVersion', 'status', 'blocker', 'clients'])
    || value.schemaVersion !== 1
    || !['ready', 'blocked'].includes(value.status)
    || !Array.isArray(value.clients)
    || value.clients.length > 64) return blocked();
  for (const client of value.clients) {
    if (!exactKeys(client, ['pid', 'bundleId', 'blackHole2ch', 'blackHole16ch'])
      || !Number.isSafeInteger(client.pid) || client.pid < 0
      || typeof client.bundleId !== 'string' || !BUNDLE_ID.test(client.bundleId)
      || typeof client.blackHole2ch !== 'boolean'
      || typeof client.blackHole16ch !== 'boolean'
      || (!client.blackHole2ch && !client.blackHole16ch)) return blocked();
  }
  if (value.status === 'ready') {
    return value.blocker === null && value.clients.length === 0
      ? Object.freeze({ ready: true, blocker: null })
      : blocked();
  }
  return typeof value.blocker === 'string' && BLOCKERS.has(value.blocker)
    ? blocked(value.blocker)
    : blocked();
}

function createMacosBlackHoleUsageGuard({
  execFile = execFileDefault,
  fs = fsDefault,
  sourceEnv = process.env,
  executablePath = sourceEnv?.[GUARD_PATH_ENV],
  commandTimeoutMs = COMMAND_TIMEOUT_MS,
} = {}) {
  if (typeof execFile !== 'function' || !fs || typeof fs.lstatSync !== 'function'
    || !sourceEnv || typeof sourceEnv !== 'object'
    || !Number.isSafeInteger(commandTimeoutMs)
    || commandTimeoutMs < 250 || commandTimeoutMs > COMMAND_TIMEOUT_MS) {
    throw new TypeError('The BlackHole usage guard dependencies are invalid.');
  }
  let executable = null;
  try {
    if (typeof executablePath === 'string' && executablePath.startsWith('/')) {
      const stat = fs.lstatSync(executablePath);
      if (stat.isFile() && !stat.isSymbolicLink() && (stat.mode & 0o111) !== 0
        && stat.size >= 4 && stat.size <= 4 * 1024 * 1024) executable = executablePath;
    }
  } catch { /* missing or unsafe helper fails closed below */ }
  const childEnv = {};
  for (const key of ['HOME', 'USER', 'LOGNAME', 'TMPDIR', 'LANG', 'LC_ALL', '__CF_USER_TEXT_ENCODING']) {
    if (typeof sourceEnv[key] === 'string') childEnv[key] = sourceEnv[key];
  }

  return async function blackHoleUsageGuard() {
    if (!executable) return blocked();
    return new Promise((resolve) => {
      try {
        execFile(executable, [], {
          encoding: 'utf8',
          timeout: commandTimeoutMs,
          maxBuffer: MAX_OUTPUT_BYTES,
          env: childEnv,
        }, (_error, stdout) => resolve(parseProbe(stdout)));
      } catch {
        resolve(blocked());
      }
    });
  };
}

module.exports = {
  GUARD_PATH_ENV,
  createMacosBlackHoleUsageGuard,
  parseProbe,
};
