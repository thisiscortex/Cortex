import fs from 'fs';
import path from 'path';
import { execFileSync, spawn, type ChildProcess } from 'child_process';
import { CHROME_DEVTOOLS_MCP_PRODUCT_ID } from './appstore';
import {
  CHROME_DEVTOOLS_MCP_UPSTREAM_VERSION,
  chromeDevToolsMcpLockDigest,
  chromeDevToolsMcpRuntimeId,
  chromeDevToolsMcpRuntimeStatus,
  cleanupRetiredChromeDevToolsMcpRuntimes,
} from './chrome-devtools-mcp';
import { appendInstallLog, appendInstallLogOutput } from './install-log';
import {
  CHROME_DEVTOOLS_MCP_ACTIVE_FILE,
  CHROME_DEVTOOLS_MCP_BUNDLED_SOURCE_DIR,
  CHROME_DEVTOOLS_MCP_ROOT,
  CHROME_DEVTOOLS_MCP_STAGING_DIR,
  CHROME_DEVTOOLS_MCP_VERSIONS_DIR,
  findNodeBin,
} from './paths';
import { loadSettings, saveSettings } from './settings';
import { nativeCommand, type NativeCommand } from './native-command';

const MAX_LOG_LINES = 200;
const MAX_LEASE_AGE_MS = 24 * 60 * 60 * 1000;
const INSTALL_TIMEOUT_MS = 45_000;
const REQUIRED_SOURCE_FILES = ['package.json', 'package-lock.json', 'server.mjs', 'README.cortex.md'] as const;

export type ChromeDevToolsMcpOp = 'install' | 'uninstall';
export type ChromeDevToolsMcpOpState = 'idle' | 'running' | 'success' | 'error';

interface ChromeDevToolsMcpOpStore {
  op: ChromeDevToolsMcpOp | null;
  state: ChromeDevToolsMcpOpState;
  startedAt: number | null;
  finishedAt: number | null;
  error: string | null;
  log: string[];
  cleanupPending: boolean;
  proc?: ChildProcess;
  mutationLock?: number;
}

interface ChromePrerequisites {
  nodeBin: string;
  npm: NativeCommand;
}

declare global {
  // eslint-disable-next-line no-var
  var __chromeDevToolsMcpOp: ChromeDevToolsMcpOpStore | undefined;
}

function store(): ChromeDevToolsMcpOpStore {
  if (!globalThis.__chromeDevToolsMcpOp) {
    globalThis.__chromeDevToolsMcpOp = {
      op: null,
      state: 'idle',
      startedAt: null,
      finishedAt: null,
      error: null,
      log: [],
      cleanupPending: false,
    };
  }
  return globalThis.__chromeDevToolsMcpOp;
}

function pushLog(state: ChromeDevToolsMcpOpStore, chunk: string): void {
  for (const line of chunk.split(/\r?\n/)) {
    const trimmed = line.trimEnd();
    if (trimmed) state.log.push(trimmed);
  }
  if (state.log.length > MAX_LOG_LINES) state.log.splice(0, state.log.length - MAX_LOG_LINES);
}

function setInstalledFlag(installed: boolean): void {
  const current = loadSettings();
  const next = { ...current.installedProducts };
  if (installed) next[CHROME_DEVTOOLS_MCP_PRODUCT_ID] = true;
  else delete next[CHROME_DEVTOOLS_MCP_PRODUCT_ID];
  saveSettings({ ...current, installedProducts: next });
}

function phase(state: ChromeDevToolsMcpOpStore): { progress: number; phase: string } {
  if (state.state === 'idle') return { progress: 0, phase: 'Idle' };
  if (state.state === 'success') return { progress: 100, phase: state.op === 'uninstall' ? 'Removed' : 'Installed' };
  if (state.state === 'error') return { progress: 70, phase: 'Failed' };
  const output = state.log.join('\n');
  if (output.includes('[Cortex] Smoke-testing Chrome DevTools MCP.')) return { progress: 88, phase: 'Launching isolated Chrome' };
  if (output.includes('[Cortex] Promoting verified runtime.')) return { progress: 94, phase: 'Activating runtime' };
  if (output.includes('[Cortex] Installing Chrome DevTools MCP.')) return { progress: 35, phase: 'Installing locked package' };
  if (state.op === 'uninstall') return { progress: 45, phase: 'Deactivating add-on' };
  return { progress: 8, phase: 'Checking prerequisites' };
}

