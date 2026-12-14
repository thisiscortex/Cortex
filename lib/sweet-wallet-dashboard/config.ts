import crypto from 'node:crypto';
import fs from 'node:fs';
import {
  SWEET_WALLET_DASHBOARD_AUTH_FILE,
  SWEET_WALLET_DASHBOARD_CONFIG_FILE,
  SWEET_WALLET_DASHBOARD_DIR,
  SWEET_WALLET_DASHBOARD_MCP_TOKEN_FILE,
  SWEET_WALLET_DASHBOARD_RENDERER_TOKEN_FILE,
} from '@/lib/paths';
import {
  ensurePrivateStateDirectory,
  writePrivateStateFile,
} from '@/lib/private-state';
import { readStoredAlchemyKey } from '@/lib/sweet-wallet-dashboard/alchemy-key';

export const DEFAULT_SWEET_GRAPHQL_ENDPOINT = 'https://a9f4-api-app.sweetwallet.app/graphql';

const ALCHEMY_EVM_NETWORKS: Record<string, string> = {
  '1': 'eth-mainnet',
  '10': 'opt-mainnet',
  '56': 'bnb-mainnet',
  '137': 'polygon-mainnet',
  '8453': 'base-mainnet',
  '42161': 'arb-mainnet',
  '43114': 'avax-mainnet',
};
const LEGACY_SOLANA_RPC_URL = 'https://api.mainnet-beta.solana.com';
const LEGACY_EVM_RPC_URLS: Record<string, string> = {
  '1': 'https://cloudflare-eth.com',
  '10': 'https://mainnet.optimism.io',
  '56': 'https://bsc-dataseed.binance.org',
  '137': 'https://polygon-rpc.com',
  '8453': 'https://mainnet.base.org',
  '42161': 'https://arb1.arbitrum.io/rpc',
  '43114': 'https://api.avax.network/ext/bc/C/rpc',
};
const RPC_CONFIG_FIELDS = new Set(['solanaRpcUrl', 'evmRpcUrls']);

export const SWEET_WALLET_APPS = ['sweet', 'sweet_donut', 'sweet_dopamine', 'sweet_make', 'sweet_hyper'] as const;
export type SweetWalletApp = typeof SWEET_WALLET_APPS[number];
const SWEET_WALLET_APP_SET = new Set<SweetWalletApp>(SWEET_WALLET_APPS);
export const SELECTABLE_SWEET_WALLET_APPS: readonly SweetWalletApp[] = ['sweet', 'sweet_donut', 'sweet_dopamine', 'sweet_make'];

export interface SweetWalletDashboardAccount {
  id: string;
  name: string;
  evmAddress?: string;
  solAddress?: string;
}

export interface SweetWalletDashboardSession {
  schemaVersion: 1;
  app: SweetWalletApp;
  accessToken: string;
  refreshToken: string;
  updatedAt: string;
}

export interface SweetWalletDashboardRpcConfig {
  schemaVersion: 2;
  solanaRpcUrl: string;
  evmRpcUrls: Record<string, string>;
  updatedAt: string;
}

export interface SweetWalletDashboardConfig {
  schemaVersion: 2;
  graphqlEndpoint: string;
  accessToken: string;
  refreshToken: string;
  app: SweetWalletApp;
  evmAddress: string;
  solAddress: string;
  solanaRpcUrl: string;
  evmRpcUrls: Record<string, string>;
  accounts: SweetWalletDashboardAccount[];
  updatedAt: string;
}

export interface RedactedSweetWalletDashboardConfig {
  configured: boolean;
  solanaRpcUrl: string;
  evmRpcUrls: Record<string, string>;
  managedRpc: {
    provider: 'Alchemy';
    solana: true;
    evmChainIds: string[];
    keyConfigured: boolean;
  };
  updatedAt: string | null;
  security: {
    readOnly: true;
    profitWalletSettingsWritable: true;
    claimsEnabled: false;
    privateKeysAccepted: false;
    managedRpcCredentialsExposed: false;
  };
}

