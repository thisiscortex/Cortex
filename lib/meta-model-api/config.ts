import { ACTIVE_PRODUCT_PROFILE } from '@/lib/product/profile';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { META_MODEL_API_CONFIG_FILE, META_MODEL_API_DIR } from '@/lib/paths';
import { metaAccessMode } from './access-mode';

const MAX_API_KEY_CHARS = 4096;
const CONFIG_VERSION = 1;

export type MetaApiKeySource = 'environment' | 'config' | 'none';

interface MetaModelApiConfigV1 {
  version: typeof CONFIG_VERSION;
  apiKey: string;
  lastValidatedAt?: string;
  lastValidatedModel?: string;
}

export interface MetaModelApiCredentialStatus {
  configured: boolean;
  source: MetaApiKeySource;
  lastValidatedAt?: string;
  lastValidatedModel?: string;
}

export interface MetaApiCredential {
  apiKey: string;
  source: Exclude<MetaApiKeySource, 'none'>;
  lastValidatedAt?: string;
  lastValidatedModel?: string;
}

/**
 * Meta is intentionally disabled unless explicitly enabled. This keeps an
 * unverified third-party harness path out of normal provider selection while
 * allowing the setup/status surface and hermetic verifier to be exercised.
 * A saved Muse Code subscription choice is that explicit opt-in: once a user
 * picks it, Meta stays on across restarts without the launch variable.
 */
export function metaModelApiFeatureEnabled(): boolean {
  return /^(1|true|yes)$/i.test(process.env.CORTEX_META_MODEL_API || '')
    || metaAccessMode() === 'subscription';
}

export function readMetaApiCredential(): MetaApiCredential | null {
  const environmentKey = environmentApiKey();
  if (environmentKey) return { apiKey: environmentKey, source: 'environment' };

  const config = readConfig();
  if (!config) return null;
  return {
    apiKey: config.apiKey,
    source: 'config',
    lastValidatedAt: config.lastValidatedAt,
    lastValidatedModel: config.lastValidatedModel,
  };
}

export function metaModelApiCredentialStatus(): MetaModelApiCredentialStatus {
  const credential = readMetaApiCredential();
  if (!credential) return { configured: false, source: 'none' };
  return {
    configured: true,
    source: credential.source,
    lastValidatedAt: credential.lastValidatedAt,
    lastValidatedModel: credential.lastValidatedModel,
  };
}

export function saveMetaApiKey(value: unknown): MetaModelApiCredentialStatus {
  if (environmentApiKey()) {
    throw Object.assign(new Error(`This Meta key was added when ${ACTIVE_PRODUCT_PROFILE.marketingName} started, so it cannot be changed here.`), { status: 409 });
  }
  const apiKey = validateApiKey(value);
  const config: MetaModelApiConfigV1 = { version: CONFIG_VERSION, apiKey };
  writeConfig(config);
  return metaModelApiCredentialStatus();
}

export function markMetaApiKeyValidated(model?: string): MetaModelApiCredentialStatus {
  if (environmentApiKey()) return metaModelApiCredentialStatus();
  const current = readConfig();
  if (!current) return { configured: false, source: 'none' };
  writeConfig({
    ...current,
    lastValidatedAt: new Date().toISOString(),
    ...(model ? { lastValidatedModel: normalizeModel(model) } : {}),
  });
  return metaModelApiCredentialStatus();
}

export function deleteStoredMetaApiKey(): void {
  if (environmentApiKey()) {
    throw Object.assign(new Error('This Meta key was added when Cortex started, so it cannot be removed here.'), { status: 409 });
  }
  try {
    fs.unlinkSync(META_MODEL_API_CONFIG_FILE);
  } catch (error: any) {
    if (error?.code !== 'ENOENT') throw error;
  }
}

export function metaApiSecretEnvKeys(): readonly string[] {
  return ['MODEL_API_KEY', 'META_API_KEY', 'CORTEX_META_MODEL_API_KEY'];
}

/** Remove host-owned Meta credentials before launching any provider process. */
export function scrubMetaApiSecrets<T extends Record<string, string | undefined>>(env: T): T {
  const blocked = new Set(metaApiSecretEnvKeys().map((key) => key.toUpperCase()));
  // Environment names are case-insensitive on Windows. Iterating the actual
  // keys also protects a mixed-case variable supplied by a parent process.
  for (const key of Object.keys(env)) {
    if (blocked.has(key.toUpperCase())) delete env[key];
  }
  return env;
}

function environmentApiKey(): string | null {
  for (const key of ['CORTEX_META_MODEL_API_KEY', 'MODEL_API_KEY', 'META_API_KEY']) {
    const value = process.env[key];
    if (isValidApiKey(value)) return value.trim();
  }
  return null;
}

function readConfig(): MetaModelApiConfigV1 | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(META_MODEL_API_CONFIG_FILE, 'utf8'));
  } catch (error: any) {
    if (error?.code === 'ENOENT') return null;
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const raw = parsed as Record<string, unknown>;
  if (raw.version !== CONFIG_VERSION || !isValidApiKey(raw.apiKey)) return null;
  return {
    version: CONFIG_VERSION,
    apiKey: raw.apiKey.trim(),
    ...(isIsoDate(raw.lastValidatedAt) ? { lastValidatedAt: raw.lastValidatedAt } : {}),
    ...(typeof raw.lastValidatedModel === 'string' && raw.lastValidatedModel.trim()
      ? { lastValidatedModel: normalizeModel(raw.lastValidatedModel) }
      : {}),
  };
}

function writeConfig(config: MetaModelApiConfigV1): void {
  fs.mkdirSync(META_MODEL_API_DIR, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(META_MODEL_API_DIR, 0o700); } catch { /* best effort on Windows */ }
  const temp = path.join(META_MODEL_API_DIR, `.config.${process.pid}.${crypto.randomUUID()}.tmp`);
  try {
    fs.writeFileSync(temp, `${JSON.stringify(config, null, 2)}\n`, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    try { fs.chmodSync(temp, 0o600); } catch { /* best effort on Windows */ }
    fs.renameSync(temp, META_MODEL_API_CONFIG_FILE);
    try { fs.chmodSync(META_MODEL_API_CONFIG_FILE, 0o600); } catch { /* best effort on Windows */ }
  } finally {
    try { fs.unlinkSync(temp); } catch { /* rename already consumed it */ }
  }
}

function validateApiKey(value: unknown): string {
  if (!isValidApiKey(value)) {
    throw Object.assign(new Error('Paste a Meta API key on one line, then try again.'), { status: 400 });
  }
  return value.trim();
}

function isValidApiKey(value: unknown): value is string {
  return typeof value === 'string'
    && value.trim().length > 0
    && value.trim().length <= MAX_API_KEY_CHARS
    && !/[\r\n\0]/.test(value);
}

function isIsoDate(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

function normalizeModel(value: string): string {
  return value.trim().slice(0, 256);
}
