import { spawn, spawnSync } from 'child_process';
import { createHash } from 'crypto';
import fs from 'fs';
import path from 'path';
import type { ManagedService } from '../manifest';
import { atomicWriteJson, readJsonFile, resolveInside } from '../fs';
import { appPaths } from '../paths';
import { EngineError } from './types';
import { withoutAppApprovalEnvironment } from '../host-bridge/private-env';
import { reportAppServiceFailure } from '../app-reporting';
import { classifyExit } from '@/electron/observability/app-policy';
import { resolveAppStoreRuntimeInvocation } from '../node-runtime';
import { withoutTransientGitConfigEnvironment } from './environment';

/**
 * Start and stop the services a strategy does not start for itself.
 *
 * Compose owns its containers' lifecycle; an npm package that serves has no
 * such owner, so Cortex becomes it. The design is taken from
 * A pid file alone is not proof. Pids are reused, so a stale file can name a process that now
 * belongs to somebody else — and acting on it would SIGTERM a stranger. Every
 * pid is therefore checked against the command line that was recorded when it
 * was written.
 */

interface ProcessRecord {
  pid: number;
  /** Substring of the command line, used to prove the pid is still ours. */
  marker: string;
  startedAt: string;
  /** The OS start time of the pid (POSIX), which survives a renamed process. */
  processStarted?: string;
  /** Fingerprint of the host token the process was given (never the token). */
  hostToken?: string;
}

/** A short, non-reversible fingerprint of a host token, for "which grant was this started with". */
export function hostTokenFingerprint(token: string): string {
  return createHash('sha256').update(token).digest('hex').slice(0, 16);
}

/** The fingerprint of the host token a running service was started with; null when unknown. */
export function serviceHostTokenFingerprint(appId: string, serviceId: string): string | null {
  if (!serviceRunning(appId, serviceId)) return null;
  return readJsonFile<ProcessRecord>(recordFile(appId, serviceId))?.hostToken ?? null;
}

export interface ServiceShutdownProbe {
  /** The selected managed service port. */
  port: number;
  /** The service's declared bounded health endpoint. */
  healthPath: string;
  /** Test seam; production uses the loopback Fetch API. */
  fetchImpl?: typeof fetch;
}

const SHUTDOWN_PROBE_TIMEOUT_MS = 1_000;
const SHUTDOWN_PROBE_MAX_BYTES = 64 * 1024;

/**
 * Pids Cortex is deliberately stopping, by `${appId}:${serviceId}`. Their exit
 * is expected and must not be reported as a failure.
 */
const expectedStops = new Map<string, number>();

function expectStop(appId: string, serviceId: string, pid: number): void {
  expectedStops.set(`${appId}:${serviceId}`, pid);
}

/**
 * Report an unexpected exit of a service this process started. Only the exit
 * classification leaves; the service's output stays in its own log file.
 */
function observeServiceExit(appId: string, serviceId: string, child: ReturnType<typeof spawn>): void {
  const key = `${appId}:${serviceId}`;
  child.once('error', (error: NodeJS.ErrnoException) => {
    try {
      reportAppServiceFailure(appId, serviceId, { operation: 'startup', reason: 'abnormal-exit', ...(error.code ? { code: error.code } : {}) });
    } catch { /* Reporting must never affect the service. */ }
  });
  child.once('exit', (code, signal) => {
    if (expectedStops.get(key) === child.pid) {
      expectedStops.delete(key);
      return;
    }
    try {
      const failure = classifyExit(code, signal);
      if (failure) reportAppServiceFailure(appId, serviceId, failure);
    } catch { /* Reporting must never affect the service. */ }
  });
}

function recordFile(appId: string, serviceId: string): string {
  return path.join(appPaths(appId).runtime, `${serviceId}.json`);
}

function logFile(appId: string, serviceId: string): string {
  return path.join(appPaths(appId).logs, `${serviceId}.log`);
}

