import { spawn, spawnSync, type ChildProcess } from 'child_process';
import fs from 'fs';
import net from 'net';
import path from 'path';
import { appendInstallLog } from '@/lib/install-log';
import { appStoreNodeEnvironment } from '@/lib/appstore/node-runtime';
import { COMP_CRM_PRODUCT_ID } from '@/lib/appstore';
import {
  COMP_CRM_LOG_FILE,
  COMP_CRM_PID_FILE,
  COMP_CRM_POSTGRES_DATA_DIR,
  COMP_CRM_POSTGRES_RUNTIME_DIR,
  COMP_CRM_POSTGRES_SERVER,
  COMP_CRM_RUNTIME_DIR,
  COMP_CRM_SOURCE_DIR,
} from '@/lib/paths';
import { writeCompCrmManagedFiles } from './environment';
import {
  compCrmAgentUrl,
  compCrmApiUrl,
  getCompCrmConfigView,
  compCrmInstalled,
  compCrmOpenUrl,
  loadCompCrmConfig,
} from './config';
import { verifyCompCrmInstallation } from './install-receipt';

const START_TIMEOUT_MS = 120_000;
const POLL_MS = 750;

export interface CompCrmRuntimeStatus {
  state: 'stopped' | 'starting' | 'running' | 'error';
  appReady: boolean;
  apiReady: boolean;
  agentReady: boolean;
  postgresReady: boolean;
  openUrl: string;
  error: string | null;
}

export type CrmRuntimeStatus = CompCrmRuntimeStatus;

interface RuntimeStore {
  state: CompCrmRuntimeStatus['state'];
  processes: Map<string, ChildProcess>;
  ensurePromise?: Promise<CompCrmRuntimeStatus>;
  error: string | null;
  hooksInstalled: boolean;
}

interface ManagedPid {
  name: string;
  pid: number;
  cwd: string;
  startedAt: string;
}

declare global {
  // eslint-disable-next-line no-var
  var __compCrmRuntime: RuntimeStore | undefined;
}

function store(): RuntimeStore {
  if (!global.__compCrmRuntime) {
    global.__compCrmRuntime = {
      state: 'stopped',
      processes: new Map(),
      error: null,
      hooksInstalled: false,
    };
  }
  return global.__compCrmRuntime;
}

function appendRuntimeLog(service: string, chunk: Buffer | string): void {
  fs.mkdirSync(COMP_CRM_RUNTIME_DIR, { recursive: true, mode: 0o700 });
  const text = String(chunk).split(/\r?\n/).filter(Boolean)
    .map((line) => `${new Date().toISOString()} [${service}] ${line}\n`).join('');
  if (!text) return;
  fs.appendFileSync(COMP_CRM_LOG_FILE, text, { mode: 0o600 });
  try {
    const stat = fs.statSync(COMP_CRM_LOG_FILE);
    if (stat.size > 4 * 1024 * 1024) {
      const tail = fs.readFileSync(COMP_CRM_LOG_FILE).subarray(-2 * 1024 * 1024);
      fs.writeFileSync(COMP_CRM_LOG_FILE, tail, { mode: 0o600 });
    }
  } catch {}
}

function readManagedPids(): ManagedPid[] {
  try {
    const value = JSON.parse(fs.readFileSync(COMP_CRM_PID_FILE, 'utf8')) as unknown;
    if (!Array.isArray(value)) return [];
    return value.filter((item): item is ManagedPid => {
      if (!item || typeof item !== 'object') return false;
      const entry = item as Partial<ManagedPid>;
      return typeof entry.name === 'string' && Number.isSafeInteger(entry.pid) && Number(entry.pid) > 1
        && typeof entry.cwd === 'string' && typeof entry.startedAt === 'string';
    });
  } catch {
    return [];
  }
}

function writeManagedPids(entries: ManagedPid[]): void {
  if (entries.length === 0) {
    try { fs.unlinkSync(COMP_CRM_PID_FILE); } catch {}
    return;
  }
  // Do not recreate the managed root from a late child-exit callback after a
  // confirmed purge. A non-empty process set is the only reason this runtime
  // directory needs to exist.
  fs.mkdirSync(COMP_CRM_RUNTIME_DIR, { recursive: true, mode: 0o700 });
  fs.writeFileSync(COMP_CRM_PID_FILE, `${JSON.stringify(entries, null, 2)}\n`, { mode: 0o600 });
  fs.chmodSync(COMP_CRM_PID_FILE, 0o600);
}

