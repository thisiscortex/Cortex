import fs from 'fs';
import { ensureManagedUv } from './appstore/uv-runtime';
import type { ResolvedAppPackage } from './appstore/package-source';
import { readPluginFile } from './dopamine/plugin-safety-files';
import { extractBundledDopamineRelease } from './dopamine/bundled-release';
import { dopamineTemplateDigest, DOPAMINE_PLUGIN_TEMPLATE_FILES, DOPAMINE_PROVIDER_FOLDERS } from './dopamine/plugin-templates';
import { appStoreNodeEnvironment } from './appstore/node-runtime';
import path from 'path';
import { spawn } from 'child_process';
import { nativeCommand } from './native-command';
import { loadSettings, saveSettings } from './settings';
import { DOPAMINE_HYPERLIQUID_PRODUCT_ID } from './appstore';
import {
  DOPAMINE_ADDON_ROOT,
  DOPAMINE_CURRENT_DIR,
  DOPAMINE_EXECUTION_ENV_FILE,
  DOPAMINE_INSTALL_STATE_FILE,
} from './paths';
import { findClaudeBin, findCodexBin, findNodeBin } from './paths';
import { appendInstallLog, appendInstallLogOutput } from './install-log';
import { scrubLocalConciergeProviderEnvironment } from './local-concierge/mcp';

const BUNDLED_SOURCE_ID = 'bundled:cortex/addons/dopamine-trading';
const MARKETPLACE_NAME = 'dopamine-trading';
const PLUGIN_ID = `dopamine-hyperliquid@${MARKETPLACE_NAME}`;
const MAX_LOG_LINES = 240;
export type DopamineOp = 'install' | 'uninstall';
export type DopamineOpState = 'idle' | 'running' | 'success' | 'error';
export type ProviderInstallState = 'installed' | 'missing' | 'error' | 'removed';

export interface DopamineInstallRecord {
  installed: boolean;
  version: string | null;
  tradingViewMcpRevision: string | null;
  pluginTemplateDigests?: Record<string, string>;
  source: string;
  installedAt: string | null;
  updatedAt: string;
  providers: {
    codex: { state: ProviderInstallState; detail: string };
    claude: { state: ProviderInstallState; detail: string };
  };
  lastError: string | null;
}

interface DopamineOpStore {
  op: DopamineOp | null;
  state: DopamineOpState;
  progress: number;
  phase: string;
  startedAt: number | null;
  finishedAt: number | null;
  error: string | null;
  log: string[];
}

declare global {
  // eslint-disable-next-line no-var
  var __dopamineOp: DopamineOpStore | undefined;
}

function store(): DopamineOpStore {
  if (!global.__dopamineOp) {
    global.__dopamineOp = {
      op: null,
      state: 'idle',
      progress: 0,
      phase: 'Idle',
      startedAt: null,
      finishedAt: null,
      error: null,
      log: [],
    };
  }
  return global.__dopamineOp;
}

function defaultRecord(): DopamineInstallRecord {
  return {
    installed: false,
    version: null,
    tradingViewMcpRevision: null,
    source: BUNDLED_SOURCE_ID,
    installedAt: null,
    updatedAt: new Date(0).toISOString(),
    providers: {
      codex: { state: 'missing', detail: 'Not checked' },
      claude: { state: 'missing', detail: 'Not checked' },
    },
    lastError: null,
  };
}

export function getDopamineInstallRecord(): DopamineInstallRecord {
  try {
    const value = JSON.parse(fs.readFileSync(DOPAMINE_INSTALL_STATE_FILE, 'utf8'));
    return { ...defaultRecord(), ...value, providers: { ...defaultRecord().providers, ...value.providers } };
  } catch {
    return defaultRecord();
  }
}

function writeRecord(record: DopamineInstallRecord): void {
  fs.mkdirSync(DOPAMINE_ADDON_ROOT, { recursive: true });
  fs.writeFileSync(DOPAMINE_INSTALL_STATE_FILE, JSON.stringify(record, null, 2), { mode: 0o600 });
  try { fs.chmodSync(DOPAMINE_INSTALL_STATE_FILE, 0o600); } catch {}
}