export interface ChromeDevToolsMcpOpStatus {
  op: ChromeDevToolsMcpOp | null;
  state: ChromeDevToolsMcpOpState;
  progress: number;
  phase: string;
  startedAt: number | null;
  finishedAt: number | null;
  error: string | null;
  log: string[];
  installed: boolean;
  runtimeVersion: string | null;
  leaseCount: number;
  cleanupPending: boolean;
}

export function getChromeDevToolsMcpOpStatus(): ChromeDevToolsMcpOpStatus {
  const state = store();
  const currentPhase = phase(state);
  const runtime = chromeDevToolsMcpRuntimeStatus();
  return {
    op: state.op,
    state: state.state,
    progress: currentPhase.progress,
    phase: currentPhase.phase,
    startedAt: state.startedAt,
    finishedAt: state.finishedAt,
    error: state.error || runtime.error || null,
    log: state.log.slice(-40),
    installed: runtime.installed,
    runtimeVersion: runtime.upstreamVersion,
    leaseCount: runtime.leaseCount,
    cleanupPending: state.cleanupPending,
  };
}

function acquireMutationLock(state: ChromeDevToolsMcpOpStore): void {
  fs.mkdirSync(CHROME_DEVTOOLS_MCP_ROOT, { recursive: true, mode: 0o700 });
  const lockPath = path.join(CHROME_DEVTOOLS_MCP_ROOT, 'mutation.lock');
  try {
    state.mutationLock = fs.openSync(lockPath, 'wx', 0o600);
  } catch (error: any) {
    if (error?.code === 'EEXIST') throw new Error('Chrome DevTools MCP is already being installed or removed.');
    throw error;
  }
}

function releaseMutationLock(state: ChromeDevToolsMcpOpStore): void {
  if (state.mutationLock === undefined) return;
  const lockPath = path.join(CHROME_DEVTOOLS_MCP_ROOT, 'mutation.lock');
  try { fs.closeSync(state.mutationLock); } catch { /* cleanup is best effort */ }
  try { fs.rmSync(lockPath, { force: true }); } catch { /* cleanup is best effort */ }
  state.mutationLock = undefined;
}

function begin(op: ChromeDevToolsMcpOp): ChromeDevToolsMcpOpStore | null {
  const state = store();
  if (state.state === 'running') return null;
  state.op = op;
  state.state = 'running';
  state.startedAt = Date.now();
  state.finishedAt = null;
  state.error = null;
  state.log = [];
  state.cleanupPending = false;
  try {
    acquireMutationLock(state);
  } catch (error) {
    state.state = 'error';
    state.finishedAt = Date.now();
    state.error = error instanceof Error ? error.message : 'Chrome DevTools MCP operation failed';
    return null;
  }
  appendInstallLog(CHROME_DEVTOOLS_MCP_PRODUCT_ID, op, 'started');
  return state;
}

function fail(state: ChromeDevToolsMcpOpStore, error: unknown): void {
  state.proc = undefined;
  state.state = 'error';
  state.finishedAt = Date.now();
  state.error = error instanceof Error ? error.message : 'Chrome DevTools MCP operation failed';
  appendInstallLog(CHROME_DEVTOOLS_MCP_PRODUCT_ID, state.op || 'install', `failed: ${state.error}`);
  releaseMutationLock(state);
}

function succeed(state: ChromeDevToolsMcpOpStore): void {
  state.proc = undefined;
  state.state = 'success';
  state.finishedAt = Date.now();
  appendInstallLog(CHROME_DEVTOOLS_MCP_PRODUCT_ID, state.op || 'install', 'succeeded');
  releaseMutationLock(state);
}

function findExecutableOnPath(names: string[]): string | null {
  const pathValue = process.env.PATH || process.env.Path || '';
  for (const directory of pathValue.split(path.delimiter).filter(Boolean)) {
    for (const name of names) {
      const candidate = path.join(directory, name);
      try {
        fs.accessSync(candidate, fs.constants.X_OK);
        return candidate;
      } catch { /* try next fixed candidate */ }
    }
  }
  return null;
}

