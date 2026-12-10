import { execFile } from 'child_process';
import { createHash } from 'crypto';
import fs from 'fs';
import path from 'path';
import { isolatedProviderEnv } from './ai-trader-inference/process';
import { invalidateKimiCaches } from './kimi-store';
import {
  findKimiBin,
  KIMI_CLI_HOME,
  KIMI_CLI_PROBE_CWD,
  KIMI_CLI_SESSIONS_DIR,
} from './paths';
import {
  probeKimiAcpSession,
  type KimiAvailableModel,
} from './kimi-acp-runner';

const KIMI_INFO_CACHE_MS = 5 * 60 * 1000;
const KIMI_INFO_ERROR_CACHE_MS = 15 * 1000;
const KIMI_AUTH_CACHE_MS = 5 * 60 * 1000;
const KIMI_AUTH_ERROR_CACHE_MS = 15 * 1000;

export type KimiInfoResult = {
  ok: boolean;
  output: string;
  version?: string;
  installed: boolean;
  kind?: 'missing' | 'signed_out' | 'timeout' | 'error';
  durationMs: number;
};

let kimiInfoCache: { at: number; result: KimiInfoResult } | null = null;
let kimiInfoRequest: Promise<KimiInfoResult> | null = null;
export type KimiAuthStatus = {
  loggedIn: boolean;
  installed: boolean;
  version?: string;
  error?: string;
  purchaseRequired?: boolean;
};

let kimiAuthCache: { at: number; result: KimiAuthStatus } | null = null;
let kimiAuthRequest: Promise<KimiAuthStatus> | null = null;
let kimiModelsCache: { at: number; currentModelId?: string; models: KimiAvailableModel[] } | null = null;

export const KIMI_CLI_LOGIN_REQUIRED_CODE = 'KIMI_CLI_LOGIN_REQUIRED';
export const KIMI_CLI_NOT_INSTALLED_CODE = 'KIMI_CLI_NOT_INSTALLED';
export const KIMI_CLI_PURCHASE_REQUIRED_CODE = 'KIMI_CLI_PURCHASE_REQUIRED';
export const KIMI_CLI_LOGIN_REQUIRED_MESSAGE =
  'Kimi Code CLI is not signed in. Sign in to Kimi from Cortex, then try again.';
export const KIMI_CLI_PURCHASE_REQUIRED_MESSAGE =
  'Kimi Code requires an active paid plan. Purchase access first, then try again.';

export function kimiCliLoginRequiredPayload(message = KIMI_CLI_LOGIN_REQUIRED_MESSAGE) {
  return {
    error: message,
    code: KIMI_CLI_LOGIN_REQUIRED_CODE,
    loginCommand: 'kimi login',
  };
}

export function kimiCliPurchaseRequiredPayload(message = KIMI_CLI_PURCHASE_REQUIRED_MESSAGE) {
  return {
    error: message,
    code: KIMI_CLI_PURCHASE_REQUIRED_CODE,
    purchaseRequired: true,
  };
}

export function isKimiCliMissing(output: string): boolean {
  return /ENOENT|command not found|no such file|not found/i.test(output);
}

export function isKimiCliLoginRequiredError(value: unknown): boolean {
  if (!value) return false;
  if (typeof value === 'object' && (value as { code?: unknown }).code === KIMI_CLI_LOGIN_REQUIRED_CODE) return true;
  const text =
    typeof value === 'string'
      ? value
      : value instanceof Error
        ? `${value.message} ${String((value as Error & { cause?: unknown }).cause || '')}`
        : JSON.stringify(value);
  return /kimi/i.test(text) && /sign(?:ed)? in|log in|login|authenticate|auth required/i.test(text);
}

export function isKimiCliPurchaseRequiredError(value: unknown): boolean {
  if (!value) return false;
  if (typeof value === 'object') {
    const error = value as { code?: unknown; status?: unknown };
    if (error.code === KIMI_CLI_PURCHASE_REQUIRED_CODE || error.status === 402) return true;
  }
  const text =
    typeof value === 'string'
      ? value
      : value instanceof Error
        ? `${value.message} ${String((value as Error & { cause?: unknown }).cause || '')}`
        : JSON.stringify(value);
  return /\bpayment required\b/i.test(text) && (/\b402\b/.test(text) || /failed to get models/i.test(text));
}