function setInstalledFlag(installed: boolean): void {
  const current = loadSettings();
  const installedProducts = { ...current.installedProducts };
  if (installed) installedProducts[DOPAMINE_HYPERLIQUID_PRODUCT_ID] = true;
  else delete installedProducts[DOPAMINE_HYPERLIQUID_PRODUCT_ID];
  saveSettings({ ...current, installedProducts });
}

function safeLogText(value: string): string {
  return value
    .replace(/0x[a-fA-F0-9]{64}/g, '[REDACTED_KEY]')
    .replace(/(?:private[_ -]?key|seed|mnemonic|password|secret)\s*[=:]\s*\S+/gi, '[REDACTED]');
}

function pushLog(message: string): void {
  const s = store();
  for (const line of safeLogText(message).split(/\r?\n/)) {
    const text = line.trimEnd();
    if (text) s.log.push(text);
  }
  if (s.log.length > MAX_LOG_LINES) s.log.splice(0, s.log.length - MAX_LOG_LINES);
}

function phase(progress: number, label: string): void {
  const s = store();
  s.progress = Math.max(s.progress, progress);
  s.phase = label;
  pushLog(`[Cortex] ${label}`);
}

function runCommand(
  command: string,
  args: string[],
  options: { cwd?: string; action?: DopamineOp; timeoutMs?: number } = {},
): Promise<string> {
  return new Promise((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    const env = sanitizedEnvironment();
    const invocation = nativeCommand(command, args, env);
    const child = spawn(invocation.command, invocation.args, {
      cwd: options.cwd,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      reject(new Error(`${path.basename(command)} timed out`));
    }, options.timeoutMs || 10 * 60_000);
    child.stdout?.on('data', (chunk) => {
      const text = chunk.toString();
      stdout += text;
      pushLog(text);
      if (options.action) appendInstallLogOutput(DOPAMINE_HYPERLIQUID_PRODUCT_ID, options.action, 'stdout', safeLogText(text));
    });
    child.stderr?.on('data', (chunk) => {
      const text = chunk.toString();
      stderr += text;
      pushLog(text);
      if (options.action) appendInstallLogOutput(DOPAMINE_HYPERLIQUID_PRODUCT_ID, options.action, 'stderr', safeLogText(text));
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(stdout);
      else reject(new Error(safeLogText(stderr.trim() || stdout.trim() || `${path.basename(command)} exited with code ${code}`)));
    });
  });
}

function sanitizedEnvironment(): NodeJS.ProcessEnv {
  const env = scrubLocalConciergeProviderEnvironment({ ...process.env });
  for (const key of Object.keys(env)) {
    if (/(private.?key|seed|mnemonic|password|secret|token|credential|auth)/i.test(key)) delete env[key];
  }
  env.ELECTRON_RUN_AS_NODE = '1';
  return appStoreNodeEnvironment(env);
}

function copyAddonSource(source: string, destination: string): void {
  fs.cpSync(source, destination, {
    recursive: true,
    filter: (entry) => {
      const relative = path.relative(source, entry);
      if (!relative) return true;
      const parts = relative.split(path.sep);
      const basename = path.basename(entry);
      if (basename === '.env' || (basename.startsWith('.env.') && basename !== '.env.example')) return false;
      return !parts.some((part) => (
        part === '.git'
        || part === 'node_modules'
        || part === '.runtime'
        || part === 'run'
        || part === '.venv'
        || part === '__pycache__'
        || part === '.mypy_cache'
        || part === '.pytest_cache'
      ));
    },
  });
}