function safeChildEnvironment(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const allowed = [
    'PATH', 'Path', 'HOME', 'USERPROFILE', 'TMPDIR', 'TMP', 'TEMP', 'LANG', 'LC_ALL', 'LC_CTYPE',
    'SSL_CERT_FILE', 'NODE_EXTRA_CA_CERTS', 'SystemRoot', 'WINDIR', 'COMSPEC', 'PATHEXT',
    'PROGRAMFILES', 'PROGRAMFILES(X86)', 'LOCALAPPDATA', 'APPDATA', 'XDG_RUNTIME_DIR', 'DISPLAY',
    'WAYLAND_DISPLAY', 'XAUTHORITY', 'DBUS_SESSION_BUS_ADDRESS',
  ];
  const result: Record<string, string> = {};
  for (const key of allowed) if (typeof process.env[key] === 'string') result[key] = process.env[key];
  for (const key of ['HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'https_proxy', 'http_proxy', 'no_proxy']) {
    const value = process.env[key];
    if (typeof value === 'string' && !/^[a-z]+:\/\/[^/]*@/i.test(value)) result[key] = value;
  }
  return {
    ...result,
    ELECTRON_RUN_AS_NODE: '1',
    PUPPETEER_SKIP_DOWNLOAD: 'true',
    CHROME_DEVTOOLS_MCP_NO_USAGE_STATISTICS: '1',
    CHROME_DEVTOOLS_MCP_NO_UPDATE_CHECKS: '1',
    ...extra,
  } as unknown as NodeJS.ProcessEnv;
}

function chromePrerequisites(): ChromePrerequisites {
  const nodeBin = findNodeBin();
  let nodeVersion = '';
  try {
    nodeVersion = execFileSync(nodeBin, ['--version'], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5_000, windowsHide: true,
      env: safeChildEnvironment(),
    }).trim().replace(/^v/, '');
  } catch {
    throw new Error('Chrome DevTools MCP requires an available supported Node runtime.');
  }
  const [majorText, minorText] = nodeVersion.split('.');
  const major = Number(majorText);
  const minor = Number(minorText);
  if (!((major === 20 && minor >= 19) || (major === 22 && minor >= 12) || major >= 23)) {
    throw new Error('Chrome DevTools MCP requires Node 20.19+, Node 22.12+, or Node 23+.');
  }

  const npm = nativeCommand('npm', [], safeChildEnvironment());
  try {
    execFileSync(npm.command, [...npm.args, '--version'], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5_000, windowsHide: true,
      env: safeChildEnvironment(),
    });
  } catch {
    throw new Error('Chrome DevTools MCP requires npm on PATH.');
  }

  const chromeBin = process.platform === 'darwin'
    ? [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      path.join(process.env.HOME || '', 'Applications', 'Google Chrome.app', 'Contents', 'MacOS', 'Google Chrome'),
    ].find((candidate) => candidate && fs.existsSync(candidate)) || ''
    : process.platform === 'win32'
      ? [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA]
        .filter((root): root is string => typeof root === 'string' && root.length > 0)
        .map((root) => path.join(root, 'Google', 'Chrome', 'Application', 'chrome.exe'))
        .find((candidate) => fs.existsSync(candidate)) || ''
      : findExecutableOnPath(['google-chrome', 'google-chrome-stable']) || '';
  if (!chromeBin) throw new Error('Install Google Chrome Stable before installing Chrome DevTools MCP.');
  try {
    execFileSync(chromeBin, ['--version'], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5_000, windowsHide: true,
      env: safeChildEnvironment(),
    });
  } catch {
    throw new Error('Google Chrome could not be started for Chrome DevTools MCP.');
  }
  return { nodeBin, npm };
}

function writeJsonAtomic(filePath: string, value: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const tempPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tempPath, JSON.stringify(value, null, 2), { mode: 0o600 });
  fs.renameSync(tempPath, filePath);
}

function copyBundledSource(stageDir: string): void {
  fs.mkdirSync(stageDir, { recursive: true, mode: 0o700 });
  for (const file of REQUIRED_SOURCE_FILES) {
    const source = path.join(CHROME_DEVTOOLS_MCP_BUNDLED_SOURCE_DIR, file);
    if (!fs.existsSync(source)) throw new Error(`Bundled Chrome DevTools MCP source is missing ${file}.`);
    fs.copyFileSync(source, path.join(stageDir, file));
  }
  fs.writeFileSync(path.join(stageDir, '.npmrc'), '', { mode: 0o600 });
}