function processAlive(pid: number): boolean {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * Resolve a bare command (e.g. "node") to an absolute path by searching PATH.
 *
 * `spawn()` without `shell: true` is supposed to do this itself, but under
 * Bun it does not reliably find a bare command once `env` is overridden — the
 * merged env still carries a valid PATH, yet the spawn fails ENOENT for the
 * command name itself. Doing the PATH search ourselves and handing spawn an
 * absolute path sidesteps whatever Bun's resolver is doing, without the
 * injection risk `shell: true` would add for manifest-declared args.
 */
function resolveExecutable(cmd: string, env: NodeJS.ProcessEnv = process.env): string {
  if (cmd.includes(path.sep) || (process.platform === 'win32' && cmd.includes('/'))) return cmd;
  const extensions = process.platform === 'win32'
    ? (env.PATHEXT || '.EXE;.CMD;.BAT').split(';')
    : [''];
  for (const dir of (env.PATH || env.Path || '').split(path.delimiter)) {
    if (!dir) continue;
    for (const extension of extensions) {
      const candidate = path.join(dir, cmd + extension);
      try {
        fs.accessSync(candidate, fs.constants.X_OK);
        return candidate;
      } catch {
        // Not here; keep searching the rest of PATH.
      }
    }
  }
  // Nothing found — hand back the bare command so spawn raises its own ENOENT.
  return cmd;
}

function processCommand(pid: number): string {
  if (!processAlive(pid)) return '';
  if (process.platform === 'win32') {
    const script = `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`;
    const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      encoding: 'utf8', windowsHide: true, timeout: 5_000,
    });
    return result.status === 0 ? String(result.stdout || '').trim() : '';
  }
  const result = spawnSync('ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8', timeout: 5_000 });
  return result.status === 0 ? String(result.stdout || '').trim() : '';
}

function processStartTime(pid: number): string {
  if (process.platform === 'win32' || !processAlive(pid)) return '';
  const result = spawnSync('ps', ['-p', String(pid), '-o', 'lstart='], { encoding: 'utf8', timeout: 5_000 });
  return result.status === 0 ? String(result.stdout || '').trim() : '';
}

/**
 * Stop a server of this app that holds its port without being the recorded
 * process, so the new one can bind. Only a process working inside the app's own
 * install directory is signalled; anything else on the port is left alone.
 */
function reapStrayService(appId: string, port: number): void {
  if (process.platform === 'win32') return;
  const lsof = (args: string[]) => String(spawnSync('lsof', args, { encoding: 'utf8', timeout: 5_000 }).stdout || '');
  let appDir: string;
  try { appDir = fs.realpathSync(path.dirname(appPaths(appId).current)); } catch { return; }
  for (const line of lsof(['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t']).split('\n')) {
    const pid = Number(line);
    if (!Number.isInteger(pid) || pid <= 1 || pid === process.pid) continue;
    const cwd = lsof(['-a', '-p', String(pid), '-d', 'cwd', '-Fn']).split('\n').find((entry) => entry.startsWith('n'))?.slice(1);
    if (!cwd?.startsWith(appDir + path.sep)) continue;
    try { process.kill(pid, 'SIGTERM'); } catch { continue; }
    const pause = new Int32Array(new SharedArrayBuffer(4));
    for (let waited = 0; waited < 3_000 && processAlive(pid); waited += 100) Atomics.wait(pause, 0, 0, 100);
  }
}

/** Processes whose command lines point inside an installed app belong to it. */
function windowsOwnedAppPids(appId: string): number[] {
  const script = 'Get-CimInstance Win32_Process | Select-Object ProcessId,CommandLine | ConvertTo-Json -Compress';
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8', windowsHide: true, timeout: 5_000,
  });
  if (result.status !== 0 || !String(result.stdout || '').trim()) return [];
  let parsed: Array<{ ProcessId?: unknown; CommandLine?: unknown }>;
  try {
    const value = JSON.parse(String(result.stdout));
    parsed = Array.isArray(value) ? value : [value];
  } catch {
    return [];
  }
  const current = path.resolve(appPaths(appId).current).toLowerCase();
  return parsed.flatMap((entry) => {
    const pid = Number(entry.ProcessId);
    const command = typeof entry.CommandLine === 'string' ? entry.CommandLine.toLowerCase() : '';
    return Number.isInteger(pid) && pid > 0 && pid !== process.pid && command.includes(current) ? [pid] : [];
  });
}