export function inspectKimiInfo(force = false): Promise<KimiInfoResult> {
  const cacheMs = kimiInfoCache?.result.ok ? KIMI_INFO_CACHE_MS : KIMI_INFO_ERROR_CACHE_MS;
  if (!force && kimiInfoCache && Date.now() - kimiInfoCache.at < cacheMs) {
    return Promise.resolve(kimiInfoCache.result);
  }
  if (kimiInfoRequest) return kimiInfoRequest;

  const request = new Promise<KimiInfoResult>((resolve) => {
    const started = Date.now();
    execFile(findKimiBin(), ['info', '--json'], {
      encoding: 'utf8',
      timeout: 20_000,
      env: isolatedProviderEnv({ KIMI_CLI_NO_AUTO_UPDATE: '1' }),
    }, (error, stdout, stderr) => {
      const output = `${stdout || ''}\n${stderr || ''}\n${error?.message || ''}`.trim();
      let version: string | undefined;
      try {
        const parsed = JSON.parse(stdout || '{}') as { kimi_cli_version?: unknown };
        if (typeof parsed.kimi_cli_version === 'string' && parsed.kimi_cli_version.trim()) {
          version = parsed.kimi_cli_version.trim();
        }
      } catch {
        // Keep the raw output for diagnostics below.
      }
      const missing = isKimiCliMissing(output);
      const result: KimiInfoResult = {
        ok: !error && !!version,
        output,
        version,
        installed: !missing,
        kind: !error
          ? undefined
          : missing ? 'missing'
            : error.killed || error.code === 'ETIMEDOUT' || /timed?\s*out/i.test(output) ? 'timeout'
              : 'error',
        durationMs: Date.now() - started,
      };
      kimiInfoCache = { at: Date.now(), result };
      resolve(result);
    });
  }).finally(() => {
    if (kimiInfoRequest === request) kimiInfoRequest = null;
  });
  kimiInfoRequest = request;
  return request;
}

export function recordKimiAvailableModels(models: KimiAvailableModel[], currentModelId?: string): void {
  if (!Array.isArray(models) || !models.length) return;
  kimiModelsCache = { at: Date.now(), currentModelId, models };
  if (kimiAuthCache?.result.installed) {
    kimiAuthCache = {
      at: kimiAuthCache.at,
      result: { ...kimiAuthCache.result, loggedIn: true },
    };
  }
}

export async function listKimiCliModels(force = false): Promise<KimiAvailableModel[]> {
  const cached = kimiModelsCache;
  if (!force && cached && Date.now() - cached.at < KIMI_AUTH_CACHE_MS) return cached.models;
  const auth = await kimiAuthStatus(force);
  if (!auth.loggedIn) return [];
  return kimiModelsCache?.models || [];
}

/** A sign-out must not hide behind a cached "logged in" answer or model list. */
export function invalidateKimiAuthStatusCache(): void {
  kimiAuthCache = null;
  kimiModelsCache = null;
}