function compatibleAppStoreSource(source: string): boolean {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(source, 'package.json'), 'utf8'));
    return typeof pkg?.scripts?.doctor === 'string'
      && typeof pkg?.scripts?.test === 'string'
      && fs.existsSync(path.join(source, 'scripts', 'install-runtime.cjs'))
      && fs.existsSync(path.join(source, 'scripts', 'doctor.js'))
      && fs.existsSync(path.join(source, 'scripts', 'service.js'))
      && fs.existsSync(path.join(source, 'scripts', 'service-manager.js'))
      && fs.existsSync(path.join(source, 'scripts', 'service-supervisor.js'))
      && fs.existsSync(path.join(source, 'scripts', 'tradingview-ensure.js'))
      && fs.existsSync(path.join(source, 'scripts', 'monitor.js'))
      && fs.existsSync(path.join(source, 'scripts', 'backtest.js'))
      && fs.existsSync(path.join(source, 'lib', 'hl-core', 'executor.js'))
      && fs.existsSync(path.join(source, 'monitor', 'server.py'))
      && fs.existsSync(path.join(source, 'strategies', 'hl_bot', 'STRATEGY.md'))
      && fs.existsSync(path.join(source, 'strategies', 'tradingview', 'pine', 'ATF_Signals_Cleaned.pine'))
      && fs.existsSync(path.join(source, 'mcp', 'server.mjs'))
      && fs.existsSync(path.join(source, '.agents', 'plugins', 'marketplace.json'))
      && fs.existsSync(path.join(source, '.claude-plugin', 'marketplace.json'))
      && fs.existsSync(path.join(source, 'plugins', 'dopamine-hyperliquid', '.codex-plugin', 'plugin.json'))
      && fs.existsSync(path.join(source, 'plugins', 'dopamine-hyperliquid', 'mcp', 'launcher.mjs'))
      && fs.existsSync(path.join(source, 'plugins-claude', 'dopamine-hyperliquid', '.claude-plugin', 'plugin.json'))
      && fs.existsSync(path.join(source, 'vendor', 'tradingview-mcp', 'adapter-provenance.json'))
      && fs.existsSync(path.join(source, 'plugins-claude', 'dopamine-hyperliquid', 'mcp', 'launcher.mjs'));
  } catch {
    return false;
  }
}

function resolveAddonSource(appPackage?: ResolvedAppPackage): { path: string | null; id: string } {
  if (appPackage) {
    if (appPackage.id !== DOPAMINE_HYPERLIQUID_PRODUCT_ID || appPackage.manifest.install.strategy !== 'package-only') {
      throw new Error('Invalid Dopamine App Store package');
    }
    return {
      path: appPackage.packageDir,
      id: appPackage.trust === 'registry' ? `registry:${appPackage.repository}@${appPackage.manifest.version}` : appPackage.packageDir,
    };
  }
  const explicit = process.env.CORTEX_DOPAMINE_SOURCE_DIR?.trim();
  if (explicit) {
    if (!path.isAbsolute(explicit)) {
      throw new Error('CORTEX_DOPAMINE_SOURCE_DIR must be an absolute path');
    }
    pushLog(`[Cortex] Using explicit Dopamine source at ${explicit}`);
    return { path: explicit, id: explicit };
  }
  return { path: null, id: BUNDLED_SOURCE_ID };
}

function assertCompatibleAppStoreSource(source: string): void {
  if (compatibleAppStoreSource(source)) return;
  throw new Error(
    `The bundled Dopamine add-on at ${source} is missing engine, service, monitor, strategy, backtest, or provider plugin files. Reinstall or update Cortex, then run Repair.`,
  );
}

async function commandAvailable(command: string): Promise<boolean> {
  try {
    await runCommand(command, ['--version'], { timeoutMs: 10_000 });
    return true;
  } catch {
    return false;
  }
}

async function addMarketplace(
  provider: 'codex' | 'claude',
  binary: string,
  root: string,
): Promise<void> {
  const args = provider === 'codex'
    ? ['plugin', 'marketplace', 'add', root, '--json']
    : ['plugin', 'marketplace', 'add', root, '--scope', 'user'];
  try {
    await runCommand(binary, args, { action: 'install', timeoutMs: 60_000 });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!/already|exists|configured|duplicate/i.test(message)) throw error;
    pushLog(`[Cortex] ${provider} marketplace already configured.`);
  }
}