/** True only when the recorded pid is alive AND still the process we started. */
export function serviceRunning(appId: string, serviceId: string): boolean {
  const record = readJsonFile<ProcessRecord>(recordFile(appId, serviceId));
  if (!record || typeof record.pid !== 'number') return false;
  const command = processCommand(record.pid);
  if (!command) return false;
  // A server may rename itself (Next.js shows as "next-server"), which hides
  // the marker; the same pid with the same start time is still our process.
  return command.includes(record.marker)
    || Boolean(record.processStarted && processStartTime(record.pid) === record.processStarted);
}

export function servicePid(appId: string, serviceId: string): number | null {
  if (!serviceRunning(appId, serviceId)) return null;
  return readJsonFile<ProcessRecord>(recordFile(appId, serviceId))?.pid ?? null;
}

/** `${PORT}` becomes the port this service was given. */
export function resolveArgs(args: readonly string[], port: number): string[] {
  return args.map((arg) => arg.replace(/\$\{PORT\}/g, String(port)));
}

/**
 * Start one service, or do nothing if it is already running.
 *
 * Detached and unref'd: the server outlives the request that installed it, and
 * a Next route handler is not something to tie a long-lived process to. Output
 * is appended rather than truncated so a crash loop leaves a readable history,
 * and stdout and stderr share one descriptor so interleaved lines stay in order.
 */
