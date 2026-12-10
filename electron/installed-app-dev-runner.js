'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HASH = /^[a-f0-9]{64}$/;
const MAX_OUTPUT_BYTES = 1024 * 1024;
const MAX_DIAGNOSTIC_BYTES = 128 * 1024;
const PACKAGE_MANAGER = 'bun@1.3.14';
const RUN_SCRIPT = 'cortex:run';

function redact(value) {
  return String(value || '')
    .replaceAll(os.homedir(), '<home>')
    .replace(/((?:token|secret|password|api[_-]?key)[=:]\s*)[^\s,;]+/gi, '$1[redacted]')
    .replace(/https?:\/\/[^\s/@:]+:[^\s/@]+@/gi, 'https://[redacted]@');
}

function safePlan(plan) {
  if (!plan || typeof plan !== 'object' || !path.isAbsolute(plan.executable) || !path.isAbsolute(plan.cwd)
    || !['electron', 'tauri'].includes(plan.runtime)
    || plan.packageManager !== PACKAGE_MANAGER || plan.script !== RUN_SCRIPT
    || !Array.isArray(plan.args) || plan.args.some((arg) => typeof arg !== 'string' || arg.length > 4096)
    || (plan.runtime === 'electron' && (plan.args.length !== 4 || plan.args[0] !== 'run' || plan.args[1] !== RUN_SCRIPT
      || plan.args[2] !== '--' || !plan.args[3].startsWith('--user-data-dir=')))
    || (plan.runtime === 'tauri' && (plan.args.length !== 2 || plan.args[0] !== 'run' || plan.args[1] !== RUN_SCRIPT))
    || !path.isAbsolute(plan.logFile || '')
    || !plan.env || typeof plan.env !== 'object' || Array.isArray(plan.env)
    || !HASH.test(plan.sourceHash || '') || !HASH.test(plan.lockHash || '') || !HASH.test(plan.binaryHash || '')) {
    throw Object.assign(new Error('Native development launch plan is invalid.'), { code: 'INSTALLED_APP_DEV_PLAN_INVALID' });
  }
  const executable = fs.lstatSync(plan.executable, { throwIfNoEntry: false });
  const cwd = fs.lstatSync(plan.cwd, { throwIfNoEntry: false });
  const profile = plan.runtime === 'electron' ? plan.args[3].slice('--user-data-dir='.length) : null;
  const profileStat = profile ? fs.lstatSync(profile, { throwIfNoEntry: false }) : null;
  const revisionRoot = path.dirname(path.resolve(plan.logFile));
  const expectedLog = path.join(revisionRoot, 'native-debug.log');
  const logStat = fs.lstatSync(plan.logFile, { throwIfNoEntry: false });
  if (!executable?.isFile() || executable.isSymbolicLink() || !/^bun(?:\.exe)?$/i.test(path.basename(plan.executable))
    || !cwd?.isDirectory() || cwd.isSymbolicLink()
    || (plan.runtime === 'electron' && (!path.isAbsolute(profile) || !profileStat?.isDirectory() || profileStat.isSymbolicLink()
      || !path.resolve(profile).startsWith(`${revisionRoot}${path.sep}`)))
    || path.resolve(plan.cwd) !== path.join(revisionRoot, 'source')
    || path.resolve(plan.logFile) !== expectedLog
    || (logStat && (!logStat.isFile() || logStat.isSymbolicLink()))) {
    throw Object.assign(new Error('Native development launch targets are unsafe.'), { code: 'INSTALLED_APP_DEV_PLAN_INVALID' });
  }
  for (const key of Object.keys(plan.env)) {
    if (/^(?:CORTEX|OPENAI|ANTHROPIC|GITHUB|GH_|CSC_|APPLE_|AWS_|AZURE_)/i.test(key)
      || /(?:TOKEN|SECRET|PASSWORD|API_KEY|PROXY)/i.test(key) || ['NODE_OPTIONS', 'BUN_OPTIONS', 'RUSTFLAGS'].includes(key)) {
      throw Object.assign(new Error('Native development environment is unsafe.'), { code: 'INSTALLED_APP_DEV_PLAN_INVALID' });
    }
  }
  return plan;
}

