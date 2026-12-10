#!/usr/bin/env node
'use strict';

// Detached supervisor for the Crucix App Store add-on. Structurally a sibling of
// addons/dopamine-trading/scripts/service-supervisor.js: an enabled-file sentinel
// is the desired state, restarts back off exponentially, and every status write
// is an atomic owner-only tmp+rename.
//
// Two deliberate differences from the dopamine supervisor:
//
//  1. It POLLS the sentinel rather than only checking it on worker exit. Crucix
//     is a long-lived server that may never exit on its own, so "stop" has to be
//     able to take effect without waiting for a crash.
//  2. It strips every Cortex-managed Crucix key from the inherited environment.
//     Upstream's loader (apis/utils/env.mjs) only fills keys that are UNSET, so
//     an inherited variable would silently outrank the `.env` the user edited in
//     Cortex. Stripping is what makes the saved config authoritative.

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

function argValue(args, name, fallback = '') {
  const index = args.indexOf(name);
  if (index < 0) return fallback;
  const value = args[index + 1];
  if (!value || value.startsWith('--')) throw new Error(`${name} requires a value`);
  return value;
}

const args = process.argv.slice(2);
const repoDir = path.resolve(argValue(args, '--repo'));
const enabledFile = path.resolve(argValue(args, '--enabled-file'));
const supervisorPidFile = path.resolve(argValue(args, '--supervisor-pid-file'));
const workerPidFile = path.resolve(argValue(args, '--worker-pid-file'));
const statusFile = path.resolve(argValue(args, '--status-file'));
const outputFile = path.resolve(argValue(args, '--output-file'));
const nodeBin = argValue(args, '--node-bin', process.execPath);
// Comma-separated; supplied by lib/crucix-runtime.ts from CRUCIX_MANAGED_KEYS so
// this plain-JS script never has to duplicate the field table.
const managedKeys = argValue(args, '--managed-env-keys', '')
  .split(',')
  .map((key) => key.trim())
  .filter(Boolean);

const serverEntry = path.join(repoDir, 'server.mjs');
const ENABLED_POLL_MS = 2_000;
const shimDir = path.join(path.dirname(enabledFile), 'shim');

let worker = null;
let stopping = false;
let restartCount = 0;
let restartTimer = null;
let enabledTimer = null;

function writePrivate(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, value, { mode: 0o600 });
  try { fs.chmodSync(temporary, 0o600); } catch {}
  fs.renameSync(temporary, file);
}

function remove(file) {
  try { fs.unlinkSync(file); } catch {}
}

function enabled() {
  return fs.existsSync(enabledFile);
}

/**
 * Upstream's server.mjs unconditionally shells out to `open` / `xdg-open` on
 * every successful listen, hijacking the user's system browser — and it does so
 * again on every supervised restart, so a crash loop would spam browser tabs.
 * Cortex shows the dashboard in its own window instead.
 *
 * We cannot edit server.mjs: the checkout is unmodified upstream and the verify
 * script asserts `git status --porcelain` stays empty. So we neutralize the call
 * from the outside by putting a no-op `open` earlier on the worker's PATH. This
 * is contained to the child process, and upstream already tolerates the command
 * failing (`if (err) console.log('Could not auto-open browser')`) — exiting 0
 * means it does not even log.
 *
 * Windows is not covered: there the command is `cmd /c start ""`, and `start` is
 * a cmd builtin rather than a PATH lookup, so a shim cannot intercept it. The
 * only lever would be overriding ComSpec, which would silently break any future
 * exec() upstream adds. Left alone deliberately.
 */
function ensureBrowserShim() {
  if (process.platform === 'win32') return null;
  try {
    fs.mkdirSync(shimDir, { recursive: true, mode: 0o700 });
    const body = [
      '#!/bin/sh',
      '# Installed by Cortex. Swallows Crucix\'s auto-open-browser call so the',
      '# dashboard opens in a Cortex window instead of hijacking your browser.',
      'exit 0',
      '',
    ].join('\n');
    for (const name of ['open', 'xdg-open']) {
      const file = path.join(shimDir, name);
      fs.writeFileSync(file, body, { mode: 0o700 });
      try { fs.chmodSync(file, 0o700); } catch {}
    }
    return shimDir;
  } catch (error) {
    append(`could not install the browser shim: ${error.message}`);
    return null;
  }
}

function sanitizedEnvironment() {
  const env = { ...process.env };
  // Generic secret scrub: Cortex's own provider credentials have no business
  // inside a third-party OSINT process.
  for (const key of Object.keys(env)) {
    if (/(private.?key|seed|mnemonic|password|secret|token|credential|auth)/i.test(key)) delete env[key];
  }
  // Managed-key scrub: makes the saved `.env` authoritative (see header).
  for (const key of managedKeys) delete env[key];
  // Crucix is a plain Node ESM app; when the parent is Electron this makes the
  // forked process behave as vanilla Node.
  env.ELECTRON_RUN_AS_NODE = '1';
  // Shadow `open`/`xdg-open` for this process only (see ensureBrowserShim).
  const shim = ensureBrowserShim();
  if (shim) env.PATH = `${shim}${path.delimiter}${env.PATH || ''}`;
  return env;
}