async function installProvider(
  provider: 'codex' | 'claude',
  binary: string,
  marketplaceRoot: string,
): Promise<{ state: ProviderInstallState; detail: string }> {
  if (!(await commandAvailable(binary))) {
    return { state: 'missing', detail: `${provider === 'codex' ? 'Codex' : 'Claude'} CLI not found; install it in Cortex and run Repair.` };
  }
  try {
    const removeArgs = provider === 'codex'
      ? ['plugin', 'remove', PLUGIN_ID, '--json']
      : ['plugin', 'uninstall', PLUGIN_ID, '-y'];
    try {
      await runCommand(binary, removeArgs, { action: 'install', timeoutMs: 60_000 });
    } catch {
      // A first install has nothing to remove. Repair removes the cached copy so
      // the provider reloads the plugin from the newly activated marketplace.
    }
    const removeMarketplaceArgs = ['plugin', 'marketplace', 'remove', MARKETPLACE_NAME];
    try {
      await runCommand(binary, removeMarketplaceArgs, { action: 'install', timeoutMs: 60_000 });
    } catch {
      // A first install has no previous marketplace. Repair removes any stale
      // registration before adding the marketplace from the activated add-on.
    }
    await addMarketplace(provider, binary, marketplaceRoot);
    const args = provider === 'codex'
      ? ['plugin', 'add', PLUGIN_ID, '--json']
      : ['plugin', 'install', PLUGIN_ID, '--scope', 'user'];
    await runCommand(binary, args, { action: 'install', timeoutMs: 90_000 });
    return { state: 'installed', detail: `${provider === 'codex' ? 'Codex' : 'Claude'} plugin installed; start a new task to load it.` };
  } catch (error) {
    return { state: 'error', detail: error instanceof Error ? error.message : String(error) };
  }
}

async function stopCurrentMonitor(action: DopamineOp): Promise<void> {
  const monitorScript = path.join(DOPAMINE_CURRENT_DIR, 'scripts', 'monitor.js');
  if (!fs.existsSync(monitorScript)) return;
  try {
    await runCommand(process.execPath, [monitorScript, 'stop'], {
      cwd: DOPAMINE_CURRENT_DIR,
      action,
      timeoutMs: 30_000,
    });
  } catch {
    // A missing or stale PID is equivalent to an already stopped monitor.
  }
}

function currentServiceManager(): string {
  return path.join(DOPAMINE_CURRENT_DIR, 'scripts', 'service-manager.js');
}

async function currentServiceDesired(action: DopamineOp): Promise<boolean> {
  const manager = currentServiceManager();
  if (!fs.existsSync(manager)) return false;
  try {
    const raw = await runCommand(findNodeBin(), [manager, 'status', '--json'], {
      cwd: DOPAMINE_CURRENT_DIR,
      action,
      timeoutMs: 15_000,
    });
    return JSON.parse(raw)?.desired === 'running';
  } catch {
    return false;
  }
}

async function stopCurrentService(action: DopamineOp): Promise<void> {
  const manager = currentServiceManager();
  if (!fs.existsSync(manager)) return;
  await runCommand(findNodeBin(), [manager, 'stop', '--json'], {
    cwd: DOPAMINE_CURRENT_DIR,
    action,
    timeoutMs: 30_000,
  });
}

async function startCurrentService(action: DopamineOp): Promise<void> {
  const manager = currentServiceManager();
  if (!fs.existsSync(manager)) throw new Error('The activated add-on is missing its service manager.');
  await runCommand(findNodeBin(), [manager, 'start', '--json', '--node-bin', findNodeBin()], {
    cwd: DOPAMINE_CURRENT_DIR,
    action,
    timeoutMs: 45_000,
  });
}

