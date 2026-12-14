import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync, spawn, spawnSync } from 'child_process';
import { scrubLocalConciergeProviderEnvironment } from './local-concierge/mcp';
import {
  DOPAMINE_CONFIG_FILE,
  DOPAMINE_CURRENT_DIR,
  DOPAMINE_DATA_DIR,
  DOPAMINE_EXECUTION_ENV_FILE,
  DOPAMINE_RULES_FILE,
  DOPAMINE_SERVICE_CONFIG_FILE,
} from './paths';
import { findClaudeBin, findCodexBin, findNodeBin } from './paths';
import { getDopamineInstallRecord } from './dopamine-installer';
import { appendInstallLog } from './install-log';
import { DOPAMINE_HYPERLIQUID_PRODUCT_ID } from './appstore';
import { managedAppServicePorts } from './appstore/port-leases';

export const HYPERLIQUID_PUBLIC_ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
export const HYPERLIQUID_API_WALLET_PRIVATE_KEY_RE = /^0x[a-fA-F0-9]{64}$/;

export interface DopamineConfig {
  publicAddress: string;
}

export interface DopamineConfigView extends DopamineConfig {
  apiWalletPrivateKey: {
    configured: boolean;
    storage: 'owner-only-local-file';
  };
}

export interface DopamineMonitorStatus {
  running: boolean;
  tunnel: boolean;
  address: string;
  host: string;
  port: number;
  readOnly: true;
}

export interface DopamineServiceStatus {
  desired: 'running' | 'stopped';
  running: boolean;
  supervisorRunning: boolean;
  workerRunning: boolean;
  supervisorPid: number | null;
  workerPid: number | null;
  restartCount: number;
  mode: 'dry-run' | 'live' | 'unknown';
  liveAllowed: boolean;
  signalSource: string;
  webhookEnabled: boolean;
  direction: string;
  allowedPairs: string[];
  allowedResolutions: string[];
  allowedStrategies: string[];
}

export interface DopamineReadinessItem {
  id: string;
  label: string;
  state: 'ok' | 'missing' | 'unknown';
  required: boolean;
  detail: string;
  action?: {
    kind: 'internal-browser';
    label: string;
    target: string;
    download?: 'tradingview-desktop';
  } | {
    kind: 'installer';
    label: string;
  };
}

export interface TradingViewDownloadStatus {
  state: 'idle' | 'running' | 'success' | 'error';
  filename: string;
  startedAt: string | null;
  finishedAt: string | null;
  error: string | null;
  openedAt: string | null;
  openError: string | null;
}

declare global {
  // eslint-disable-next-line no-var
  var __dopamineTradingViewDownload: TradingViewDownloadStatus | undefined;
}

function defaultConfig(): DopamineConfig {
  return { publicAddress: '' };
}

function ensureDopamineDataDir(): void {
  fs.mkdirSync(DOPAMINE_DATA_DIR, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(DOPAMINE_DATA_DIR, 0o700); } catch {}
}

function readExecutionEnvironment(): Record<string, string> {
  try {
    const values: Record<string, string> = {};
    for (const line of fs.readFileSync(DOPAMINE_EXECUTION_ENV_FILE, 'utf8').split(/\r?\n/)) {
      const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
      if (match) values[match[1]] = match[2].trim();
    }
    return values;
  } catch {
    return {};
  }
}

function loadSavedApiWalletPrivateKey(): string {
  const value = readExecutionEnvironment().HYPERLIQUID_PRIVATE_KEY || '';
  return HYPERLIQUID_API_WALLET_PRIVATE_KEY_RE.test(value) ? value : '';
}

function writeExecutionEnvironment(publicAddress: string, privateKey: string): void {
  ensureDopamineDataDir();
  const lines = [
    '# Managed by Cortex. Never commit or share this file.',
    `HYPERLIQUID_ADDRESS=${publicAddress}`,
  ];
  if (privateKey) lines.push(`HYPERLIQUID_PRIVATE_KEY=${privateKey}`);
  fs.writeFileSync(DOPAMINE_EXECUTION_ENV_FILE, `${lines.join('\n')}\n`, { mode: 0o600 });
  try { fs.chmodSync(DOPAMINE_EXECUTION_ENV_FILE, 0o600); } catch {}
}

export function loadDopamineConfig(): DopamineConfig {
  try {
    const value = JSON.parse(fs.readFileSync(DOPAMINE_CONFIG_FILE, 'utf8'));
    const publicAddress = typeof value?.publicAddress === 'string' ? value.publicAddress.trim() : '';
    return { publicAddress: HYPERLIQUID_PUBLIC_ADDRESS_RE.test(publicAddress) ? publicAddress : '' };
  } catch {
    return defaultConfig();
  }
}