function verifyStage(stageDir: string, expectedLockDigest: string): void {
  const lockDigest = chromeDevToolsMcpLockDigest(stageDir);
  if (lockDigest !== expectedLockDigest) throw new Error('Chrome DevTools MCP lockfile changed during installation.');
  const packagePath = path.join(stageDir, 'node_modules', 'chrome-devtools-mcp', 'package.json');
  const serverPath = path.join(stageDir, 'node_modules', 'chrome-devtools-mcp', 'build', 'src', 'bin', 'chrome-devtools-mcp.js');
  const installed = JSON.parse(fs.readFileSync(packagePath, 'utf8')) as { version?: unknown };
  if (installed.version !== CHROME_DEVTOOLS_MCP_UPSTREAM_VERSION || !fs.existsSync(serverPath)) {
    throw new Error(`Expected complete Chrome DevTools MCP ${CHROME_DEVTOOLS_MCP_UPSTREAM_VERSION} runtime.`);
  }
}

function attachChildLogs(state: ChromeDevToolsMcpOpStore, child: ChildProcess, action: ChromeDevToolsMcpOp): void {
  child.stdout?.on('data', (data) => {
    const text = data.toString();
    pushLog(state, text);
    appendInstallLogOutput(CHROME_DEVTOOLS_MCP_PRODUCT_ID, action, 'stdout', text);
  });
  child.stderr?.on('data', (data) => {
    const text = data.toString();
    pushLog(state, text);
    appendInstallLogOutput(CHROME_DEVTOOLS_MCP_PRODUCT_ID, action, 'stderr', text);
  });
}