export function startService(
  appId: string,
  service: ManagedService,
  port: number,
  env: Record<string, string>,
): number {
  if (!service.start) {
    throw new EngineError(`The service "${service.id}" declares no way to start it.`, 'service_not_startable');
  }
  if (serviceRunning(appId, service.id)) return servicePid(appId, service.id)!;

  const paths = appPaths(appId);
  fs.mkdirSync(paths.runtime, { recursive: true, mode: 0o700 });
  fs.mkdirSync(paths.logs, { recursive: true, mode: 0o700 });
  // A stale record from a process that died without cleaning up.
  fs.rmSync(recordFile(appId, service.id), { force: true });
  reapStrayService(appId, port);

  const args = resolveArgs(service.start.args, port);
  // The working directory is the install, so a relative path in `args` means
  // what it looks like it means. It is still resolved through `resolveInside`
  // when it looks like a path, because args come from a third-party manifest.
  const cwd = paths.current;
  for (const arg of args) {
    if (arg.startsWith('/') || arg.includes('..')) {
      resolveInside(cwd, arg.replace(/^\//, ''));
    }
  }

  const inherited = withoutTransientGitConfigEnvironment(
    withoutAppApprovalEnvironment({ ...process.env, ...env }),
  );
  const invocation = resolveAppStoreRuntimeInvocation(service.start.cmd, args, inherited);
  const log = fs.openSync(logFile(appId, service.id), 'a', 0o600);
  let child;
  try {
    child = spawn(resolveExecutable(invocation.command, invocation.env), invocation.args, {
      cwd,
      detached: true,
      stdio: ['ignore', log, log],
      windowsHide: true,
      env: invocation.env,
    });
  } finally {
    fs.closeSync(log);
  }
  observeServiceExit(appId, service.id, child);
  child.unref();

  if (!child.pid) {
    throw new EngineError(`The service "${service.id}" did not start.`, 'service_start_failed');
  }

  // The marker is the longest argument that is not a flag — for a node server
  // that is its entry script, which is what distinguishes this process from
  // every other `node` on the machine.
  const marker = args.filter((arg) => !arg.startsWith('-')).sort((a, b) => b.length - a.length)[0]
    ?? service.start.cmd;
  atomicWriteJson(recordFile(appId, service.id), {
    pid: child.pid,
    marker,
    startedAt: new Date().toISOString(),
    processStarted: processStartTime(child.pid) || undefined,
    ...(env.CORTEX_HOST_TOKEN ? { hostToken: hostTokenFingerprint(env.CORTEX_HOST_TOKEN) } : {}),
  } satisfies ProcessRecord);

  return child.pid;
}

/** SIGTERM, then wait. A process that is not ours is never signalled. */
export async function stopService(
  appId: string,
  serviceId: string,
  timeoutMs = 10_000,
  probe?: ServiceShutdownProbe,
): Promise<void> {
  if (process.platform === 'win32') return stopWindowsService(appId, serviceId, timeoutMs, probe);
  const file = recordFile(appId, serviceId);
  if (!serviceRunning(appId, serviceId)) {
    fs.rmSync(file, { force: true });
    return;
  }
  const pid = readJsonFile<ProcessRecord>(file)!.pid;

  if (probe) await assertServiceCanStop(serviceId, probe);

  expectStop(appId, serviceId, pid);
  try { process.kill(pid, 'SIGTERM'); } catch { /* already gone */ }
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline && serviceRunning(appId, serviceId)) {
    await new Promise((resolve) => { setTimeout(resolve, 200); });
  }
  if (serviceRunning(appId, serviceId)) {
    // Re-check after the graceful window. A service can become active while it
    // is shutting down; preserve it for retry instead of treating timeout as
    // permission to escalate termination.
    if (probe) await assertServiceCanStop(serviceId, probe);
    throw new EngineError(
      `"${serviceId}" did not stop within ${Math.round(timeoutMs / 1000)}s. Stop process ${pid} yourself, then try again.`,
      'service_stop_timeout',
    );
  }
  fs.rmSync(file, { force: true });
}

/** Windows identity failures must not be mistaken for an exited process. */
async function stopWindowsService(
  appId: string,
  serviceId: string,
  timeoutMs: number,
  probe?: ServiceShutdownProbe,
): Promise<void> {
  const file = recordFile(appId, serviceId);
  const record = readJsonFile<ProcessRecord>(file);
  const pid = record?.pid;
  if (!pid || !processAlive(pid)) {
    fs.rmSync(file, { force: true });
    return;
  }
  const command = processCommand(pid);
  if (!command) {
    throw new EngineError(`Cannot verify the running process for "${serviceId}". Retry after its process identity can be read.`, 'service_identity_unverified');
  }
  if (!record.marker || !command.includes(record.marker)) {
    // The PID belongs to somebody else. Never signal that process.
    fs.rmSync(file, { force: true });
    return;
  }

  if (probe) await assertServiceCanStop(serviceId, probe);

  expectStop(appId, serviceId, pid);
  try { process.kill(pid, 'SIGTERM'); } catch { /* already gone */ }
  const deadline = Date.now() + timeoutMs;
  // A failed command-line query is not exit evidence. Wait for the verified
  // PID to disappear before Windows can release its working directory.
  while (Date.now() < deadline && processAlive(pid)) {
    await new Promise((resolve) => { setTimeout(resolve, 200); });
  }
  if (processAlive(pid)) {
    // Re-check after the graceful window. A service can become active while it
    // is shutting down; preserve it for retry instead of treating timeout as
    // permission to escalate termination.
    if (probe) await assertServiceCanStop(serviceId, probe);
    throw new EngineError(
      `"${serviceId}" did not stop within ${Math.round(timeoutMs / 1000)}s. Stop process ${pid} yourself, then try again.`,
      'service_stop_timeout',
    );
  }
  // The PID can disappear before libuv processes the child's close callback.
  // Yield so retained Windows process/cwd handles close before synchronous
  // installer removal starts; synchronous rm retries cannot dispatch callbacks.
  await new Promise<void>((resolve) => { setTimeout(resolve, 200); });
  // A force-stopped Node parent cannot run cleanup hooks. Reap app-owned
  // helpers (for example Vite's esbuild service) by their installed-path
  // command line before package removal. The service root was identity-checked
  // above; no process outside this app directory is targeted.
  const taskkill = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe');
  for (const ownedPid of windowsOwnedAppPids(appId)) {
    if (!processAlive(ownedPid)) continue;
    spawnSync(taskkill, ['/PID', String(ownedPid), '/T', '/F'], {
      encoding: 'utf8', windowsHide: true, timeout: Math.max(timeoutMs, 1_000),
    });
  }
  await new Promise<void>((resolve) => { setTimeout(resolve, 200); });
  fs.rmSync(file, { force: true });
}

/**
 * Ask a live service whether it owns an active operation before terminating it.
 * Apps that return ordinary health text or JSON without the optional activity
 * fields retain the historical stop behavior. Once an app advertises either
 * field, an unhealthy/malformed response is a fail-closed shutdown error.
 */
async function assertServiceCanStop(serviceId: string, probe: ServiceShutdownProbe): Promise<void> {
  if (!Number.isInteger(probe.port) || probe.port < 1 || probe.port > 65535) {
    throw new EngineError(`Cannot verify whether "${serviceId}" is active.`, 'service_shutdown_probe_failed');
  }
  const endpoint = new URL(probe.healthPath, `http://127.0.0.1:${probe.port}`);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SHUTDOWN_PROBE_TIMEOUT_MS);
  let response: Response;
  try {
    response = await (probe.fetchImpl ?? fetch)(endpoint, {
      method: 'GET',
      redirect: 'error',
      headers: { accept: 'application/json' },
      signal: controller.signal,
    });
  } catch {
    throw new EngineError(`Cannot verify whether "${serviceId}" is active.`, 'service_shutdown_probe_failed');
  } finally {
    clearTimeout(timer);
  }
  const length = response.headers.get('content-length');
  if (length !== null && (!/^\d+$/u.test(length) || Number(length) > SHUTDOWN_PROBE_MAX_BYTES)) {
    throw new EngineError(`Cannot verify whether "${serviceId}" is active.`, 'service_shutdown_probe_failed');
  }
  const body = await response.text().catch(() => '');
  if (Buffer.byteLength(body, 'utf8') > SHUTDOWN_PROBE_MAX_BYTES) {
    throw new EngineError(`Cannot verify whether "${serviceId}" is active.`, 'service_shutdown_probe_failed');
  }
  let parsed: unknown;
  try { parsed = JSON.parse(body); } catch { parsed = null; }
  const object = parsed && typeof parsed === 'object' && !Array.isArray(parsed)
    ? parsed as Record<string, unknown> : null;
  const nested = object?.shutdown;
  const nestedObject = nested && typeof nested === 'object' && !Array.isArray(nested)
    ? nested as Record<string, unknown> : null;
  const nestedCount = nestedObject?.recordingCount;
  const hasNestedActivity = object !== null && Object.hasOwn(object, 'shutdown');
  const advertisesActivity = hasNestedActivity || (object !== null
    && (Object.hasOwn(object, 'blocking') || Object.hasOwn(object, 'recordingCount')));
  if (!response.ok) {
    throw new EngineError(`Cannot verify whether "${serviceId}" is active.`, 'service_shutdown_probe_failed');
  }
  if (!advertisesActivity) return;
  if (hasNestedActivity && (!nestedObject
    || nestedObject.schemaVersion !== 1
    || typeof nestedObject.state !== 'string'
    || typeof nestedObject.blocking !== 'boolean'
    || typeof nestedCount !== 'number'
    || !Number.isSafeInteger(nestedCount)
    || nestedCount < 0
    || Object.keys(nestedObject).some((key) => !['schemaVersion', 'state', 'blocking', 'recordingCount'].includes(key)))) {
    throw new EngineError(`Cannot verify whether "${serviceId}" is active.`, 'service_shutdown_probe_failed');
  }
  const activity = nestedObject ?? object!;
  const blocking = activity.blocking === true;
  const count = typeof activity.recordingCount === 'number' && Number.isSafeInteger(activity.recordingCount)
    ? activity.recordingCount : null;
  if ((Object.hasOwn(activity, 'blocking') && typeof activity.blocking !== 'boolean')
    || (Object.hasOwn(activity, 'recordingCount') && (count === null || count < 0))) {
    throw new EngineError(`Cannot verify whether "${serviceId}" is active.`, 'service_shutdown_probe_failed');
  }
  if (blocking || (count !== null && count > 0)) {
    throw new EngineError(`"${serviceId}" has an active recording and cannot be stopped safely.`, 'service_busy');
  }
}