function createInstalledAppDevRunner({ spawnProcess = spawn, platform = process.platform } = {}) {
  const runs = new Map();
  const history = new Map();
  let closed = false;

  function publicStatus(run, extra = {}) {
    if (!run) return { state: 'stopped', running: false, ...extra };
    return {
      state: run.state,
      running: run.state === 'starting' || run.state === 'running',
      sourceHash: run.sourceHash,
      binaryHash: run.binaryHash,
      runId: run.runId,
      ...(Number.isSafeInteger(run.pid) ? { pid: run.pid } : {}),
      startedAt: run.startedAt,
      ...(run.exitedAt ? { exitedAt: run.exitedAt } : {}),
      ...(run.exitCode !== undefined ? { exitCode: run.exitCode } : {}),
      ...(run.signal !== undefined ? { signal: run.signal } : {}),
      ...(run.message ? { message: run.message } : {}),
      logBytes: run.outputBytes,
      logTruncated: run.logTruncated,
      ...(run.logUpdatedAt ? { logUpdatedAt: run.logUpdatedAt } : {}),
      ...extra,
    };
  }

  function status(id) {
    if (!ID.test(id || '')) return { state: 'stopped', running: false };
    return publicStatus(runs.get(id) || history.get(id));
  }

  function append(run, stream, chunk) {
    if (run.outputBytes >= MAX_OUTPUT_BYTES) { run.logTruncated = true; return; }
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    const remaining = MAX_OUTPUT_BYTES - run.outputBytes;
    const text = redact(bytes.subarray(0, remaining).toString('utf8'));
    const at = new Date().toISOString();
    const formatted = text.split(/\r?\n/).map((line) => `[${at}] [${stream}] ${line}`).join('\n');
    run.output += `${run.output ? '\n' : ''}${formatted}`;
    run.outputBytes += Math.min(bytes.length, remaining);
    run.logTruncated ||= bytes.length > remaining;
    run.logUpdatedAt = at;
    try { fs.appendFileSync(run.logFile, `${formatted}\n`, { encoding: 'utf8', mode: 0o600 }); }
    catch { /* In-memory diagnostics remain available if the owned log cannot be updated. */ }
  }

  function diagnostics(id) {
    if (!ID.test(id || '')) return { ...publicStatus(null), log: '', capturedAt: new Date().toISOString() };
    const run = runs.get(id) || history.get(id);
    if (!run) return { ...publicStatus(null), log: '', capturedAt: new Date().toISOString() };
    const output = redact(run.output || '');
    return {
      ...publicStatus(run),
      log: output.length > MAX_DIAGNOSTIC_BYTES ? output.slice(-MAX_DIAGNOSTIC_BYTES) : output,
      capturedAt: new Date().toISOString(),
    };
  }

  function finalize(id, run, code, signal, failure) {
    if (run.finalized) return;
    const exitDetail = failure?.message || `exitCode=${typeof code === 'number' ? code : 'null'} signal=${signal || 'null'}`;
    append(run, 'system', exitDetail);
    run.finalized = true;
    run.state = failure || (code !== 0 && code !== null) ? 'failed' : 'stopped';
    run.exitCode = typeof code === 'number' ? code : null;
    run.signal = signal || null;
    run.exitedAt = new Date().toISOString();
    const tail = redact(run.output).split(/\r?\n/).filter(Boolean).slice(-8).join('\n').slice(-4000);
    run.message = redact(failure?.message || tail || '').slice(0, 4000) || undefined;
    if (runs.get(id) === run) runs.delete(id);
    history.set(id, run);
    run.resolveExit?.();
  }

  async function start(id, launchPlan) {
    if (!ID.test(id || '')) throw Object.assign(new Error('Installed app identity is invalid.'), { code: 'INSTALLED_APP_DEV_ID_INVALID' });
    // Cortex is quitting: a launch whose preparation finishes now would outlive it.
    if (closed) throw Object.assign(new Error('Cortex is quitting; the development app was not started.'), { code: 'INSTALLED_APP_DEV_CLOSED' });
    const plan = safePlan(launchPlan);
    const current = runs.get(id);
    if (current && current.state !== 'failed') {
      if (current.sourceHash === plan.sourceHash && current.binaryHash === plan.binaryHash) return publicStatus(current, { reused: true });
      await stop(id);
    }
    const run = {
      state: 'starting', sourceHash: plan.sourceHash, binaryHash: plan.binaryHash,
      runId: randomUUID(), startedAt: new Date().toISOString(), output: '', outputBytes: 0,
      logFile: plan.logFile, logTruncated: false, finalized: false,
    };
    history.delete(id);
    runs.set(id, run);
    let child;
    try {
      fs.writeFileSync(run.logFile, '', { encoding: 'utf8', mode: 0o600 });
      try { fs.chmodSync(run.logFile, 0o600); } catch { /* Windows. */ }
      append(run, 'system', `runId=${run.runId} source=${run.sourceHash} binary=${run.binaryHash}`);
      child = spawnProcess(plan.executable, plan.args, {
        cwd: plan.cwd,
        env: plan.env,
        shell: false,
        windowsHide: false,
        detached: platform !== 'win32',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      run.child = child;
      run.pid = child.pid;
      append(run, 'system', `pid=${Number.isSafeInteger(child.pid) ? child.pid : 'pending'} process=${plan.runtime}`);
      run.exitPromise = new Promise((resolve) => { run.resolveExit = resolve; });
      child.stdout?.on('data', (chunk) => append(run, 'stdout', chunk));
      child.stderr?.on('data', (chunk) => append(run, 'stderr', chunk));
      child.once('exit', (code, signal) => finalize(id, run, code, signal));
      child.once('error', (error) => finalize(id, run, null, null, error));
      await new Promise((resolve, reject) => {
        const timer = setTimeout(resolve, 450);
        const failed = () => { clearTimeout(timer); reject(new Error(run.message || 'Native development process exited during startup.')); };
        child.once('error', failed);
        child.once('exit', failed);
      });
      if (run.finalized) throw new Error(run.message || 'Native development process exited during startup.');
      run.state = 'running';
      return publicStatus(run);
    } catch (error) {
      finalize(id, run, child?.exitCode ?? null, child?.signalCode ?? null, error);
      throw Object.assign(new Error(run.message || 'Native development process could not start.'), { code: 'INSTALLED_APP_DEV_START_FAILED' });
    }
  }

  async function killTree(run, signal) {
    const child = run.child;
    if (!child?.pid || run.finalized) return;
    if (platform === 'win32') {
      if (signal === 'SIGKILL') spawnProcess('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      else child.kill();
      return;
    }
    try { process.kill(-child.pid, signal); }
    catch { try { child.kill(signal); } catch { /* already exited */ } }
  }

  async function stop(id) {
    const run = runs.get(id);
    if (!run) return publicStatus(history.get(id), { state: 'stopped', running: false });
    await killTree(run, 'SIGTERM');
    await Promise.race([run.exitPromise, new Promise((resolve) => setTimeout(resolve, 3000))]);
    if (!run.finalized) {
      await killTree(run, 'SIGKILL');
      await Promise.race([run.exitPromise, new Promise((resolve) => setTimeout(resolve, 1000))]);
    }
    if (!run.finalized) finalize(id, run, null, 'SIGKILL');
    return publicStatus(history.get(id) || run, { state: 'stopped', running: false });
  }

  async function restart(id, launchPlan) {
    await stop(id);
    return start(id, launchPlan);
  }

  async function stopAll() {
    await Promise.all([...runs.keys()].map((id) => stop(id)));
  }

  /**
   * Quit path: refuses further starts and stops every run. Resolves to null
   * without work to wait for, so the caller does not delay quitting.
   */
  function shutdown() {
    closed = true;
    if (!runs.size) return null;
    // Windows has no graceful group signal, and ending only the root would
    // orphan its children, so the whole tree is ended while the root is alive.
    if (platform === 'win32') for (const run of runs.values()) void killTree(run, 'SIGKILL');
    return stopAll();
  }

  return { diagnostics, restart, shutdown, start, status, stop, stopAll };
}

module.exports = { createInstalledAppDevRunner, __testUtils: { redact, safePlan } };