async function removeProvider(provider: 'codex' | 'claude', binary: string): Promise<void> {
  if (!(await commandAvailable(binary))) return;
  const uninstallArgs = provider === 'codex'
    ? ['plugin', 'remove', PLUGIN_ID, '--json']
    : ['plugin', 'uninstall', PLUGIN_ID, '-y'];
  try { await runCommand(binary, uninstallArgs, { action: 'uninstall', timeoutMs: 60_000 }); } catch {}
  try {
    await runCommand(binary, ['plugin', 'marketplace', 'remove', MARKETPLACE_NAME], { action: 'uninstall', timeoutMs: 60_000 });
  } catch {}
}

async function install(appPackage?: ResolvedAppPackage): Promise<void> {
  const s = store();
  const stage = path.join(DOPAMINE_ADDON_ROOT, `.staging-${Date.now()}`);
  const backup = path.join(DOPAMINE_ADDON_ROOT, '.previous');
  let activated = false;
  let restoreService = false;
  try {
    const source = resolveAddonSource(appPackage);
    fs.mkdirSync(DOPAMINE_ADDON_ROOT, { recursive: true });
    if (fs.existsSync(stage)) fs.rmSync(stage, { recursive: true, force: true });
    phase(8, 'Checking prerequisites');
    const git = process.platform === 'win32' ? 'git.exe' : 'git';
    if (!(await commandAvailable(git))) throw new Error('git is required to install TradingView MCP');
    if (!(await commandAvailable(process.platform === 'win32' ? 'npm.cmd' : 'npm'))) throw new Error('npm is required');

    phase(18, 'Staging Dopamine trading package');
    if (source.path) {
      if (!fs.existsSync(path.join(source.path, 'package.json'))) {
        throw new Error(`Dopamine add-on source is unavailable at ${source.path}`);
      }
      copyAddonSource(source.path, stage);
    } else {
      await extractBundledDopamineRelease(stage);
    }
    assertCompatibleAppStoreSource(stage);

    phase(38, 'Installing Dopamine runtime and validating TradingView MCP');
    const { uv } = await ensureManagedUv({ onProgress: pushLog });
    await runCommand(process.execPath, [path.join(stage, 'scripts', 'install-runtime.cjs'), uv], {
      cwd: stage, action: 'install', timeoutMs: 15 * 60_000,
    });
    const { revision: tradingViewMcpRevision } = JSON.parse(
      fs.readFileSync(path.join(stage, 'tradingview-mcp', 'adapter-provenance.json'), 'utf8'),
    );

    const pluginTemplateDigests = appPackage?.trust === 'registry' ? Object.fromEntries(
      Object.entries(DOPAMINE_PROVIDER_FOLDERS).flatMap(([provider, folder]) => (
        DOPAMINE_PLUGIN_TEMPLATE_FILES.map((file) => [
          `${provider}/${file}`,
          dopamineTemplateDigest(readPluginFile(stage, path.join(stage, folder, 'dopamine-hyperliquid', file))),
        ])
      )),
    ) : undefined;

    phase(72, 'Stopping existing monitor and trading service');
    restoreService = await currentServiceDesired('install');
    await stopCurrentService('install');
    await stopCurrentMonitor('install');
    phase(78, 'Activating managed runtime');
    if (fs.existsSync(backup)) fs.rmSync(backup, { recursive: true, force: true });
    if (fs.existsSync(DOPAMINE_CURRENT_DIR)) fs.renameSync(DOPAMINE_CURRENT_DIR, backup);
    fs.renameSync(stage, DOPAMINE_CURRENT_DIR);
    activated = true;

    if (restoreService) {
      phase(82, 'Restarting supervised trading service');
      await startCurrentService('install');
    }

    phase(86, 'Installing provider plugins');
    const [codex, claude] = await Promise.all([
      installProvider('codex', findCodexBin(), DOPAMINE_CURRENT_DIR),
      installProvider('claude', findClaudeBin(), DOPAMINE_CURRENT_DIR),
    ]);
    const pkg = JSON.parse(fs.readFileSync(path.join(DOPAMINE_CURRENT_DIR, 'package.json'), 'utf8'));
    writeRecord({
      installed: true,
      version: typeof pkg.version === 'string' ? pkg.version : null,
      tradingViewMcpRevision,
      pluginTemplateDigests,
      source: source.id,
      installedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      providers: { codex, claude },
      lastError: null,
    });
    setInstalledFlag(true);
    if (fs.existsSync(backup)) fs.rmSync(backup, { recursive: true, force: true });
    phase(96, 'Installed TradingView MCP; service and monitor remain stopped');
    s.state = 'success';
    s.progress = 100;
    s.phase = 'Installed';
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (activated) {
      try {
        await stopCurrentService('install');
        fs.rmSync(DOPAMINE_CURRENT_DIR, { recursive: true, force: true });
        if (fs.existsSync(backup)) fs.renameSync(backup, DOPAMINE_CURRENT_DIR);
        if (restoreService) await startCurrentService('install');
      } catch {}
    }
    try { fs.rmSync(stage, { recursive: true, force: true }); } catch {}
    const record = getDopamineInstallRecord();
    writeRecord({ ...record, updatedAt: new Date().toISOString(), lastError: message });
    s.state = 'error';
    s.error = message;
    s.phase = 'Failed';
    appendInstallLog(DOPAMINE_HYPERLIQUID_PRODUCT_ID, 'install', `failed: ${safeLogText(message)}`);
  } finally {
    s.finishedAt = Date.now();
  }
}