export function getDopamineConfigView(): DopamineConfigView {
  return {
    ...loadDopamineConfig(),
    apiWalletPrivateKey: {
      configured: HYPERLIQUID_API_WALLET_PRIVATE_KEY_RE.test(loadSavedApiWalletPrivateKey()),
      storage: 'owner-only-local-file',
    },
  };
}

export function saveDopamineConfig(input: unknown): DopamineConfigView {
  const publicAddress = typeof (input as any)?.publicAddress === 'string'
    ? (input as any).publicAddress.trim()
    : '';
  if (!HYPERLIQUID_PUBLIC_ADDRESS_RE.test(publicAddress)) {
    throw new Error('Enter a public Hyperliquid master or subaccount address (0x plus 40 hex characters).');
  }

  const suppliedPrivateKey = typeof (input as any)?.apiWalletPrivateKey === 'string'
    ? (input as any).apiWalletPrivateKey.trim()
    : '';
  const clearPrivateKey = (input as any)?.clearApiWalletPrivateKey === true;
  if (suppliedPrivateKey && clearPrivateKey) {
    throw new Error('Replace or remove the API wallet private key in one action, not both.');
  }
  if (suppliedPrivateKey && !HYPERLIQUID_API_WALLET_PRIVATE_KEY_RE.test(suppliedPrivateKey)) {
    throw new Error('Enter a Hyperliquid API wallet private key (0x plus 64 hex characters).');
  }

  const privateKey = clearPrivateKey ? '' : suppliedPrivateKey || loadSavedApiWalletPrivateKey();
  const config = { publicAddress };
  ensureDopamineDataDir();
  fs.writeFileSync(DOPAMINE_CONFIG_FILE, JSON.stringify(config, null, 2), { mode: 0o600 });
  try { fs.chmodSync(DOPAMINE_CONFIG_FILE, 0o600); } catch {}
  writeExecutionEnvironment(publicAddress, privateKey);
  appendInstallLog(DOPAMINE_HYPERLIQUID_PRODUCT_ID, 'config', `saved public address ${maskAddress(publicAddress)}`);
  if (suppliedPrivateKey) appendInstallLog(DOPAMINE_HYPERLIQUID_PRODUCT_ID, 'config', 'saved API wallet signing credential');
  if (clearPrivateKey) appendInstallLog(DOPAMINE_HYPERLIQUID_PRODUCT_ID, 'config', 'removed API wallet signing credential');
  return getDopamineConfigView();
}

export function dopamineRuntimeInstalled(): boolean {
  return monitorRuntimeAvailable()
    && serviceRuntimeAvailable()
    && fs.existsSync(path.join(DOPAMINE_CURRENT_DIR, 'strategies', 'hl_bot', 'STRATEGY.md'))
    && tradingViewMcpInstalled();
}

function monitorRuntimeAvailable(): boolean {
  return fs.existsSync(path.join(DOPAMINE_CURRENT_DIR, 'package.json'))
    && fs.existsSync(path.join(DOPAMINE_CURRENT_DIR, 'scripts', 'monitor.js'));
}

function tradingViewAdapterInstalled(): boolean {
  return fs.existsSync(path.join(DOPAMINE_CURRENT_DIR, 'tradingview-mcp', 'adapter-provenance.json'));
}

function tradingViewMcpInstalled(): boolean {
  const root = path.join(DOPAMINE_CURRENT_DIR, 'tradingview-mcp');
  const dependency = tradingViewAdapterInstalled()
    ? process.platform === 'win32' ? ['.venv', 'Scripts', 'python.exe'] : ['.venv', 'bin', 'python']
    : ['node_modules', '@modelcontextprotocol', 'sdk', 'package.json'];
  return fs.existsSync(path.join(root, 'src', 'server.js'))
    && fs.existsSync(path.join(root, 'src', 'cli', 'index.js'))
    && fs.existsSync(path.join(root, ...dependency));
}

function tradingViewChromeInstalled(): boolean {
  if (process.platform === 'darwin') {
    const executable = 'Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
    return ['/', os.homedir()].some((base) => fs.existsSync(path.join(base, executable)));
  }
  return process.platform === 'win32'
    && [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA]
      .some((base) => !!base && fs.existsSync(path.join(base, 'Google', 'Chrome', 'Application', 'chrome.exe')));
}

function tradingViewDesktopDownloadUrl(): string | undefined {
  if (process.platform === 'darwin') {
    return 'https://tvd-packages.tradingview.com/stable/latest/darwin/TradingView.dmg';
  }
  if (process.platform === 'win32') {
    return 'https://tvd-packages.tradingview.com/stable/latest/win32/TradingView.msix';
  }
  return undefined;
}