function cleanString(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

export function normalizeSweetWalletApp(value: unknown, fallback?: SweetWalletApp): SweetWalletApp {
  const app = cleanString(value, 32);
  if (!app && fallback) return fallback;
  if (!SWEET_WALLET_APP_SET.has(app as SweetWalletApp)) throw new Error('Unsupported Sweet Wallet app identifier.');
  return app as SweetWalletApp;
}

function safeEndpoint(value: unknown): string {
  const raw = cleanString(value, 2_048);
  if (!raw) return '';
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error('RPC endpoints must be valid URLs.');
  }
  const loopback = ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(parsed.hostname);
  if (parsed.protocol !== 'https:' && !(loopback && parsed.protocol === 'http:')) {
    throw new Error('RPC endpoints must use HTTPS; HTTP is allowed only for loopback development.');
  }
  if (parsed.username || parsed.password || parsed.hash) {
    throw new Error('RPC endpoints cannot contain credentials or URL fragments.');
  }
  return parsed.toString();
}

function readPrivateJson(filePath: string, maxBytes = 256_000): Record<string, unknown> | null {
  try {
    const stat = fs.lstatSync(filePath);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > maxBytes) return null;
    const value = JSON.parse(fs.readFileSync(filePath, 'utf8')) as unknown;
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

function normalizeRpcMap(value: unknown): Record<string, string> {
  if (value === undefined || value === null) return {};
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error('EVM RPC overrides must be an object keyed by chain id.');
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length > 20) throw new Error('At most 20 EVM RPC endpoints can be configured.');
  const result: Record<string, string> = {};
  for (const [key, url] of entries) {
    if (!/^\d{1,10}$/.test(key)) throw new Error(`Invalid EVM chain id: ${key}`);
    const endpoint = safeEndpoint(url);
    if (endpoint) result[key] = endpoint;
  }
  return result;
}

function alchemyApiKey(): string {
  // No bundled fallback: the server environment wins, then the key the user
  // connected from their own Alchemy account.
  const configured = cleanString(process.env.CORTEX_SWEET_ALCHEMY_API_KEY, 256);
  if (configured && !/^[A-Za-z0-9_-]{16,256}$/.test(configured)) {
    throw new Error('CORTEX_SWEET_ALCHEMY_API_KEY is invalid.');
  }
  return configured || readStoredAlchemyKey();
}

function managedRpcUrls(): { solanaRpcUrl: string; evmRpcUrls: Record<string, string> } {
  const key = alchemyApiKey();
  if (!key) return { solanaRpcUrl: '', evmRpcUrls: {} };
  return {
    solanaRpcUrl: `https://solana-mainnet.g.alchemy.com/v2/${key}`,
    evmRpcUrls: Object.fromEntries(Object.entries(ALCHEMY_EVM_NETWORKS).map(([chainId, network]) => [
      chainId,
      `https://${network}.g.alchemy.com/v2/${key}`,
    ])),
  };
}

function writeSession(session: SweetWalletDashboardSession): void {
  writePrivateStateFile(SWEET_WALLET_DASHBOARD_AUTH_FILE, `${JSON.stringify(session, null, 2)}\n`);
}

function writeRpcConfig(config: SweetWalletDashboardRpcConfig): void {
  writePrivateStateFile(SWEET_WALLET_DASHBOARD_CONFIG_FILE, `${JSON.stringify(config, null, 2)}\n`);
}