async function uninstall(): Promise<void> {
  const s = store();
  try {
    phase(12, 'Stopping trading service');
    await stopCurrentService('uninstall');
    phase(18, 'Stopping read-only monitor');
    await stopCurrentMonitor('uninstall');
    phase(45, 'Removing provider plugins');
    await Promise.all([
      removeProvider('codex', findCodexBin()),
      removeProvider('claude', findClaudeBin()),
    ]);
    phase(75, 'Removing managed runtime');
    fs.rmSync(DOPAMINE_CURRENT_DIR, { recursive: true, force: true });
    fs.rmSync(DOPAMINE_EXECUTION_ENV_FILE, { force: true });
    const record = getDopamineInstallRecord();
    writeRecord({
      ...record,
      installed: false,
      version: null,
      tradingViewMcpRevision: null,
      updatedAt: new Date().toISOString(),
      providers: {
        codex: { state: 'removed', detail: 'Plugin removed' },
        claude: { state: 'removed', detail: 'Plugin removed' },
      },
      lastError: null,
    });
    setInstalledFlag(false);
    s.state = 'success';
    s.progress = 100;
    s.phase = 'Removed; public address preserved and signing key removed';
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    s.state = 'error';
    s.error = message;
    s.phase = 'Failed';
    appendInstallLog(DOPAMINE_HYPERLIQUID_PRODUCT_ID, 'uninstall', `failed: ${safeLogText(message)}`);
  } finally {
    s.finishedAt = Date.now();
  }
}

function start(op: DopamineOp, appPackage?: ResolvedAppPackage): { ok: boolean; error?: string; state: DopamineOpState } {
  const s = store();
  if (s.state === 'running') return { ok: true, state: 'running' };
  s.op = op;
  s.state = 'running';
  s.progress = 3;
  s.phase = 'Starting…';
  s.startedAt = Date.now();
  s.finishedAt = null;
  s.error = null;
  s.log = [];
  appendInstallLog(DOPAMINE_HYPERLIQUID_PRODUCT_ID, op, 'started');
  void (op === 'install' ? install(appPackage) : uninstall()).then(() => {
    if (store().state === 'success') appendInstallLog(DOPAMINE_HYPERLIQUID_PRODUCT_ID, op, 'succeeded');
  });
  return { ok: true, state: 'running' };
}

export function startDopamineInstall(appPackage?: ResolvedAppPackage) {
  return start('install', appPackage);
}

export function startDopamineUninstall() {
  return start('uninstall');
}

export function getDopamineOpStatus() {
  const s = store();
  return {
    op: s.op,
    state: s.state,
    progress: s.progress,
    phase: s.phase,
    startedAt: s.startedAt,
    finishedAt: s.finishedAt,
    error: s.error,
    log: s.log.slice(-50),
    install: getDopamineInstallRecord(),
  };
}