function tradingViewDownloadStore(): TradingViewDownloadStatus {
  if (!global.__dopamineTradingViewDownload) {
    const existingInstaller = findTradingViewInstallerPath();
    global.__dopamineTradingViewDownload = {
      state: existingInstaller ? 'success' : 'idle',
      filename: existingInstaller ? path.basename(existingInstaller) : '',
      startedAt: null,
      finishedAt: existingInstaller ? fs.statSync(existingInstaller).mtime.toISOString() : null,
      error: null,
      openedAt: null,
      openError: null,
    };
  }
  if (global.__dopamineTradingViewDownload.state === 'idle') {
    const existingInstaller = findTradingViewInstallerPath(global.__dopamineTradingViewDownload.filename);
    if (existingInstaller) {
      Object.assign(global.__dopamineTradingViewDownload, {
        state: 'success',
        filename: path.basename(existingInstaller),
        finishedAt: fs.statSync(existingInstaller).mtime.toISOString(),
        error: null,
      });
    }
  }
  global.__dopamineTradingViewDownload.openedAt ??= null;
  global.__dopamineTradingViewDownload.openError ??= null;
  return global.__dopamineTradingViewDownload;
}

export function getTradingViewDownloadStatus(): TradingViewDownloadStatus {
  return { ...tradingViewDownloadStore() };
}

function nextAvailableDownloadPath(directory: string, filename: string): string {
  const parsed = path.parse(path.basename(filename));
  for (let index = 0; index < 10_000; index += 1) {
    const suffix = index === 0 ? '' : ` (${index})`;
    const candidate = path.join(directory, `${parsed.name}${suffix}${parsed.ext}`);
    if (!fs.existsSync(candidate) && !fs.existsSync(`${candidate}.part`)) return candidate;
  }
  throw new Error('Could not allocate a unique TradingView installer filename in Downloads.');
}

function tradingViewDownloadsDir(): string {
  return process.env.CORTEX_DOWNLOADS_DIR?.trim()
    ? path.resolve(process.env.CORTEX_DOWNLOADS_DIR.trim())
    : path.join(os.homedir(), 'Downloads');
}

function findTradingViewInstallerPath(rememberedFilename = ''): string {
  if (process.platform !== 'darwin' && process.platform !== 'win32') return '';
  const downloadsDir = tradingViewDownloadsDir();
  if (!fs.existsSync(downloadsDir)) return '';
  const expectedExtension = process.platform === 'darwin' ? '.dmg' : '.msix';
  const remembered = path.basename(rememberedFilename);
  const rememberedPath = remembered.toLowerCase().endsWith(expectedExtension)
    ? path.join(downloadsDir, remembered)
    : '';
  if (rememberedPath && fs.existsSync(rememberedPath)) return rememberedPath;

  const candidates = fs.readdirSync(downloadsDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /^TradingView(?: \(\d+\))?\.(?:dmg|msix)$/i.test(entry.name))
    .map((entry) => {
      const candidate = path.join(downloadsDir, entry.name);
      return { candidate, modifiedAt: fs.statSync(candidate).mtimeMs };
    })
    .sort((left, right) => right.modifiedAt - left.modifiedAt);
  return candidates[0]?.candidate || '';
}

function tradingViewInstallerPath(): string {
  const current = tradingViewDownloadStore();
  const installerPath = findTradingViewInstallerPath(current.filename);
  if (!installerPath) throw new Error('TradingView installer was not found in Downloads. Download it again.');
  return installerPath;
}