function writeStatus(extra = {}) {
  writePrivate(statusFile, `${JSON.stringify({
    supervisorPid: process.pid,
    workerPid: worker?.pid || null,
    workerRunning: !!worker && worker.exitCode === null && !worker.killed,
    stopping,
    restartCount,
    updatedAt: new Date().toISOString(),
    ...extra,
  }, null, 2)}\n`);
}

function append(message) {
  fs.mkdirSync(path.dirname(outputFile), { recursive: true, mode: 0o700 });
  fs.appendFileSync(outputFile, `${new Date().toISOString()} [supervisor] ${message}\n`, { mode: 0o600 });
}

function scheduleRestart(exitCode, signal) {
  if (stopping || !enabled()) return void shutdown(0);
  restartCount += 1;
  const delay = Math.min(30_000, 1_000 * (2 ** Math.min(restartCount - 1, 5)));
  append(`worker exited code=${exitCode ?? 'null'} signal=${signal || 'none'}; restart in ${delay}ms`);
  writeStatus({
    lastExitCode: exitCode ?? null,
    lastExitSignal: signal || null,
    nextRestartAt: new Date(Date.now() + delay).toISOString(),
  });
  restartTimer = setTimeout(startWorker, delay);
}

function startWorker() {
  if (stopping || !enabled()) return void shutdown(0);
  if (!fs.existsSync(serverEntry)) throw new Error(`Crucix server entry is missing: ${serverEntry}`);

  const output = fs.openSync(outputFile, 'a', 0o600);
  worker = spawn(nodeBin, [serverEntry], {
    cwd: repoDir,
    env: sanitizedEnvironment(),
    stdio: ['ignore', output, output],
    windowsHide: true,
  });
  fs.closeSync(output);
  writePrivate(workerPidFile, `${worker.pid}\n`);
  append(`worker started pid=${worker.pid}`);
  writeStatus({ workerStartedAt: new Date().toISOString() });

  worker.on('error', (error) => {
    append(`worker spawn error: ${error.message}`);
  });
  worker.on('exit', (code, signal) => {
    remove(workerPidFile);
    worker = null;
    scheduleRestart(code, signal);
  });
}

// A healthy Crucix never exits, so the sentinel has to be polled for "stop" to
// mean anything.
function watchEnabled() {
  enabledTimer = setInterval(() => {
    if (stopping) return;
    if (!enabled()) {
      append('enabled sentinel removed; shutting down');
      shutdown(0);
    }
  }, ENABLED_POLL_MS);
  enabledTimer.unref?.();
}

function cleanup() {
  remove(workerPidFile);
  remove(supervisorPidFile);
  remove(statusFile);
}

function shutdown(code = 0) {
  if (stopping && !worker) {
    cleanup();
    process.exit(code);
  }
  stopping = true;
  if (restartTimer) clearTimeout(restartTimer);
  if (enabledTimer) clearInterval(enabledTimer);
  writeStatus();
  if (!worker || worker.exitCode !== null || worker.killed) {
    worker = null;
    cleanup();
    process.exit(code);
  }

  const child = worker;
  const killer = setTimeout(() => {
    try { child.kill('SIGKILL'); } catch {}
  }, 5_000);
  killer.unref?.();
  child.once('exit', () => {
    clearTimeout(killer);
    worker = null;
    cleanup();
    process.exit(code);
  });
  try { child.kill('SIGTERM'); } catch { cleanup(); process.exit(code); }
}

function main() {
  if (!fs.existsSync(serverEntry)) throw new Error(`Crucix is not installed: ${serverEntry} is missing`);
  if (!enabled()) throw new Error(`Crucix is not enabled: ${enabledFile} is missing`);
  writePrivate(supervisorPidFile, `${process.pid}\n`);
  process.on('SIGTERM', () => shutdown(0));
  process.on('SIGINT', () => shutdown(0));
  process.on('uncaughtException', (error) => {
    append(`fatal supervisor error: ${error.message}`);
    shutdown(1);
  });
  process.on('unhandledRejection', (error) => {
    append(`fatal supervisor rejection: ${error?.message || error}`);
    shutdown(1);
  });
  append(`supervisor started pid=${process.pid}`);
  writeStatus({ supervisorStartedAt: new Date().toISOString() });
  watchEnabled();
  startWorker();
}

if (require.main === module) main();

module.exports = { argValue, sanitizedEnvironment };