async function smokeStage(state: ChromeDevToolsMcpOpStore, stageDir: string, nodeBin: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(nodeBin, [path.join(stageDir, 'server.mjs')], {
      cwd: stageDir,
      env: safeChildEnvironment(),
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    state.proc = child;
    attachChildLogs(state, child, 'install');
    let buffer = '';
    let initialized = false;
    let complete = false;
    let closed = false;
    const finish = (error?: Error) => {
      if (complete) return;
      complete = true;
      clearTimeout(timer);
      try { child.stdin?.end(); } catch { /* child close is best effort */ }
      if (process.platform !== 'win32') {
        if (error) { child.kill('SIGTERM'); reject(error); }
        else resolve();
        return;
      }
      if (closed || !child.pid) { if (error) reject(error); else resolve(); return; }
      const exit = new Promise<void>((done) => child.once('close', () => done()));
      // Windows retains a process's cwd until it exits. Reap this isolated
      // probe's whole tree before promoting/removing its staging directory.
      const stop = new Promise<void>((done, failed) => {
        let forcing = false;
        const force = setTimeout(() => {
          if (closed) { done(); return; }
          forcing = true;
          const killer = spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
          killer.once('error', (failure) => { child.kill(); failed(failure); });
          killer.once('close', (code) => code === 0 || closed ? done() : failed(new Error('Chrome DevTools MCP probe cleanup failed.')));
        }, 1_000);
        child.once('close', () => { clearTimeout(force); if (!forcing) done(); });
      });
      const cleanupTimer = setTimeout(() => reject(new Error('Chrome DevTools MCP probe did not exit after cleanup.')), 5_000);
      void Promise.all([exit, stop]).then(() => {
        clearTimeout(cleanupTimer);
        state.proc = undefined;
        if (error) reject(error); else resolve();
      }, (failure) => { clearTimeout(cleanupTimer); reject(failure); });
    };
    const timer = setTimeout(() => finish(new Error('Chrome DevTools MCP smoke test timed out.')), INSTALL_TIMEOUT_MS);
    child.on('error', (error) => finish(error));
    child.on('close', (code) => {
      closed = true;
      if (process.platform === 'win32') {
        if (!complete) finish(new Error(`Chrome DevTools MCP smoke test exited before completing (${code}).`));
      } else if (!complete && code !== 0) finish(new Error(`Chrome DevTools MCP smoke test exited with code ${code}.`));
    });
    child.stdout?.on('data', (chunk) => {
      buffer += chunk.toString();
      for (;;) {
        const newline = buffer.indexOf('\n');
        if (newline < 0) break;
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (!line) continue;
        try {
          const message = JSON.parse(line) as { id?: number; error?: { message?: string } };
          if (message.id === 1 && !initialized) {
            initialized = true;
            child.stdin?.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
            child.stdin?.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'list_pages', arguments: {} } })}\n`);
          } else if (message.id === 2) {
            finish(message.error ? new Error(message.error.message || 'Chrome DevTools MCP list_pages failed.') : undefined);
          }
        } catch {
          // Stdout belongs to the MCP protocol. Ignore a malformed line and
          // let the bounded timeout produce the actionable failure.
        }
      }
    });
    child.stdin?.write(`${JSON.stringify({
      jsonrpc: '2.0', id: 1, method: 'initialize', params: {
        protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'cortex-installer', version: '1.0.0' },
      },
    })}\n`);
  });
}

async function finishInstall(state: ChromeDevToolsMcpOpStore, stageDir: string, expectedLockDigest: string, nodeBin: string): Promise<void> {
  try {
    verifyStage(stageDir, expectedLockDigest);
    pushLog(state, '[Cortex] Smoke-testing Chrome DevTools MCP.');
    await smokeStage(state, stageDir, nodeBin);
    verifyStage(stageDir, expectedLockDigest);
    pushLog(state, '[Cortex] Promoting verified runtime.');
    const runtimeDir = path.join(CHROME_DEVTOOLS_MCP_VERSIONS_DIR, chromeDevToolsMcpRuntimeId(expectedLockDigest));
    fs.mkdirSync(CHROME_DEVTOOLS_MCP_VERSIONS_DIR, { recursive: true, mode: 0o700 });
    if (fs.existsSync(runtimeDir)) fs.rmSync(stageDir, { recursive: true, force: true });
    else fs.renameSync(stageDir, runtimeDir);
    writeJsonAtomic(CHROME_DEVTOOLS_MCP_ACTIVE_FILE, {
      version: 1,
      upstreamVersion: CHROME_DEVTOOLS_MCP_UPSTREAM_VERSION,
      lockDigest: expectedLockDigest,
      runtimeDir,
      activatedAt: new Date().toISOString(),
    });
    setInstalledFlag(true);
    state.cleanupPending = cleanupRetiredChromeDevToolsMcpRuntimes(runtimeDir);
    succeed(state);
  } catch (error) {
    try { fs.rmSync(stageDir, { recursive: true, force: true }); } catch { /* staging cleanup is best effort */ }
    fail(state, error);
  }
}

export function startChromeDevToolsMcpInstall(): { ok: boolean; state: ChromeDevToolsMcpOpState; error?: string } {
  const state = begin('install');
  if (!state) return { ok: false, state: store().state, error: store().error || 'Chrome DevTools MCP operation is already running.' };
  try {
    pushLog(state, '[Cortex] Checking Node, npm, and Chrome prerequisites.');
    const prerequisites = chromePrerequisites();
    const lockDigest = chromeDevToolsMcpLockDigest();
    fs.mkdirSync(CHROME_DEVTOOLS_MCP_STAGING_DIR, { recursive: true, mode: 0o700 });
    const stageDir = path.join(CHROME_DEVTOOLS_MCP_STAGING_DIR, `${Date.now()}-${process.pid}`);
    copyBundledSource(stageDir);
    const child = spawn(prerequisites.npm.command, [...prerequisites.npm.args, 'ci', '--omit=dev', '--omit=optional', '--ignore-scripts', '--no-audit', '--no-fund'], {
      cwd: stageDir,
      env: safeChildEnvironment({ npm_config_userconfig: path.join(stageDir, '.npmrc') }),
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    state.proc = child;
    attachChildLogs(state, child, 'install');
    child.on('error', (error) => fail(state, error));
    child.on('close', (code) => {
      if (state.state !== 'running') return;
      if (code !== 0) {
        try { fs.rmSync(stageDir, { recursive: true, force: true }); } catch { /* staging cleanup is best effort */ }
        fail(state, new Error(`Chrome DevTools MCP installer exited with code ${code}.`));
        return;
      }
      void finishInstall(state, stageDir, lockDigest, prerequisites.nodeBin);
    });
    return { ok: true, state: 'running' };
  } catch (error) {
    fail(state, error);
    return { ok: false, state: 'error', error: state.error || undefined };
  }
}

export function startChromeDevToolsMcpUninstall(): { ok: boolean; state: ChromeDevToolsMcpOpState; error?: string } {
  const state = begin('uninstall');
  if (!state) return { ok: false, state: store().state, error: store().error || 'Chrome DevTools MCP operation is already running.' };
  try {
    pushLog(state, '[Cortex] Deactivating Chrome DevTools MCP runtime.');
    fs.rmSync(CHROME_DEVTOOLS_MCP_ACTIVE_FILE, { force: true });
    setInstalledFlag(false);
    state.cleanupPending = cleanupRetiredChromeDevToolsMcpRuntimes(null);
    succeed(state);
    return { ok: true, state: 'running' };
  } catch (error) {
    fail(state, error);
    return { ok: false, state: 'error', error: state.error || undefined };
  }
}