export function openTradingViewDesktopInstaller(): Promise<TradingViewDownloadStatus> {
  if (process.platform !== 'darwin' && process.platform !== 'win32') {
    throw new Error('Automatic TradingView installer opening is available on macOS and Windows.');
  }
  const installerPath = tradingViewInstallerPath();
  const current = tradingViewDownloadStore();
  current.filename = path.basename(installerPath);
  current.openedAt = null;
  current.openError = null;
  const command = process.platform === 'darwin' ? 'open' : 'cmd.exe';
  const args = process.platform === 'darwin'
    ? [installerPath]
    : ['/d', '/s', '/c', 'start', '', installerPath];

  return new Promise((resolve, reject) => {
    let stderr = '';
    let settled = false;
    const child = spawn(command, args, {
      env: sanitizedEnvironment(),
      stdio: ['ignore', 'ignore', 'pipe'],
      windowsHide: true,
    });
    child.stderr?.on('data', (chunk) => {
      stderr = `${stderr}${chunk.toString()}`.slice(-4000);
    });
    child.on('error', (error) => {
      if (settled) return;
      settled = true;
      current.openError = error.message;
      appendInstallLog(DOPAMINE_HYPERLIQUID_PRODUCT_ID, 'open', `TradingView installer open failed: ${error.message}`);
      reject(error);
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      if (code !== 0) {
        const message = (stderr || `${path.basename(command)} exited with code ${code}`).replace(/\s+/g, ' ').trim().slice(0, 500);
        current.openError = message;
        appendInstallLog(DOPAMINE_HYPERLIQUID_PRODUCT_ID, 'open', `TradingView installer open failed: ${message}`);
        reject(new Error(message));
        return;
      }
      current.openedAt = new Date().toISOString();
      current.openError = null;
      appendInstallLog(DOPAMINE_HYPERLIQUID_PRODUCT_ID, 'open', `opened Downloads/${current.filename}`);
      resolve({ ...current });
    });
  });
}

export function startTradingViewDesktopDownload(): TradingViewDownloadStatus {
  const current = tradingViewDownloadStore();
  if (current.state === 'running') return { ...current };

  const url = tradingViewDesktopDownloadUrl();
  if (!url) throw new Error('Automatic TradingView download is available on macOS and Windows. Use the official page for Linux packages.');
  const curl = process.platform === 'win32' ? 'curl.exe' : 'curl';
  if (!commandAvailable(curl)) throw new Error('curl is required to download TradingView from the command line.');

  const downloadsDir = tradingViewDownloadsDir();
  fs.mkdirSync(downloadsDir, { recursive: true });
  const preferredFilename = process.platform === 'darwin' ? 'TradingView.dmg' : 'TradingView.msix';
  const targetPath = nextAvailableDownloadPath(downloadsDir, preferredFilename);
  const partialPath = `${targetPath}.part`;
  const startedAt = new Date().toISOString();
  Object.assign(current, {
    state: 'running',
    filename: path.basename(targetPath),
    startedAt,
    finishedAt: null,
    error: null,
    openedAt: null,
    openError: null,
  } satisfies TradingViewDownloadStatus);
  appendInstallLog(
    DOPAMINE_HYPERLIQUID_PRODUCT_ID,
    'config',
    `started official TradingView command-line download to Downloads/${current.filename}`,
  );

  const child = spawn(curl, [
    '--fail',
    '--location',
    '--silent',
    '--show-error',
    '--output',
    partialPath,
    url,
  ], {
    env: sanitizedEnvironment(),
    stdio: ['ignore', 'ignore', 'pipe'],
    windowsHide: true,
  });
  let stderr = '';
  let settled = false;
  child.stderr?.on('data', (chunk) => {
    stderr = `${stderr}${chunk.toString()}`.slice(-4000);
  });
  const fail = (message: string) => {
    if (settled) return;
    settled = true;
    try { fs.rmSync(partialPath, { force: true }); } catch {}
    Object.assign(current, {
      state: 'error',
      finishedAt: new Date().toISOString(),
      error: message.replace(/\s+/g, ' ').trim().slice(0, 500),
    });
    appendInstallLog(DOPAMINE_HYPERLIQUID_PRODUCT_ID, 'config', `TradingView download failed: ${current.error}`);
  };
  child.on('error', (error) => fail(error.message));
  child.on('close', (code) => {
    if (settled) return;
    if (code !== 0) {
      fail(stderr || `curl exited with code ${code}`);
      return;
    }
    try {
      const finalPath = fs.existsSync(targetPath)
        ? nextAvailableDownloadPath(downloadsDir, preferredFilename)
        : targetPath;
      fs.renameSync(partialPath, finalPath);
      settled = true;
      Object.assign(current, {
        state: 'success',
        filename: path.basename(finalPath),
        finishedAt: new Date().toISOString(),
        error: null,
      });
      appendInstallLog(
        DOPAMINE_HYPERLIQUID_PRODUCT_ID,
        'config',
        `completed official TradingView download at Downloads/${current.filename}`,
      );
      void openTradingViewDesktopInstaller().catch(() => {});
    } catch (error) {
      fail(error instanceof Error ? error.message : 'Could not finalize the TradingView download');
    }
  });

  return { ...current };
}

function tradingViewDesktopInstalled(): boolean {
  const candidates = process.platform === 'darwin'
    ? [
      '/Applications/TradingView.app',
      path.join(os.homedir(), 'Applications', 'TradingView.app'),
    ]
    : process.platform === 'win32'
      ? [
        path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Programs', 'TradingView', 'TradingView.exe'),
        path.join(process.env.PROGRAMFILES || 'C:\\Program Files', 'TradingView', 'TradingView.exe'),
      ]
      : ['/usr/bin/tradingview', '/opt/TradingView/tradingview'];
  return candidates.some((candidate) => fs.existsSync(candidate));
}