function processCwd(pid: number): string | null {
  const result = spawnSync('lsof', ['-a', '-p', String(pid), '-d', 'cwd', '-Fn'], { encoding: 'utf8', timeout: 3_000 });
  const cwd = result.stdout.split(/\r?\n/).find((line) => line.startsWith('n'))?.slice(1);
  return cwd ? path.resolve(cwd) : null;
}

function isManagedProcess(pid: number): boolean {
  const cwd = processCwd(pid);
  if (!cwd) return false;
  // embedded-postgres changes the native server's cwd to its cluster data
  // directory. The Bun supervisor stays under postgres-runtime, but lsof sees
  // the descendant postgres listener under postgres-data. Both exact managed
  // roots are required for idempotent ensure/cleanup without trusting an
  // arbitrary listener on the configured port.
  return [COMP_CRM_SOURCE_DIR, COMP_CRM_POSTGRES_RUNTIME_DIR, COMP_CRM_POSTGRES_DATA_DIR].some((root) => {
    const managedRoot = path.resolve(root);
    return cwd === managedRoot || cwd.startsWith(`${managedRoot}${path.sep}`);
  });
}

function processGroup(pid: number): number | null {
  const result = spawnSync('ps', ['-o', 'pgid=', '-p', String(pid)], { encoding: 'utf8', timeout: 3_000 });
  const pgid = Number.parseInt(result.stdout.trim(), 10);
  return Number.isSafeInteger(pgid) && pgid > 1 ? pgid : null;
}

function signalManagedProcess(pid: number, signal: NodeJS.Signals): void {
  if (!isManagedProcess(pid)) return;
  const pgid = processGroup(pid);
  try { process.kill(-(pgid || pid), signal); } catch {}
}

function listenerPids(port: number): number[] {
  const result = spawnSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'], { encoding: 'utf8', timeout: 3_000 });
  return result.stdout.split(/\s+/).map((value) => Number.parseInt(value, 10))
    .filter((pid) => Number.isSafeInteger(pid) && pid > 1);
}

async function waitForManagedPortsToClose(ports: number[], candidates: Set<number>, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const listeners = ports.flatMap((port) => listenerPids(port));
    for (const pid of listeners) {
      if (candidates.has(pid) || isManagedProcess(pid)) {
        candidates.add(pid);
        signalManagedProcess(pid, 'SIGTERM');
      }
    }
    const sockets = await Promise.all(ports.map((port) => tcpReady(port)));
    if (listeners.length === 0 && sockets.every((ready) => !ready)) return true;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return false;
}

async function cleanupManagedProcesses(): Promise<boolean> {
  const config = loadCompCrmConfig();
  const ports = [config.ports.app, config.ports.api, config.ports.agent, config.ports.postgres];
  const candidates = new Set(readManagedPids().map((entry) => entry.pid));
  for (const port of ports) {
    for (const pid of listenerPids(port)) candidates.add(pid);
  }
  for (const child of store().processes.values()) if (child.pid) candidates.add(child.pid);
  for (const pid of candidates) signalManagedProcess(pid, 'SIGTERM');
  store().processes.clear();
  if (await waitForManagedPortsToClose(ports, candidates, 5_000)) {
    writeManagedPids([]);
    return true;
  }
  for (const pid of candidates) signalManagedProcess(pid, 'SIGKILL');
  const released = await waitForManagedPortsToClose(ports, candidates, 2_000);
  if (released) writeManagedPids([]);
  return released;
}

function tcpReady(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: '127.0.0.1', port });
    const finish = (ready: boolean) => { socket.destroy(); resolve(ready); };
    socket.setTimeout(1_000);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });
}

