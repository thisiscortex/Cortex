import crypto from 'crypto';
import fs from 'fs';
import net from 'net';
import path from 'path';
import { COMP_CRM_CONFIG_BACKUP_FILE, COMP_CRM_CONFIG_FILE, COMP_CRM_ROOT } from '@/lib/paths';
import type { EngineKind, ReasoningLevel } from '@/lib/engines/types';
import { loadSettings } from '@/lib/settings';
import { COMP_CRM_PRODUCT_ID } from '@/lib/appstore';
import {
  COMP_CRM_DEFAULT_MODEL_PROVIDER,
  COMP_CRM_MODEL_PROVIDERS,
  type CompCrmModelProvider,
} from './model-defaults';
import { managedAppServicePorts } from '@/lib/appstore/port-leases';

export { COMP_CRM_MODEL_PROVIDERS, type CompCrmModelProvider } from './model-defaults';

export const COMP_CRM_UPSTREAM_REPOSITORY = 'https://github.com/trycompai/crm.git';
export const COMP_CRM_UPSTREAM_COMMIT = 'd585dc3b1b3b1cc6d991efebf81311b8538644f2';
export const COMP_CRM_PURGE_CONFIRMATION = 'PURGE COMP AI CRM DATA';
export const COMP_CRM_DISCLOSURE_VERSION = 1;

export interface CompCrmPorts {
  app: number;
  api: number;
  agent: number;
  postgres: number;
}

export interface CompCrmConfig {
  version: 1;
  ports: CompCrmPorts;
  allowedSignIn: string;
  googleClientId: string;
  googleClientSecret: string;
  microsoftClientId: string;
  microsoftClientSecret: string;
  microsoftTenantId: string;
  betterAuthSecret: string;
  postgresPassword: string;
  agentBridgeSecret: string;
  cortexBridgeSecret: string;
  cortexLlmToken: string;
  provider: CompCrmModelProvider;
  model: string;
  reasoning: ReasoningLevel;
  contextWindowTokens: number;
  modelTestedAt: string | null;
  modelTestedModelId: string | null;
  disclosureAcceptedAt: string | null;
  disclosureVersion: number;
}

export interface CompCrmSecretView {
  configured: boolean;
  suffix: string;
}

export interface CompCrmConfigView {
  installed: boolean;
  supported: boolean;
  ports: CompCrmPorts;
  allowedSignIn: string;
  googleClientId: string;
  googleClientSecret: CompCrmSecretView;
  microsoftClientId: string;
  microsoftClientSecret: CompCrmSecretView;
  microsoftTenantId: string;
  provider: CompCrmModelProvider;
  model: string;
  reasoning: ReasoningLevel;
  contextWindowTokens: number;
  modelConfigured: boolean;
  modelTestedAt: string | null;
  modelTestReady: boolean;
  disclosureAcceptedAt: string | null;
  disclosureVersion: number;
  oauthReady: boolean;
  modelReady: boolean;
}

// Stable public contract names used by routes and future product adapters.
export type CrmConfig = CompCrmConfig;
export type CrmConfigView = CompCrmConfigView;

function defaultPorts(): CompCrmPorts {
  return managedAppServicePorts(COMP_CRM_PRODUCT_ID, ['app', 'api', 'agent', 'postgres']);
}