function sanitizedEnvironment(): NodeJS.ProcessEnv {
  const env = scrubLocalConciergeProviderEnvironment({ ...process.env });
  for (const key of Object.keys(env)) {
    if (/(private.?key|seed|mnemonic|password|secret|token|credential|auth)/i.test(key)) delete env[key];
  }
  env.CORTEX_DOPAMINE_DATA_DIR = DOPAMINE_DATA_DIR;
  env.CORTEX_DOPAMINE_EXECUTION_ENV_FILE = DOPAMINE_EXECUTION_ENV_FILE;
  env.CORTEX_DOPAMINE_SERVICE_CONFIG_FILE = DOPAMINE_SERVICE_CONFIG_FILE;
  env.CORTEX_DOPAMINE_RULES_FILE = DOPAMINE_RULES_FILE;
  const ports = configuredDopaminePorts(env);
  env.DOPAMINE_MONITOR_PORT = String(ports.monitor);
  env.DOPAMINE_TRADINGVIEW_WEBHOOK_PORT = String(ports.webhook);
  env.ELECTRON_RUN_AS_NODE = '1';
  return env;
}

function configuredDopaminePorts(env: NodeJS.ProcessEnv = process.env): { monitor: number; webhook: number } {
  const managed = managedAppServicePorts(DOPAMINE_HYPERLIQUID_PRODUCT_ID, ['monitor', 'webhook']);
  const monitorOverride = Number(env.DOPAMINE_MONITOR_PORT);
  if (Number.isInteger(monitorOverride) && monitorOverride > 0 && monitorOverride < 65536) {
    managed.monitor = monitorOverride;
  }
  try {
    const config = JSON.parse(fs.readFileSync(DOPAMINE_SERVICE_CONFIG_FILE, 'utf8'));
    const webhookOverride = Number(config?.signalSource?.tradingViewWebhook?.port);
    if (Number.isInteger(webhookOverride) && webhookOverride > 0 && webhookOverride < 65536) {
      managed.webhook = webhookOverride;
    }
  } catch { /* a fresh install has no saved service override */ }
  return managed;
}

function serviceRuntimeAvailable(): boolean {
  return fs.existsSync(path.join(DOPAMINE_CURRENT_DIR, 'scripts', 'service.js'))
    && fs.existsSync(path.join(DOPAMINE_CURRENT_DIR, 'scripts', 'service-manager.js'))
    && fs.existsSync(path.join(DOPAMINE_CURRENT_DIR, 'scripts', 'service-supervisor.js'));
}