async function httpReady(url: string, headers?: Record<string, string>): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1_500);
  try {
    const response = await fetch(url, { cache: 'no-store', redirect: 'manual', headers, signal: controller.signal });
    return response.status >= 200 && response.status < 500;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function readiness(): Promise<Omit<CompCrmRuntimeStatus, 'state' | 'openUrl' | 'error'>> {
  const config = loadCompCrmConfig();
  const [appReady, apiReady, agentReady, postgresReady] = await Promise.all([
    httpReady(compCrmOpenUrl(config)),
    httpReady(`${compCrmApiUrl(config)}/internal/cortex/health`, { authorization: `Bearer ${config.cortexBridgeSecret}` }),
    tcpReady(config.ports.agent),
    tcpReady(config.ports.postgres),
  ]);
  return { appReady, apiReady, agentReady, postgresReady };
}

export async function getCompCrmRuntimeStatus(): Promise<CompCrmRuntimeStatus> {
  const current = store();
  if (!compCrmInstalled()) {
    current.state = 'stopped';
    current.error = null;
    return {
      state: 'stopped', appReady: false, apiReady: false, agentReady: false, postgresReady: false,
      openUrl: compCrmOpenUrl(), error: null,
    };
  }
  const ready = await readiness();
  const allReady = ready.appReady && ready.apiReady && ready.agentReady && ready.postgresReady;
  if (allReady && current.state !== 'starting') {
    current.state = 'running';
    current.error = null;
  }
  if (!allReady && current.state === 'running') current.state = 'error';
  return {
    state: current.state,
    ...ready,
    openUrl: compCrmOpenUrl(),
    error: current.error,
  };
}

function stopChild(child: ChildProcess): void {
  if (!child.pid || child.exitCode !== null) return;
  try {
    if (process.platform !== 'win32') process.kill(-child.pid, 'SIGTERM');
    else child.kill('SIGTERM');
  } catch {}
  const pid = child.pid;
  const timer = setTimeout(() => {
    try {
      if (process.platform !== 'win32') process.kill(-pid, 'SIGKILL');
      else child.kill('SIGKILL');
    } catch {}
  }, 5_000);
  timer.unref();
}

function installExitHooks(): void {
  const current = store();
  if (current.hooksInstalled) return;
  current.hooksInstalled = true;
  const cleanup = () => {
    for (const child of current.processes.values()) stopChild(child);
    for (const entry of readManagedPids()) signalManagedProcess(entry.pid, 'SIGTERM');
    current.processes.clear();
  };
  process.once('exit', cleanup);
  process.once('SIGTERM', () => { cleanup(); process.exit(0); });
  process.once('SIGINT', () => { cleanup(); process.exit(130); });
}

async function syncManagedModel(): Promise<void> {
  const config = loadCompCrmConfig();
  const response = await fetch(`${compCrmInternalApiUrl()}/model-sync`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${config.cortexBridgeSecret}` },
    body: JSON.stringify({
      modelId: (await import('./config')).compCrmModelId(config),
      contextWindowTokens: config.contextWindowTokens,
    }),
  });
  if (!response.ok) throw new Error(`CRM model sync failed (${response.status}).`);
}

function spawnService(name: string, cwd: string, command: string, args: string[], env: NodeJS.ProcessEnv): void {
  const current = store();
  const existing = current.processes.get(name);
  if (existing && existing.exitCode === null) return;
  const child = spawn(command, args, {
    cwd,
    env: appStoreNodeEnvironment(env),
    detached: process.platform !== 'win32',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  current.processes.set(name, child);
  if (child.pid) {
    writeManagedPids([
      ...readManagedPids().filter((entry) => entry.name !== name),
      { name, pid: child.pid, cwd, startedAt: new Date().toISOString() },
    ]);
  }
  child.stdout?.on('data', (chunk) => appendRuntimeLog(name, chunk));
  child.stderr?.on('data', (chunk) => appendRuntimeLog(name, chunk));
  child.once('error', (error) => {
    current.error = `${name} failed to start: ${error.message}`;
    current.state = 'error';
  });
  child.once('exit', (code, signal) => {
    if (child.pid) writeManagedPids(readManagedPids().filter((entry) => entry.pid !== child.pid));
    const isCurrentGeneration = current.processes.get(name) === child;
    if (isCurrentGeneration) current.processes.delete(name);
    if (isCurrentGeneration && current.state !== 'stopped') {
      current.error = `${name} exited (${signal || code || 0}).`;
      current.state = 'error';
    }
  });
}

export async function ensureCompCrmPostgres(): Promise<void> {
  const config = loadCompCrmConfig();
  if (await tcpReady(config.ports.postgres)) {
    const owners = listenerPids(config.ports.postgres);
    if (owners.length > 0 && owners.every((pid) => isManagedProcess(pid))) return;
    throw new Error(`CRM Postgres port ${config.ports.postgres} is occupied by an unmanaged process.`);
  }
  const entry = path.join(COMP_CRM_POSTGRES_RUNTIME_DIR, 'node_modules', 'embedded-postgres', 'dist', 'index.js');
  if (!fs.existsSync(entry) || !fs.existsSync(COMP_CRM_POSTGRES_SERVER)) {
    throw new Error('Managed CRM Postgres runtime is missing. Reinstall Comp AI CRM.');
  }
  fs.mkdirSync(COMP_CRM_POSTGRES_DATA_DIR, { recursive: true, mode: 0o700 });
  spawnService('postgres', COMP_CRM_POSTGRES_RUNTIME_DIR, 'bun', [COMP_CRM_POSTGRES_SERVER], {
    ...process.env,
    COMP_CRM_POSTGRES_RUNTIME_DIR,
    COMP_CRM_POSTGRES_DATA_DIR,
    COMP_CRM_POSTGRES_PASSWORD: config.postgresPassword,
    COMP_CRM_POSTGRES_PORT: String(config.ports.postgres),
  });
  installExitHooks();
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (await tcpReady(config.ports.postgres)) return;
    const child = store().processes.get('postgres');
    if (!child || child.exitCode !== null) throw new Error(store().error || 'Managed CRM Postgres exited during startup.');
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error('Managed CRM Postgres did not become ready within one minute.');
}

async function startRuntime(cortexOrigin: string): Promise<CompCrmRuntimeStatus> {
  const current = store();
  if (current.state !== 'running' && current.state !== 'starting') {
    current.state = 'stopped';
    if (!await cleanupManagedProcesses()) {
      throw new Error('Comp AI CRM could not release its managed ports. Stop the remaining managed processes and try again.');
    }
  }
  current.state = 'starting';
  current.error = null;
  if (process.platform !== 'darwin') throw new Error('Comp AI CRM v1 is supported only on macOS.');
  if (!compCrmInstalled()) throw new Error('Comp AI CRM is not installed.');
  const installation = verifyCompCrmInstallation();
  if (!installation.ok) throw new Error(`Comp AI CRM installation needs repair: ${installation.reason}`);
  const configView = getCompCrmConfigView();
  if (!configView.oauthReady) throw new Error('Configure ALLOWED_SIGN_IN and either Google or Microsoft OAuth before starting Comp AI CRM.');
  if (!configView.modelReady) throw new Error('Choose, save, and successfully test a live Cortex model, then accept the CRM provider disclosure before starting Comp AI CRM.');
  const env = writeCompCrmManagedFiles(cortexOrigin);
  await ensureCompCrmPostgres();

  const config = loadCompCrmConfig();
  spawnService('api', path.join(COMP_CRM_SOURCE_DIR, 'apps', 'api'), 'bun', ['run', 'start:prod'], {
    ...env, PORT: String(config.ports.api),
  });
  spawnService('agent', path.join(COMP_CRM_SOURCE_DIR, 'apps', 'agent'), 'bun', ['run', 'start'], env);
  spawnService('app', path.join(COMP_CRM_SOURCE_DIR, 'apps', 'app'), 'bun', ['run', 'start', '--hostname', '127.0.0.1', '--port', String(config.ports.app)], {
    ...env, PORT: String(config.ports.app),
  });
  installExitHooks();

  const deadline = Date.now() + START_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const ready = await readiness();
    if (ready.appReady && ready.apiReady && ready.agentReady && ready.postgresReady) {
      current.state = 'running';
      await syncManagedModel();
      appendInstallLog(COMP_CRM_PRODUCT_ID, 'runtime', 'Comp AI CRM is ready');
      return { state: 'running', ...ready, openUrl: compCrmOpenUrl(), error: null };
    }
    if (store().state === 'error') throw new Error(store().error || 'A CRM service exited during startup.');
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
  throw new Error('Comp AI CRM did not become ready within two minutes. Check its runtime log.');
}

export function ensureCompCrmRunning(cortexOrigin: string): Promise<CompCrmRuntimeStatus> {
  const current = store();
  if (current.ensurePromise) return current.ensurePromise;
  const attempt = startRuntime(cortexOrigin).catch(async (cause) => {
    current.state = 'error';
    current.error = cause instanceof Error ? cause.message : String(cause);
    appendInstallLog(COMP_CRM_PRODUCT_ID, 'runtime', `failed: ${current.error}`);
    await cleanupManagedProcesses();
    const ready = await readiness();
    return { state: 'error' as const, ...ready, openUrl: compCrmOpenUrl(), error: current.error };
  });
  current.ensurePromise = attempt;
  void attempt.finally(() => {
    if (current.ensurePromise === attempt) current.ensurePromise = undefined;
  });
  return attempt;
}

export async function stopCompCrmRuntime(): Promise<void> {
  const current = store();
  current.state = 'stopped';
  current.error = null;
  await cleanupManagedProcesses();
  const config = loadCompCrmConfig();
  const ports = [config.ports.app, config.ports.api, config.ports.agent, config.ports.postgres];
  const deadline = Date.now() + 6_000;
  while (Date.now() < deadline) {
    const stillListening = await Promise.all(ports.map((port) => tcpReady(port)));
    if (stillListening.every((ready) => !ready)) break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

export function compCrmInternalApiUrl(): string {
  return `${compCrmApiUrl()}/internal/cortex`;
}

export function compCrmInternalAgentUrl(): string {
  return compCrmAgentUrl();
}