function secret(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

function defaults(): CompCrmConfig {
  return {
    version: 1,
    ports: defaultPorts(),
    allowedSignIn: '',
    googleClientId: '',
    googleClientSecret: '',
    microsoftClientId: '',
    microsoftClientSecret: '',
    microsoftTenantId: 'common',
    betterAuthSecret: secret(48),
    postgresPassword: secret(32),
    agentBridgeSecret: secret(48),
    cortexBridgeSecret: secret(48),
    cortexLlmToken: secret(48),
    provider: COMP_CRM_DEFAULT_MODEL_PROVIDER,
    model: '',
    reasoning: 'medium',
    contextWindowTokens: 200_000,
    modelTestedAt: null,
    modelTestedModelId: null,
    disclosureAcceptedAt: null,
    disclosureVersion: 0,
  };
}

function normalizePort(value: unknown, fallback: number): number {
  const port = Number(value);
  return Number.isInteger(port) && port >= 1024 && port <= 65_535 ? port : fallback;
}

function normalizeProvider(value: unknown): CompCrmModelProvider {
  return COMP_CRM_MODEL_PROVIDERS.includes(value as CompCrmModelProvider)
    ? value as CompCrmModelProvider
    : COMP_CRM_DEFAULT_MODEL_PROVIDER;
}

function normalizeReasoning(value: unknown): ReasoningLevel {
  return value === 'none' || value === 'low' || value === 'medium' || value === 'high'
    || value === 'xhigh' || value === 'max'
    ? value
    : 'medium';
}

function normalizeConfig(raw: unknown): CompCrmConfig {
  const fallback = defaults();
  const row = raw && typeof raw === 'object' ? raw as Record<string, any> : {};
  const ports = row.ports && typeof row.ports === 'object' ? row.ports : {};
  const disclosureAcceptedAt = typeof row.disclosureAcceptedAt === 'string'
    && Number.isFinite(Date.parse(row.disclosureAcceptedAt))
    ? new Date(row.disclosureAcceptedAt).toISOString()
    : null;
  const modelTestedAt = typeof row.modelTestedAt === 'string'
    && Number.isFinite(Date.parse(row.modelTestedAt))
    ? new Date(row.modelTestedAt).toISOString()
    : null;
  return {
    version: 1,
    ports: {
      app: normalizePort(ports.app, fallback.ports.app),
      api: normalizePort(ports.api, fallback.ports.api),
      agent: normalizePort(ports.agent, fallback.ports.agent),
      postgres: normalizePort(ports.postgres, fallback.ports.postgres),
    },
    allowedSignIn: typeof row.allowedSignIn === 'string' ? row.allowedSignIn.trim().slice(0, 2_000) : '',
    googleClientId: typeof row.googleClientId === 'string' ? row.googleClientId.trim().slice(0, 2_000) : '',
    googleClientSecret: typeof row.googleClientSecret === 'string' ? row.googleClientSecret.trim() : '',
    microsoftClientId: typeof row.microsoftClientId === 'string' ? row.microsoftClientId.trim().slice(0, 2_000) : '',
    microsoftClientSecret: typeof row.microsoftClientSecret === 'string' ? row.microsoftClientSecret.trim() : '',
    microsoftTenantId: typeof row.microsoftTenantId === 'string' && row.microsoftTenantId.trim()
      ? row.microsoftTenantId.trim().slice(0, 200)
      : 'common',
    betterAuthSecret: typeof row.betterAuthSecret === 'string' && row.betterAuthSecret ? row.betterAuthSecret : fallback.betterAuthSecret,
    postgresPassword: typeof row.postgresPassword === 'string' && row.postgresPassword ? row.postgresPassword : fallback.postgresPassword,
    agentBridgeSecret: typeof row.agentBridgeSecret === 'string' && row.agentBridgeSecret ? row.agentBridgeSecret : fallback.agentBridgeSecret,
    cortexBridgeSecret: typeof row.cortexBridgeSecret === 'string' && row.cortexBridgeSecret ? row.cortexBridgeSecret : fallback.cortexBridgeSecret,
    cortexLlmToken: typeof row.cortexLlmToken === 'string' && row.cortexLlmToken ? row.cortexLlmToken : fallback.cortexLlmToken,
    provider: normalizeProvider(row.provider),
    model: typeof row.model === 'string' ? row.model.trim().slice(0, 300) : '',
    reasoning: normalizeReasoning(row.reasoning),
    contextWindowTokens: Number.isInteger(row.contextWindowTokens)
      ? Math.max(16_000, Math.min(2_000_000, row.contextWindowTokens))
      : fallback.contextWindowTokens,
    modelTestedAt,
    modelTestedModelId: modelTestedAt && typeof row.modelTestedModelId === 'string'
      && row.modelTestedModelId.startsWith('cortex-crm/') && row.modelTestedModelId.length <= 1_000
      ? row.modelTestedModelId
      : null,
    disclosureAcceptedAt,
    disclosureVersion: disclosureAcceptedAt && row.disclosureVersion === COMP_CRM_DISCLOSURE_VERSION
      ? COMP_CRM_DISCLOSURE_VERSION
      : 0,
  };
}

function atomicWrite(file: string, contents: string): void {
  const tmp = path.join(COMP_CRM_ROOT, `.${path.basename(file)}-${process.pid}-${Date.now()}.tmp`);
  fs.writeFileSync(tmp, contents, { mode: 0o600 });
  fs.renameSync(tmp, file);
  try { fs.chmodSync(file, 0o600); } catch {}
}

function writeConfig(config: CompCrmConfig): void {
  fs.mkdirSync(COMP_CRM_ROOT, { recursive: true, mode: 0o700 });
  const contents = `${JSON.stringify(config, null, 2)}\n`;
  atomicWrite(COMP_CRM_CONFIG_FILE, contents);
  atomicWrite(COMP_CRM_CONFIG_BACKUP_FILE, contents);
}

function preserveCorruptConfig(file: string): string | null {
  if (!fs.existsSync(file)) return null;
  const preserved = path.join(COMP_CRM_ROOT, `${path.basename(file)}.corrupt-${Date.now()}`);
  fs.renameSync(file, preserved);
  return preserved;
}

export function loadCompCrmConfig(): CompCrmConfig {
  if (!fs.existsSync(COMP_CRM_CONFIG_FILE)) {
    const config = defaults();
    writeConfig(config);
    return config;
  }
  try {
    const config = normalizeConfig(JSON.parse(fs.readFileSync(COMP_CRM_CONFIG_FILE, 'utf8')));
    if (!fs.existsSync(COMP_CRM_CONFIG_BACKUP_FILE)) {
      fs.mkdirSync(COMP_CRM_ROOT, { recursive: true, mode: 0o700 });
      atomicWrite(COMP_CRM_CONFIG_BACKUP_FILE, `${JSON.stringify(config, null, 2)}\n`);
    }
    return config;
  } catch (primaryCause) {
    const preserved = preserveCorruptConfig(COMP_CRM_CONFIG_FILE);
    try {
      const recovered = normalizeConfig(JSON.parse(fs.readFileSync(COMP_CRM_CONFIG_BACKUP_FILE, 'utf8')));
      writeConfig(recovered);
      return recovered;
    } catch {
      preserveCorruptConfig(COMP_CRM_CONFIG_BACKUP_FILE);
      throw new Error(`CRM configuration is unreadable and was preserved at ${preserved || COMP_CRM_ROOT}. Restore it before continuing.`, { cause: primaryCause });
    }
  }
}

function secretView(value: string): CompCrmSecretView {
  return { configured: value.length > 0, suffix: value ? value.slice(-4) : '' };
}

export function compCrmInstalled(): boolean {
  return loadSettings().installedProducts[COMP_CRM_PRODUCT_ID] === true;
}

export function getCompCrmConfigView(): CompCrmConfigView {
  const config = loadCompCrmConfig();
  const googleReady = !!config.googleClientId && !!config.googleClientSecret;
  const microsoftReady = !!config.microsoftClientId && !!config.microsoftClientSecret;
  const modelConfigured = !!config.model;
  const modelTestReady = modelConfigured && config.modelTestedModelId === compCrmModelId(config);
  return {
    installed: compCrmInstalled(),
    supported: process.platform === 'darwin',
    ports: config.ports,
    allowedSignIn: config.allowedSignIn,
    googleClientId: config.googleClientId,
    googleClientSecret: secretView(config.googleClientSecret),
    microsoftClientId: config.microsoftClientId,
    microsoftClientSecret: secretView(config.microsoftClientSecret),
    microsoftTenantId: config.microsoftTenantId,
    provider: config.provider,
    model: config.model,
    reasoning: config.reasoning,
    contextWindowTokens: config.contextWindowTokens,
    modelConfigured,
    modelTestedAt: modelTestReady ? config.modelTestedAt : null,
    modelTestReady,
    disclosureAcceptedAt: config.disclosureAcceptedAt,
    disclosureVersion: config.disclosureVersion,
    oauthReady: !!config.allowedSignIn && (googleReady || microsoftReady),
    modelReady: modelTestReady
      && !!config.disclosureAcceptedAt
      && config.disclosureVersion === COMP_CRM_DISCLOSURE_VERSION,
  };
}

export function saveCompCrmConfig(input: unknown): CompCrmConfigView {
  const current = loadCompCrmConfig();
  const row = input && typeof input === 'object' ? input as Record<string, any> : {};
  const ports = row.ports && typeof row.ports === 'object' ? row.ports : {};
  for (const key of ['googleClientSecret', 'microsoftClientSecret'] as const) {
    if (typeof row[key] === 'string' && row[key].length > 16_384) throw new Error(`${key} is too large.`);
  }
  for (const [name, value] of Object.entries(ports)) {
    if (!['app', 'api', 'agent', 'postgres'].includes(name)
      || !Number.isInteger(Number(value)) || Number(value) < 1024 || Number(value) > 65_535) {
      throw new Error(`CRM ${name} port must be an integer from 1024 to 65535.`);
    }
  }
  const next: CompCrmConfig = normalizeConfig({
    ...current,
    allowedSignIn: row.allowedSignIn === undefined ? current.allowedSignIn : row.allowedSignIn,
    googleClientId: row.googleClientId === undefined ? current.googleClientId : row.googleClientId,
    googleClientSecret: row.clearGoogleClientSecret === true
      ? ''
      : typeof row.googleClientSecret === 'string' && row.googleClientSecret.trim()
        ? row.googleClientSecret
        : current.googleClientSecret,
    microsoftClientId: row.microsoftClientId === undefined ? current.microsoftClientId : row.microsoftClientId,
    microsoftClientSecret: row.clearMicrosoftClientSecret === true
      ? ''
      : typeof row.microsoftClientSecret === 'string' && row.microsoftClientSecret.trim()
        ? row.microsoftClientSecret
        : current.microsoftClientSecret,
    microsoftTenantId: row.microsoftTenantId === undefined ? current.microsoftTenantId : row.microsoftTenantId,
    provider: row.provider === undefined ? current.provider : row.provider,
    model: row.model === undefined ? current.model : row.model,
    reasoning: row.reasoning === undefined ? current.reasoning : row.reasoning,
    contextWindowTokens: row.contextWindowTokens === undefined ? current.contextWindowTokens : row.contextWindowTokens,
    ports: {
      app: ports.app === undefined ? current.ports.app : ports.app,
      api: ports.api === undefined ? current.ports.api : ports.api,
      agent: ports.agent === undefined ? current.ports.agent : ports.agent,
      postgres: ports.postgres === undefined ? current.ports.postgres : ports.postgres,
    },
    disclosureAcceptedAt: row.acceptDisclosure === true
      && current.disclosureVersion !== COMP_CRM_DISCLOSURE_VERSION
      ? new Date().toISOString()
      : current.disclosureAcceptedAt,
    disclosureVersion: row.acceptDisclosure === true
      ? COMP_CRM_DISCLOSURE_VERSION
      : current.disclosureVersion,
  });
  const distinctPorts = new Set(Object.values(next.ports));
  if (distinctPorts.size !== 4) throw new Error('CRM app, API, agent, and Postgres ports must be different.');
  writeConfig(next);
  return getCompCrmConfigView();
}

export function markCompCrmModelTested(expectedModelId: string): CompCrmConfigView {
  const current = loadCompCrmConfig();
  if (!current.model) throw new Error('Choose a CRM model before testing it.');
  if (compCrmModelId(current) !== expectedModelId) {
    throw new Error('The CRM model selection changed while it was being tested. Test the current selection again.');
  }
  writeConfig({
    ...current,
    modelTestedAt: new Date().toISOString(),
    modelTestedModelId: expectedModelId,
  });
  return getCompCrmConfigView();
}

export function compCrmOpenUrl(config = loadCompCrmConfig()): string {
  return `http://localhost:${config.ports.app}`;
}

export function compCrmApiUrl(config = loadCompCrmConfig()): string {
  return `http://127.0.0.1:${config.ports.api}`;
}

export function compCrmAgentUrl(config = loadCompCrmConfig()): string {
  return `http://127.0.0.1:${config.ports.agent}`;
}

export async function isTcpPortAvailable(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.unref();
    server.once('error', () => resolve(false));
    server.listen({ host: '127.0.0.1', port }, () => server.close(() => resolve(true)));
  });
}