function serviceCommand(args: string[], timeout = 30_000): string {
  if (!serviceRuntimeAvailable()) throw new Error('Dopamine Trading is not installed. Install or repair it first.');
  const nodeBin = findNodeBin();
  return execFileSync(nodeBin, [
    path.join(DOPAMINE_CURRENT_DIR, 'scripts', 'service-manager.js'),
    ...args,
    '--node-bin', nodeBin,
  ], {
    cwd: DOPAMINE_CURRENT_DIR,
    env: sanitizedEnvironment(),
    encoding: 'utf8',
    timeout,
    maxBuffer: 2 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function defaultServiceStatus(): DopamineServiceStatus {
  return {
    desired: 'stopped', running: false, supervisorRunning: false, workerRunning: false,
    supervisorPid: null, workerPid: null, restartCount: 0, mode: 'unknown', liveAllowed: false,
    signalSource: 'unknown', webhookEnabled: false, direction: 'unknown', allowedPairs: [], allowedResolutions: [],
    allowedStrategies: [],
  };
}

export function getDopamineServiceStatus(): DopamineServiceStatus {
  if (!serviceRuntimeAvailable()) return defaultServiceStatus();
  try {
    const raw = JSON.parse(serviceCommand(['status', '--json'], 10_000));
    return {
      desired: raw?.desired === 'running' ? 'running' : 'stopped',
      running: raw?.running === true,
      supervisorRunning: raw?.supervisorRunning === true,
      workerRunning: raw?.workerRunning === true,
      supervisorPid: Number.isSafeInteger(raw?.supervisorPid) ? raw.supervisorPid : null,
      workerPid: Number.isSafeInteger(raw?.workerPid) ? raw.workerPid : null,
      restartCount: Number.isSafeInteger(raw?.restartCount) ? raw.restartCount : 0,
      mode: raw?.mode === 'dry-run' || raw?.mode === 'live' ? raw.mode : 'unknown',
      liveAllowed: raw?.liveAllowed === true,
      signalSource: typeof raw?.signalSource === 'string' ? raw.signalSource : 'unknown',
      webhookEnabled: raw?.webhookEnabled === true,
      direction: typeof raw?.direction === 'string' ? raw.direction : 'unknown',
      allowedPairs: Array.isArray(raw?.allowedPairs) ? raw.allowedPairs.map(String) : [],
      allowedResolutions: Array.isArray(raw?.allowedResolutions) ? raw.allowedResolutions.map(String) : [],
      allowedStrategies: Array.isArray(raw?.allowedStrategies) ? raw.allowedStrategies.map(String) : [],
    };
  } catch {
    return defaultServiceStatus();
  }
}

/**
 * A missing public address is setup the user has not done yet, not a failure:
 * the Store answers this code by opening the address form instead of an error.
 */
export const DOPAMINE_PUBLIC_ADDRESS_REQUIRED = 'dopamine_public_address_required';

function publicAddressRequired(message: string): Error & { code: string } {
  return Object.assign(new Error(message), { code: DOPAMINE_PUBLIC_ADDRESS_REQUIRED });
}

export function startDopamineService(): DopamineServiceStatus {
  if (!dopamineRuntimeInstalled()) throw new Error('Dopamine Trading is incomplete. Install or repair it first.');
  const config = loadDopamineConfig();
  if (!HYPERLIQUID_PUBLIC_ADDRESS_RE.test(config.publicAddress)) {
    throw publicAddressRequired('Save a public Hyperliquid address before starting the trading service.');
  }
  serviceCommand(['start', '--json'], 45_000);
  const status = getDopamineServiceStatus();
  if (!status.running) throw new Error('The trading service did not remain running. Check its managed service log.');
  appendInstallLog(DOPAMINE_HYPERLIQUID_PRODUCT_ID, 'restart', `trading service started in ${status.mode} mode`);
  return status;
}

export function stopDopamineService(): DopamineServiceStatus {
  if (serviceRuntimeAvailable()) serviceCommand(['stop', '--json'], 30_000);
  appendInstallLog(DOPAMINE_HYPERLIQUID_PRODUCT_ID, 'restart', 'trading service stopped');
  return getDopamineServiceStatus();
}

function monitorCommand(args: string[], timeout = 30_000): string {
  if (!monitorRuntimeAvailable()) throw new Error('Dopamine Trading is not installed. Install or repair it first.');
  return execFileSync(process.execPath, [path.join(DOPAMINE_CURRENT_DIR, 'scripts', 'monitor.js'), ...args], {
    cwd: DOPAMINE_CURRENT_DIR,
    env: sanitizedEnvironment(),
    encoding: 'utf8',
    timeout,
    maxBuffer: 2 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function rawMonitorStatus(): any {
  if (!monitorRuntimeAvailable()) return null;
  try {
    return JSON.parse(monitorCommand(['status', '--json'], 10_000));
  } catch {
    return null;
  }
}

export function getDopamineMonitorStatus(): DopamineMonitorStatus {
  const raw = rawMonitorStatus();
  const defaultPort = configuredDopaminePorts().monitor;
  return {
    running: raw?.monitor === true,
    tunnel: raw?.tunnel === true,
    address: typeof raw?.address === 'string' ? maskAddress(raw.address) : '',
    host: typeof raw?.host === 'string' ? raw.host : '127.0.0.1',
    port: Number.isFinite(Number(raw?.port)) ? Number(raw.port) : defaultPort,
    readOnly: true,
  };
}

export function startDopamineMonitor(): { monitor: DopamineMonitorStatus; openUrl: string } {
  if (!dopamineRuntimeInstalled()) throw new Error('Dopamine Trading is incomplete. Install or repair it first.');
  const config = loadDopamineConfig();
  if (!HYPERLIQUID_PUBLIC_ADDRESS_RE.test(config.publicAddress)) {
    throw publicAddressRequired('Save a public Hyperliquid address before starting the monitor.');
  }
  monitorCommand(['start', '--address', config.publicAddress], 3 * 60_000);
  appendInstallLog(DOPAMINE_HYPERLIQUID_PRODUCT_ID, 'restart', `monitor started for ${maskAddress(config.publicAddress)}`);
  return { monitor: getDopamineMonitorStatus(), openUrl: authenticatedMonitorUrl() };
}

export function stopDopamineMonitor(): DopamineMonitorStatus {
  if (monitorRuntimeAvailable()) monitorCommand(['stop'], 30_000);
  appendInstallLog(DOPAMINE_HYPERLIQUID_PRODUCT_ID, 'restart', 'monitor stopped');
  return getDopamineMonitorStatus();
}

export function getDopamineMonitorOpenUrl(): string {
  const status = getDopamineMonitorStatus();
  if (!status.running) throw new Error('The monitor is stopped. Start it first.');
  return authenticatedMonitorUrl();
}

function authenticatedMonitorUrl(): string {
  const raw = rawMonitorStatus();
  const candidate = typeof raw?.localUrl === 'string' ? raw.localUrl : '';
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error('The monitor did not return an authenticated local URL.');
  }
  if (parsed.protocol !== 'http:' || parsed.hostname !== '127.0.0.1' || !/^\/m\/[0-9a-f]{64}$/.test(parsed.pathname)) {
    throw new Error('Refusing to open a non-loopback or malformed monitor URL.');
  }
  return parsed.toString();
}

function commandAvailable(command: string): boolean {
  const result = spawnSync(command, ['--version'], {
    env: sanitizedEnvironment(),
    stdio: 'ignore',
    timeout: 5000,
    windowsHide: true,
  });
  return !result.error && result.status === 0;
}

function providerPluginInstalled(provider: 'codex' | 'claude', command: string): boolean | null {
  const args = provider === 'codex'
    ? ['plugin', 'list', '--available', '--json']
    : ['plugin', 'list', '--json'];
  const result = spawnSync(command, args, {
    env: sanitizedEnvironment(),
    encoding: 'utf8',
    timeout: 15_000,
    windowsHide: true,
  });
  if (result.error || result.status !== 0) return null;
  try {
    const value = JSON.parse(result.stdout || 'null');
    const rows = provider === 'codex'
      ? (Array.isArray(value?.installed) ? value.installed : [])
      : (Array.isArray(value) ? value : []);
    return rows.some((entry: any) => {
      const id = typeof entry?.pluginId === 'string' ? entry.pluginId : entry?.id;
      return id === 'dopamine-hyperliquid@dopamine-trading'
        && entry?.installed !== false
        && entry?.enabled !== false;
    });
  } catch {
    return null;
  }
}

function safeDefaultsReady(): boolean {
  try {
    const config = JSON.parse(fs.readFileSync(path.join(DOPAMINE_CURRENT_DIR, 'config', 'service.json'), 'utf8'));
    return config.dryRun === true && config.execution?.allowLive === false;
  } catch {
    return false;
  }
}

export function getDopamineReadiness(): {
  ok: boolean;
  items: DopamineReadinessItem[];
  monitor: DopamineMonitorStatus;
  service: DopamineServiceStatus;
} {
  const installed = dopamineRuntimeInstalled();
  const tradingViewMcp = tradingViewMcpInstalled();
  const tradingViewDesktop = tradingViewDesktopInstalled();
  const config = loadDopamineConfig();
  const credential = getDopamineConfigView().apiWalletPrivateKey;
  const install = getDopamineInstallRecord();
  const codexAvailable = commandAvailable(findCodexBin());
  const claudeAvailable = commandAvailable(findClaudeBin());
  const codexInstalled = codexAvailable ? providerPluginInstalled('codex', findCodexBin()) : false;
  const claudeInstalled = claudeAvailable ? providerPluginInstalled('claude', findClaudeBin()) : false;
  const providerInstalled = codexInstalled === true || claudeInstalled === true;
  const monitor = getDopamineMonitorStatus();
  const service = getDopamineServiceStatus();
  const tradingViewDownload = getTradingViewDownloadStatus();
  const items: DopamineReadinessItem[] = [
    {
      id: 'runtime', label: 'Managed runtime', required: true,
      state: installed ? 'ok' : 'missing',
      detail: installed ? `Version ${install.version || 'unknown'} installed` : 'Install or repair the add-on from its App Store card.',
    },
    {
      id: 'safe-defaults', label: 'Read-only safety gate', required: true,
      state: installed && safeDefaultsReady() ? 'ok' : 'missing',
      detail: installed && safeDefaultsReady() ? 'Dry-run enabled; live execution disabled' : 'Runtime defaults are missing or unsafe; run Repair.',
    },
    {
      id: 'tradingview-mcp', label: 'TradingView MCP', required: true,
      state: tradingViewMcp ? 'ok' : 'missing',
      detail: tradingViewMcp
        ? `Pinned revision ${(install.tradingViewMcpRevision || 'unknown').slice(0, 12)} installed`
        : 'Install or repair the add-on to set up the pinned TradingView MCP.',
    },
    tradingViewAdapterInstalled() ? {
      id: 'tradingview-desktop', label: 'Google Chrome for TradingView', required: true,
      state: tradingViewChromeInstalled() ? 'ok' : 'missing',
      detail: 'Chart tools open TradingView in a dedicated Chrome profile.',
      action: tradingViewChromeInstalled() ? undefined : {
        kind: 'internal-browser', label: 'Get Google Chrome', target: 'https://www.google.com/chrome/',
      },
    } : {
      id: 'tradingview-desktop', label: 'TradingView Desktop', required: true,
      state: tradingViewDesktop ? 'ok' : 'missing',
      detail: tradingViewDesktop
        ? 'Desktop app detected'
        : tradingViewDownload.state === 'running'
          ? `Downloading ${tradingViewDownload.filename} to Downloads…`
          : tradingViewDownload.state === 'success'
            ? tradingViewDownload.openedAt
              ? `Opened ${tradingViewDownload.filename}; complete the TradingView installation window.`
              : tradingViewDownload.openError
                ? `Downloaded ${tradingViewDownload.filename}, but automatic opening failed: ${tradingViewDownload.openError}`
                : `Downloaded ${tradingViewDownload.filename}; ready to open the installer.`
            : tradingViewDownload.state === 'error'
              ? `Download failed: ${tradingViewDownload.error || 'unknown error'}`
              : 'Install and run TradingView Desktop for chart access.',
      action: tradingViewDesktop
        ? undefined
        : tradingViewDownload.state === 'success'
          ? {
            kind: 'installer',
            label: tradingViewDownload.openedAt ? 'Open installer again' : 'Open installer',
          }
          : {
            kind: 'internal-browser',
            label: 'Get TradingView',
            target: 'https://www.tradingview.com/desktop/',
            download: tradingViewDesktopDownloadUrl() ? 'tradingview-desktop' : undefined,
          },
    },
    {
      id: 'python', label: 'Python monitor runtime', required: false,
      state: commandAvailable(process.platform === 'win32' ? 'python.exe' : 'python3') ? 'ok' : 'missing',
      detail: commandAvailable(process.platform === 'win32' ? 'python.exe' : 'python3') ? 'Python is available' : 'Python 3 is required for the monitor page.',
      action: commandAvailable(process.platform === 'win32' ? 'python.exe' : 'python3') ? undefined : {
        kind: 'internal-browser', label: 'Get Python', target: 'https://www.python.org/downloads/',
      },
    },
    {
      id: 'public-address', label: 'Public Hyperliquid address', required: false,
      state: HYPERLIQUID_PUBLIC_ADDRESS_RE.test(config.publicAddress) ? 'ok' : 'missing',
      detail: HYPERLIQUID_PUBLIC_ADDRESS_RE.test(config.publicAddress) ? maskAddress(config.publicAddress) : 'Enter a master or subaccount public address below.',
    },
    {
      id: 'api-wallet-key', label: 'API wallet signing key', required: false,
      state: credential.configured ? 'ok' : 'missing',
      detail: credential.configured
        ? 'Saved locally; available only to explicit service commands'
        : 'Required for order signing; use a separately approved API/agent wallet key.',
    },
    {
      id: 'provider', label: 'Agent plugin', required: true,
      state: providerInstalled ? 'ok' : 'missing',
      detail: providerInstalled
        ? [codexInstalled === true ? 'Codex' : '', claudeInstalled === true ? 'Claude' : ''].filter(Boolean).join(' and ')
        : codexAvailable || claudeAvailable
          ? 'A provider CLI is available; run Repair to install its plugin.'
          : 'Install Codex or Claude CLI in Cortex, then run Repair.',
    },
    {
      id: 'monitor', label: 'Read-only monitor', required: false,
      state: monitor.running ? 'ok' : 'unknown',
      detail: monitor.running ? `Running on ${monitor.host}:${monitor.port}` : 'Stopped; save the address and start it when needed.',
    },
    {
      id: 'service', label: 'Supervised trading service', required: false,
      state: service.running ? 'ok' : service.desired === 'running' ? 'missing' : 'unknown',
      detail: service.running
        ? `${service.mode === 'dry-run' ? 'Dry-run' : 'Live'} worker running independently of Cortex (source: ${service.signalSource})`
        : service.desired === 'running'
          ? 'Supervisor wants the worker running, but it is restarting or failed. Check the service log.'
          : 'Stopped; Cortex or the agent can start it after policy configuration.',
    },
  ];
  return { ok: items.every((item) => !item.required || item.state === 'ok'), items, monitor, service };
}

function maskAddress(address: string): string {
  return address.length > 12 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address;
}
