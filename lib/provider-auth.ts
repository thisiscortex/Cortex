import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { findNodeBin, PROVIDER_AUTH_DIR, SCRIPTS_DIR } from '@/lib/paths';
import { ensurePrivateStateDirectory, writePrivateStateFile } from '@/lib/private-state';

export const PROVIDER_AUTH_INTENT_HEADER = 'x-cortex-provider-auth';
export const PROVIDER_AUTH_INTENT_VALUE = '1';
export const PROVIDER_AUTH_PROVIDERS = ['claude', 'codex'] as const;
export const PROVIDER_API_KEY_INVALID_CODE = 'PROVIDER_API_KEY_INVALID';

export type ProviderAuthProvider = typeof PROVIDER_AUTH_PROVIDERS[number];
export type ProviderAuthMode = 'subscription' | 'api_key';
export type ProviderAuthSource = 'cortex' | 'environment' | 'provider';

interface ProviderAuthConfigV1 {
  version: 1;
  mode: ProviderAuthMode;
  apiKey?: string;
  revision: string;
  lastSuccessfulUseAt?: string;
}

export interface ProviderAuthStatus {
  provider: ProviderAuthProvider;
  mode: ProviderAuthMode;
  configured: boolean;
  source: ProviderAuthSource;
  editable: boolean;
  suffix: string;
  lastSuccessfulUseAt?: string;
}

export interface ActiveProviderApiKey {
  apiKey: string;
  revision: string;
}

export function providerApiKeyInvalidPayload(provider: ProviderAuthProvider, message?: string) {
  const label = provider === 'claude' ? 'Claude' : 'Codex';
  return {
    error: message || `${label} did not accept the saved API key. Replace it in Settings, then try again.`,
    code: PROVIDER_API_KEY_INVALID_CODE,
    provider: `${provider}_api_key`,
  };
}

const MAX_API_KEY_CHARS = 4096;
const MAX_CONFIG_BYTES = 16 * 1024;

export class ProviderAuthValidationError extends Error {}

export function isProviderAuthProvider(value: unknown): value is ProviderAuthProvider {
  return typeof value === 'string' && (PROVIDER_AUTH_PROVIDERS as readonly string[]).includes(value);
}

export function providerAuthConfigFile(provider: ProviderAuthProvider): string {
  return path.join(PROVIDER_AUTH_DIR, `${provider}.json`);
}

export function readProviderAuthStatus(provider: ProviderAuthProvider): ProviderAuthStatus {
  const environment = environmentCredential(provider);
  const config = readConfig(provider);
  if (environment) {
    return {
      provider,
      mode: 'api_key',
      configured: true,
      source: 'environment',
      editable: false,
      suffix: environment.slice(-4),
    };
  }
  const configured = !!config?.apiKey;
  return {
    provider,
    mode: config?.mode ?? 'subscription',
    configured,
    source: configured ? 'cortex' : 'provider',
    editable: true,
    suffix: config?.apiKey?.slice(-4) ?? '',
    ...(config?.lastSuccessfulUseAt ? { lastSuccessfulUseAt: config.lastSuccessfulUseAt } : {}),
  };
}

export function saveProviderApiKey(provider: ProviderAuthProvider, value: unknown): ProviderAuthStatus {
  assertEditable(provider);
  const apiKey = validateApiKey(value);
  writeConfig(provider, {
    version: 1,
    mode: 'api_key',
    apiKey,
    revision: crypto.randomUUID(),
  });
  return readProviderAuthStatus(provider);
}

export function setProviderAuthMode(provider: ProviderAuthProvider, mode: unknown): ProviderAuthStatus {
  assertEditable(provider);
  if (mode !== 'subscription' && mode !== 'api_key') {
    throw new ProviderAuthValidationError('mode must be subscription or api_key');
  }
  const current = readConfig(provider);
  if (mode === 'api_key' && !current?.apiKey) {
    throw new ProviderAuthValidationError(`Add a ${provider === 'claude' ? 'Claude' : 'Codex'} API key first.`);
  }
  writeConfig(provider, {
    version: 1,
    mode,
    ...(current?.apiKey ? { apiKey: current.apiKey } : {}),
    revision: crypto.randomUUID(),
    ...(current?.lastSuccessfulUseAt ? { lastSuccessfulUseAt: current.lastSuccessfulUseAt } : {}),
  });
  return readProviderAuthStatus(provider);
}