function parseSession(value: Record<string, unknown> | null): SweetWalletDashboardSession | null {
  if (!value || value.schemaVersion !== 1) return null;
  const accessToken = cleanString(value.accessToken, 20_000);
  const refreshToken = cleanString(value.refreshToken, 20_000);
  if (!accessToken) return null;
  try {
    return {
      schemaVersion: 1,
      app: normalizeSweetWalletApp(value.app, 'sweet'),
      accessToken,
      refreshToken,
      updatedAt: cleanString(value.updatedAt, 64) || new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

function parseRpcConfig(value: Record<string, unknown> | null): SweetWalletDashboardRpcConfig | null {
  if (!value || value.schemaVersion !== 2) return null;
  try {
    return {
      schemaVersion: 2,
      solanaRpcUrl: safeEndpoint(value.solanaRpcUrl),
      evmRpcUrls: normalizeRpcMap(value.evmRpcUrls),
      updatedAt: cleanString(value.updatedAt, 64) || new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

function sameEndpoint(left: unknown, right: string): boolean {
  try {
    return safeEndpoint(left) === safeEndpoint(right);
  } catch {
    return false;
  }
}

function migrateLegacyConfig(): void {
  const legacy = readPrivateJson(SWEET_WALLET_DASHBOARD_CONFIG_FILE);
  if (!legacy || legacy.schemaVersion !== 1) return;
  if (!readPrivateJson(SWEET_WALLET_DASHBOARD_AUTH_FILE)) {
    const accessToken = cleanString(legacy.accessToken, 20_000);
    if (accessToken) {
      writeSession({
        schemaVersion: 1,
        app: normalizeSweetWalletApp(legacy.app, 'sweet'),
        accessToken,
        refreshToken: cleanString(legacy.refreshToken, 20_000),
        updatedAt: cleanString(legacy.updatedAt, 64) || new Date().toISOString(),
      });
    }
  }
  const solanaRpcUrl = legacy.solanaRpcUrl && !sameEndpoint(legacy.solanaRpcUrl, LEGACY_SOLANA_RPC_URL)
    ? safeEndpoint(legacy.solanaRpcUrl)
    : '';
  const evmRpcUrls: Record<string, string> = {};
  const legacyRpcMap = legacy.evmRpcUrls && typeof legacy.evmRpcUrls === 'object' && !Array.isArray(legacy.evmRpcUrls)
    ? legacy.evmRpcUrls as Record<string, unknown>
    : {};
  for (const [chainId, endpoint] of Object.entries(normalizeRpcMap(legacyRpcMap))) {
    if (!LEGACY_EVM_RPC_URLS[chainId] || !sameEndpoint(endpoint, LEGACY_EVM_RPC_URLS[chainId])) {
      evmRpcUrls[chainId] = endpoint;
    }
  }
  writeRpcConfig({
    schemaVersion: 2,
    solanaRpcUrl,
    evmRpcUrls,
    updatedAt: new Date().toISOString(),
  });
}

export function loadSweetWalletDashboardSession(): SweetWalletDashboardSession | null {
  migrateLegacyConfig();
  return parseSession(readPrivateJson(SWEET_WALLET_DASHBOARD_AUTH_FILE, 64_000));
}

export function saveSweetWalletDashboardSession(input: {
  app?: unknown;
  accessToken: unknown;
  refreshToken?: unknown;
}): SweetWalletDashboardSession {
  const accessToken = cleanString(input.accessToken, 20_000);
  const refreshToken = cleanString(input.refreshToken, 20_000);
  if (!accessToken) throw new Error('Sweet returned an invalid access token.');
  const session: SweetWalletDashboardSession = {
    schemaVersion: 1,
    app: normalizeSweetWalletApp(input.app, 'sweet'),
    accessToken,
    refreshToken,
    updatedAt: new Date().toISOString(),
  };
  writeSession(session);
  return session;
}

export function clearSweetWalletDashboardSession(): void {
  fs.rmSync(SWEET_WALLET_DASHBOARD_AUTH_FILE, { force: true });
}

export function loadSweetWalletDashboardRpcConfig(): SweetWalletDashboardRpcConfig | null {
  migrateLegacyConfig();
  return parseRpcConfig(readPrivateJson(SWEET_WALLET_DASHBOARD_CONFIG_FILE));
}

export function normalizeSweetWalletDashboardRpcConfig(
  input: Record<string, unknown>,
  previous: SweetWalletDashboardRpcConfig | null = loadSweetWalletDashboardRpcConfig(),
): SweetWalletDashboardRpcConfig {
  for (const key of Object.keys(input)) {
    if (!RPC_CONFIG_FIELDS.has(key)) throw new Error(`Configuration field is not supported: ${key}`);
  }
  return {
    schemaVersion: 2,
    solanaRpcUrl: input.solanaRpcUrl === undefined ? previous?.solanaRpcUrl || '' : safeEndpoint(input.solanaRpcUrl),
    evmRpcUrls: input.evmRpcUrls === undefined ? previous?.evmRpcUrls || {} : normalizeRpcMap(input.evmRpcUrls),
    updatedAt: new Date().toISOString(),
  };
}

export function saveSweetWalletDashboardRpcConfig(input: Record<string, unknown>): SweetWalletDashboardRpcConfig {
  const config = normalizeSweetWalletDashboardRpcConfig(input);
  writeRpcConfig(config);
  return config;
}

export function resetSweetWalletDashboardRpcConfig(): SweetWalletDashboardRpcConfig {
  const config: SweetWalletDashboardRpcConfig = {
    schemaVersion: 2,
    solanaRpcUrl: '',
    evmRpcUrls: {},
    updatedAt: new Date().toISOString(),
  };
  writeRpcConfig(config);
  return config;
}

export function loadSweetWalletDashboardConfig(): SweetWalletDashboardConfig {
  const session = loadSweetWalletDashboardSession();
  const rpc = loadSweetWalletDashboardRpcConfig();
  const managed = managedRpcUrls();
  return {
    schemaVersion: 2,
    graphqlEndpoint: DEFAULT_SWEET_GRAPHQL_ENDPOINT,
    accessToken: session?.accessToken || '',
    refreshToken: session?.refreshToken || '',
    app: session?.app || 'sweet',
    evmAddress: '',
    solAddress: '',
    solanaRpcUrl: rpc?.solanaRpcUrl || managed.solanaRpcUrl,
    evmRpcUrls: { ...managed.evmRpcUrls, ...(rpc?.evmRpcUrls || {}) },
    accounts: [],
    updatedAt: rpc?.updatedAt || session?.updatedAt || new Date(0).toISOString(),
  };
}

export function redactSweetWalletDashboardConfig(): RedactedSweetWalletDashboardConfig {
  const session = loadSweetWalletDashboardSession();
  const rpc = loadSweetWalletDashboardRpcConfig();
  return {
    configured: !!session?.accessToken,
    solanaRpcUrl: rpc?.solanaRpcUrl || '',
    evmRpcUrls: { ...(rpc?.evmRpcUrls || {}) },
    managedRpc: {
      provider: 'Alchemy',
      solana: true,
      evmChainIds: Object.keys(ALCHEMY_EVM_NETWORKS),
      keyConfigured: !!(process.env.CORTEX_SWEET_ALCHEMY_API_KEY?.trim() || readStoredAlchemyKey()),
    },
    updatedAt: rpc?.updatedAt || null,
    security: {
      readOnly: true,
      profitWalletSettingsWritable: true,
      claimsEnabled: false,
      privateKeysAccepted: false,
      managedRpcCredentialsExposed: false,
    },
  };
}

export function removeSweetWalletDashboardState(): void {
  fs.rmSync(SWEET_WALLET_DASHBOARD_DIR, { recursive: true, force: true });
}

export function sweetWalletDashboardMcpToken(): string {
  ensurePrivateStateDirectory(SWEET_WALLET_DASHBOARD_DIR);
  try {
    const token = fs.readFileSync(SWEET_WALLET_DASHBOARD_MCP_TOKEN_FILE, 'utf8').trim();
    if (/^[a-f0-9]{64}$/.test(token)) return token;
  } catch {
    // Mint below.
  }
  const token = crypto.randomBytes(32).toString('hex');
  writePrivateStateFile(SWEET_WALLET_DASHBOARD_MCP_TOKEN_FILE, `${token}\n`);
  return token;
}

export function sweetWalletDashboardRendererToken(): string {
  ensurePrivateStateDirectory(SWEET_WALLET_DASHBOARD_DIR);
  try {
    const token = fs.readFileSync(SWEET_WALLET_DASHBOARD_RENDERER_TOKEN_FILE, 'utf8').trim();
    if (/^[a-f0-9]{64}$/.test(token)) return token;
  } catch {
    // Mint below.
  }
  const token = crypto.randomBytes(32).toString('hex');
  writePrivateStateFile(SWEET_WALLET_DASHBOARD_RENDERER_TOKEN_FILE, `${token}\n`);
  return token;
}
