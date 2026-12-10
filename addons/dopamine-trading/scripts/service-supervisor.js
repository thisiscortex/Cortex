#!/usr/bin/env node
'use strict';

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
const root = path.resolve(argValue(args, '--root', path.resolve(__dirname, '..')));
const configFile = path.resolve(argValue(args, '--config'));
const rulesFile = path.resolve(argValue(args, '--rules'));
const executionEnvFile = path.resolve(argValue(args, '--execution-env'));
const enabledFile = path.resolve(argValue(args, '--enabled-file'));
const supervisorPidFile = path.resolve(argValue(args, '--supervisor-pid-file'));
const workerPidFile = path.resolve(argValue(args, '--worker-pid-file'));
const statusFile = path.resolve(argValue(args, '--status-file'));
const outputFile = path.resolve(argValue(args, '--output-file'));
const serviceEntry = path.join(root, 'scripts', 'service.js');

let worker = null;
let stopping = false;
let restartCount = 0;
let restartTimer = null;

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

function sanitizedEnvironment() {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/(private.?key|seed|mnemonic|password|secret|token|credential|auth)/i.test(key)) delete env[key];
  }
  env.CORTEX_DOPAMINE_EXECUTION_ENV_FILE = executionEnvFile;
  env.ELECTRON_RUN_AS_NODE = '1';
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
  writeStatus({ lastExitCode: exitCode ?? null, lastExitSignal: signal || null, nextRestartAt: new Date(Date.now() + delay).toISOString() });
  restartTimer = setTimeout(startWorker, delay);
}

function startWorker() {
  if (stopping || !enabled()) return void shutdown(0);
  if (!fs.existsSync(serviceEntry)) throw new Error(`Trading service entry is missing: ${serviceEntry}`);

  const output = fs.openSync(outputFile, 'a', 0o600);
  worker = spawn(process.execPath, [serviceEntry, '--config', configFile, '--rules', rulesFile], {
    cwd: root,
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

function shutdown(code = 0) {
  if (stopping && !worker) {
    remove(workerPidFile);
    remove(supervisorPidFile);
    remove(statusFile);
    process.exit(code);
  }
  stopping = true;
  if (restartTimer) clearTimeout(restartTimer);
  writeStatus();
  if (!worker || worker.exitCode !== null || worker.killed) {
    worker = null;
    remove(workerPidFile);
    remove(supervisorPidFile);
    remove(statusFile);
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
    remove(workerPidFile);
    remove(supervisorPidFile);
    remove(statusFile);
    process.exit(code);
  });
  try { child.kill('SIGTERM'); } catch { process.exit(code); }
}

function main() {
  for (const file of [configFile, rulesFile, executionEnvFile, enabledFile]) {
    if (!fs.existsSync(file)) throw new Error(`Required managed service file is missing: ${file}`);
  }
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
  startWorker();
}

if (require.main === module) main();

module.exports = { argValue, sanitizedEnvironment };