export function deleteProviderApiKey(provider: ProviderAuthProvider): ProviderAuthStatus {
  assertEditable(provider);
  const file = providerAuthConfigFile(provider);
  try {
    const entry = fs.lstatSync(file);
    if (entry.isSymbolicLink() || !entry.isFile()) throw new Error(`${path.basename(file)} is not a regular private file`);
    fs.unlinkSync(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  return readProviderAuthStatus(provider);
}

export function activeProviderApiKey(provider: ProviderAuthProvider): ActiveProviderApiKey | null {
  if (environmentCredential(provider)) return null;
  const config = readConfig(provider);
  if (config?.mode !== 'api_key' || !config.apiKey) return null;
  return { apiKey: config.apiKey, revision: config.revision };
}

/** Merge Cortex's helper into an existing Claude --settings JSON value. */
export function withClaudeProviderAuthSettings(baseSettings = '{}'): string {
  const credential = activeProviderApiKey('claude');
  if (!credential) return baseSettings;
  let settings: Record<string, unknown>;
  try {
    const parsed = JSON.parse(baseSettings);
    settings = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    throw new Error('Claude runtime settings are not valid JSON');
  }
  const helper = path.join(SCRIPTS_DIR, 'provider-api-key-helper.mjs');
  settings.apiKeyHelper = [findNodeBin(), helper, providerAuthConfigFile('claude')]
    .map(quoteCommandToken)
    .join(' ');
  return JSON.stringify(settings);
}

function assertEditable(provider: ProviderAuthProvider): void {
  if (environmentCredential(provider)) {
    throw Object.assign(new ProviderAuthValidationError(
      `${provider === 'claude' ? 'Claude' : 'Codex'} authentication is managed by the environment that started Cortex.`,
    ), { status: 409 });
  }
}

function environmentCredential(provider: ProviderAuthProvider): string | null {
  const names = provider === 'claude'
    ? ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN']
    : ['CODEX_API_KEY'];
  for (const name of names) {
    const value = process.env[name];
    if (isValidApiKey(value)) return value.trim();
  }
  return null;
}

function readConfig(provider: ProviderAuthProvider): ProviderAuthConfigV1 | null {
  const file = providerAuthConfigFile(provider);
  let raw: string;
  try {
    const entry = fs.lstatSync(file);
    if (entry.isSymbolicLink() || !entry.isFile()) throw new Error(`${path.basename(file)} must be a regular private file`);
    if (entry.size > MAX_CONFIG_BYTES) throw new Error(`${path.basename(file)} is too large`);
    raw = fs.readFileSync(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
  let value: unknown;
  try { value = JSON.parse(raw); }
  catch { throw new Error(`${path.basename(file)} is not valid JSON`); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${path.basename(file)} is invalid`);
  const record = value as Record<string, unknown>;
  if (record.version !== 1 || (record.mode !== 'subscription' && record.mode !== 'api_key') || typeof record.revision !== 'string' || !record.revision) {
    throw new Error(`${path.basename(file)} has an unsupported format`);
  }
  if (record.apiKey !== undefined && !isValidApiKey(record.apiKey)) throw new Error(`${path.basename(file)} contains an invalid key`);
  return {
    version: 1,
    mode: record.mode,
    ...(typeof record.apiKey === 'string' ? { apiKey: record.apiKey.trim() } : {}),
    revision: record.revision,
    ...(typeof record.lastSuccessfulUseAt === 'string' && Number.isFinite(Date.parse(record.lastSuccessfulUseAt))
      ? { lastSuccessfulUseAt: record.lastSuccessfulUseAt }
      : {}),
  };
}

function writeConfig(provider: ProviderAuthProvider, config: ProviderAuthConfigV1): void {
  ensurePrivateStateDirectory(PROVIDER_AUTH_DIR);
  writePrivateStateFile(providerAuthConfigFile(provider), `${JSON.stringify(config, null, 2)}\n`);
}

function validateApiKey(value: unknown): string {
  if (!isValidApiKey(value)) throw new ProviderAuthValidationError('Paste one API key on a single line.');
  return value.trim();
}

function isValidApiKey(value: unknown): value is string {
  return typeof value === 'string'
    && value.trim().length > 0
    && value.trim().length <= MAX_API_KEY_CHARS
    && !/[\r\n\0]/.test(value);
}

function quoteCommandToken(value: string): string {
  if (/^[A-Za-z0-9_./:\\-]+$/.test(value)) return value;
  if (process.platform === 'win32') return `"${value.replace(/"/g, '\\"')}"`;
  return `'${value.replace(/'/g, `'\\''`)}'`;
}