export async function kimiAuthStatus(force = false): Promise<KimiAuthStatus> {
  const cacheMs = kimiAuthCache?.result.loggedIn ? KIMI_AUTH_CACHE_MS : KIMI_AUTH_ERROR_CACHE_MS;
  if (!force && kimiAuthCache && Date.now() - kimiAuthCache.at < cacheMs) {
    return kimiAuthCache.result;
  }
  if (kimiAuthRequest) return kimiAuthRequest;

  const request = (async () => {
    const info = await inspectKimiInfo(force);
    if (!info.installed || isKimiCliMissing(info.output)) {
      return { loggedIn: false, installed: false, error: 'Kimi Code CLI is not installed.' };
    }
    if (!info.ok || !info.version) {
      return {
        loggedIn: false,
        installed: true,
        version: info.version,
        error: info.kind === 'timeout'
          ? 'Kimi Code CLI info probe timed out.'
          : info.output || 'Could not inspect Kimi Code CLI.',
      };
    }

    let probe: Awaited<ReturnType<typeof probeKimiAcpSession>>;
    try {
      probe = await probeKimiAcpSession({
        binPath: findKimiBin(),
        cwd: kimiProbeCwd(),
        env: isolatedProviderEnv({ KIMI_CLI_NO_AUTO_UPDATE: '1' }),
      });
    } catch (error) {
      if (isKimiCliPurchaseRequiredError(error)) {
        return {
          loggedIn: false,
          installed: true,
          version: info.version,
          error: KIMI_CLI_PURCHASE_REQUIRED_MESSAGE,
          purchaseRequired: true,
        };
      }
      throw error;
    }
    if (probe.authRequired) {
      cleanupKimiProbeSession(probe.sessionId);
      if (hasUsableKimiOAuthToken()) {
        return {
          loggedIn: false,
          installed: true,
          version: info.version,
          error: KIMI_CLI_PURCHASE_REQUIRED_MESSAGE,
          purchaseRequired: true,
        };
      }
      return {
        loggedIn: false,
        installed: true,
        version: info.version,
        error: KIMI_CLI_LOGIN_REQUIRED_MESSAGE,
      };
    }
    recordKimiAvailableModels(probe.availableModels, probe.currentModelId);
    cleanupKimiProbeSession(probe.sessionId);
    return { loggedIn: true, installed: true, version: info.version };
  })()
    .then((result) => {
      kimiAuthCache = { at: Date.now(), result };
      return result;
    })
    .finally(() => {
      if (kimiAuthRequest === request) kimiAuthRequest = null;
    });
  kimiAuthRequest = request;
  return request;
}

export async function ensureKimiReady(): Promise<void> {
  const status = await kimiAuthStatus();
  if (status.loggedIn) return;
  if (!status.installed) {
    throw Object.assign(
      new Error("Kimi Code CLI is not installed. Use Cortex Install or Moonshot's official bootstrap installer."),
      { status: 500, code: KIMI_CLI_NOT_INSTALLED_CODE },
    );
  }
  if (status.purchaseRequired) {
    throw Object.assign(new Error(status.error || KIMI_CLI_PURCHASE_REQUIRED_MESSAGE), {
      status: 402,
      code: KIMI_CLI_PURCHASE_REQUIRED_CODE,
    });
  }
  throw Object.assign(new Error(status.error || KIMI_CLI_LOGIN_REQUIRED_MESSAGE), {
    status: 401,
    code: KIMI_CLI_LOGIN_REQUIRED_CODE,
  });
}

function kimiProbeCwd(): string {
  const cwd = KIMI_CLI_PROBE_CWD;
  try {
    fs.mkdirSync(cwd, { recursive: true });
  } catch {
    // The ACP probe will surface the real error if this directory is unusable.
  }
  return cwd;
}

function hasUsableKimiOAuthToken(): boolean {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(KIMI_CLI_HOME, 'credentials', 'kimi-code.json'), 'utf8')) as {
      access_token?: unknown;
      refresh_token?: unknown;
      expires_at?: unknown;
    };
    if (typeof raw.access_token !== 'string' || !raw.access_token.trim()) return false;
    if (typeof raw.refresh_token === 'string' && raw.refresh_token.trim()) return true;
    const expiresAt = Number(raw.expires_at);
    return !Number.isFinite(expiresAt) || expiresAt > Date.now() / 1_000;
  } catch {
    return false;
  }
}

function cleanupKimiProbeSession(sessionId: string): void {
  if (!sessionId) return;
  const probeHash = createHash('md5').update(KIMI_CLI_PROBE_CWD, 'utf8').digest('hex');
  try {
    const workspaces = fs.readdirSync(KIMI_CLI_SESSIONS_DIR, { withFileTypes: true });
    for (const entry of workspaces) {
      if (!entry.isDirectory()) continue;
      if (entry.name !== probeHash && !entry.name.endsWith(`_${probeHash}`)) continue;
      fs.rmSync(path.join(KIMI_CLI_SESSIONS_DIR, entry.name, sessionId), {
        recursive: true,
        force: true,
      });
    }
  } catch {
    // Best-effort cleanup only. Probe sessions are also filtered from the UI.
  }
  invalidateKimiCaches();
}
