/**
 * Disk-only install evidence. Keep this module's imports light: the App Store
 * projection loads it with a synchronous require(), and anything that reaches
 * `ws` or `tar` becomes an async module in the Turbopack build, where require()
 * returns a Promise and every installed app reads as not installed.
 */
import fs from 'fs';
import path from 'path';
import { DOPAMINE_CURRENT_DIR, DOPAMINE_INSTALL_STATE_FILE } from './paths';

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

function defaultRecord(): DopamineInstallRecord {
  return {
    installed: false,
    version: null,
    tradingViewMcpRevision: null,
    source: 'unknown',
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

export function dopamineRuntimeInstalled(): boolean {
  return monitorRuntimeAvailable()
    && serviceRuntimeAvailable()
    && fs.existsSync(path.join(DOPAMINE_CURRENT_DIR, 'strategies', 'hl_bot', 'STRATEGY.md'))
    && tradingViewMcpInstalled();
}

export function monitorRuntimeAvailable(): boolean {
  return fs.existsSync(path.join(DOPAMINE_CURRENT_DIR, 'package.json'))
    && fs.existsSync(path.join(DOPAMINE_CURRENT_DIR, 'scripts', 'monitor.js'));
}

export function tradingViewAdapterInstalled(): boolean {
  return fs.existsSync(path.join(DOPAMINE_CURRENT_DIR, 'tradingview-mcp', 'adapter-provenance.json'));
}

export function tradingViewMcpInstalled(): boolean {
  const root = path.join(DOPAMINE_CURRENT_DIR, 'tradingview-mcp');
  const dependency = tradingViewAdapterInstalled()
    ? process.platform === 'win32' ? ['.venv', 'Scripts', 'python.exe'] : ['.venv', 'bin', 'python']
    : ['node_modules', '@modelcontextprotocol', 'sdk', 'package.json'];
  return fs.existsSync(path.join(root, 'src', 'server.js'))
    && fs.existsSync(path.join(root, 'src', 'cli', 'index.js'))
    && fs.existsSync(path.join(root, ...dependency));
}

export function serviceRuntimeAvailable(): boolean {
  return fs.existsSync(path.join(DOPAMINE_CURRENT_DIR, 'scripts', 'service.js'))
    && fs.existsSync(path.join(DOPAMINE_CURRENT_DIR, 'scripts', 'service-manager.js'))
    && fs.existsSync(path.join(DOPAMINE_CURRENT_DIR, 'scripts', 'service-supervisor.js'));
}