export function isCompCrmProvider(provider: EngineKind): provider is CompCrmModelProvider {
  return COMP_CRM_MODEL_PROVIDERS.includes(provider as CompCrmModelProvider);
}

export interface CompCrmModelSelection {
  version: 1;
  provider: CompCrmModelProvider;
  model: string;
  reasoning: ReasoningLevel;
  contextWindowTokens: number;
}

export function compCrmModelId(
  config: Pick<CompCrmConfig, 'provider' | 'model' | 'reasoning' | 'contextWindowTokens' | 'cortexLlmToken'> = loadCompCrmConfig(),
): string {
  const selection: CompCrmModelSelection = {
    version: 1,
    provider: config.provider,
    model: config.model,
    reasoning: config.reasoning,
    contextWindowTokens: config.contextWindowTokens,
  };
  const payload = Buffer.from(JSON.stringify(selection)).toString('base64url');
  const signature = crypto.createHmac('sha256', config.cortexLlmToken).update(payload).digest('hex');
  return `cortex-crm/${payload}.${signature}`;
}

export function parseCompCrmModelId(value: unknown, signingSecret = loadCompCrmConfig().cortexLlmToken): CompCrmModelSelection | null {
  if (typeof value !== 'string' || !value.startsWith('cortex-crm/')) return null;
  try {
    const encoded = value.slice('cortex-crm/'.length);
    const [payload, signature, extra] = encoded.split('.');
    if (!payload || !/^[a-f0-9]{64}$/.test(signature || '') || extra !== undefined) return null;
    const expected = crypto.createHmac('sha256', signingSecret).update(payload).digest('hex');
    const actualBytes = Buffer.from(signature, 'hex');
    const expectedBytes = Buffer.from(expected, 'hex');
    if (actualBytes.length !== expectedBytes.length || !crypto.timingSafeEqual(actualBytes, expectedBytes)) return null;
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (parsed?.version !== 1 || !isCompCrmProvider(parsed.provider)) return null;
    if (typeof parsed.model !== 'string' || !parsed.model || parsed.model.length > 300) return null;
    const reasoning = normalizeReasoning(parsed.reasoning);
    if (reasoning !== parsed.reasoning) return null;
    if (!Number.isInteger(parsed.contextWindowTokens)
      || parsed.contextWindowTokens < 16_000 || parsed.contextWindowTokens > 2_000_000) return null;
    return {
      version: 1,
      provider: parsed.provider,
      model: parsed.model,
      reasoning,
      contextWindowTokens: parsed.contextWindowTokens,
    };
  } catch {
    return null;
  }
}
