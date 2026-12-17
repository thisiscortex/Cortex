import type { UsageProvider, UsageQuotaSnapshot, UsageQuotaWindow, UsageScanIndex } from './types';
import { createQuotaLoader } from './quota-cache';
import { fetchAntigravityQuota, type AntigravityQuotaSnapshot } from './antigravity-quota';
import { mergeCodexObservation, mergeCodexQuotas, mergeQuotaObservation, normalizeQuotaWindow, parseCodexLiveQuota, quotaResetTimes } from './quota-windows';
import { readCodexAppServerQuota } from './codex-app-server-quota';
import { registerLiveQuotaSink } from './live-quota-ingest';
import fs from 'node:fs';
import path from 'node:path';
import { getCodexAuth } from '../codex-web';
import { findAgyBin, findClaudeBin } from '../paths';
import { claudeCliAuthStatusAsync } from '../claude-cli-auth';
import { ClaudeQuotaAuthError, isClaudeQuotaAuthError, withClaudeOAuthRecovery, type ClaudeOAuthCredential, type ClaudeQuotaAuthState } from '../claude-oauth';
import type { LiveQuotaProvider, LiveQuotaResponse } from './live-quota-types';
import { activeProviderApiKey } from '../provider-auth';

const STALE_MS = 30 * 60 * 1000;
const LIVE_CODEX_QUOTA_TTL_MS = 30 * 1000;
const LIVE_CODEX_QUOTA_TIMEOUT_MS = 5 * 1000;
const LIVE_CLAUDE_QUOTA_TTL_MS = 30 * 1000;
const LIVE_CLAUDE_QUOTA_TIMEOUT_MS = 5 * 1000;
const CLAUDE_CODE_USAGE_URL = 'https://api.anthropic.com/api/oauth/usage';

type QuotaSource = 'live' | 'local';
const CLAUDE_NOT_INSTALLED = 'Claude CLI was not found on this machine.';
const AGY_NOT_INSTALLED = 'Antigravity CLI was not found on this machine.';

/** The finders fall back to a bare command name when nothing is installed. */
function cliInstalled(bin: string): boolean {
  return path.isAbsolute(bin) && fs.existsSync(bin);
}
type ProviderQuotaSnapshot = Omit<UsageQuotaSnapshot, 'provider'> & { provider: UsageProvider };


export type UsageQuotaProvider = 'codex' | 'claude' | 'antigravity';

export interface UsageQuotaResponse {
  scanning?: import('./types').UsageScanProgress;
  codex?: {
    primary?: UsageQuotaSnapshot['primary'];
    secondary?: UsageQuotaSnapshot['secondary'];
    additionalLimits?: UsageQuotaSnapshot['additionalLimits'];
    asOf: string;
    stale: boolean;
    planType?: string | null;
    limitName?: string | null;
    source?: QuotaSource;
    reason?: string;
  } | { unavailable: true; reason: string };
  claude?: {
    authState?: ClaudeQuotaAuthState;
    primary?: UsageQuotaWindow;
    secondary?: UsageQuotaWindow;
    asOf: string;
    stale: boolean;
    planType?: string | null;
    limitName?: string | null;
    source?: QuotaSource;
    reason?: string;
  } | { unavailable: true; reason: string; notInstalled?: true; authState?: ClaudeQuotaAuthState };
  antigravity?: {
    additionalLimits?: UsageQuotaSnapshot['additionalLimits'];
    asOf: string;
    stale: boolean;
    source?: QuotaSource;
    reason?: string;
  } | { unavailable: true; reason: string; notInstalled?: true };
}

// Share the provider TTL/in-flight requests across independently bundled Next routes.
const processQuota = globalThis as typeof globalThis & {
  __cortexLiveQuotaLoaderVersion?: number;
  __cortexLiveQuotaLoaders?: {
    codex: ReturnType<typeof createQuotaLoader<UsageQuotaSnapshot>>;
    claude: ReturnType<typeof createQuotaLoader<ProviderQuotaSnapshot>>;
    antigravity: ReturnType<typeof createQuotaLoader<AntigravityQuotaSnapshot>>;
  };
};
// Replace older loader registries held by dev HMR; routes otherwise share one owner.
if (processQuota.__cortexLiveQuotaLoaderVersion !== 4) {
  processQuota.__cortexLiveQuotaLoaders = undefined;
  processQuota.__cortexLiveQuotaLoaderVersion = 4;
}
// Each cache expires at the earliest window reset it reports, so a reset is re-read
// within a second instead of serving the previous window for up to the TTL.
const liveQuotaLoaders = processQuota.__cortexLiveQuotaLoaders ??= {
  codex: createQuotaLoader(fetchLiveCodexQuota, LIVE_CODEX_QUOTA_TTL_MS, 'Codex quota', {
    resetTimes: quotaResetTimes,
    merge: (previous, next) => mergeCodexObservation(previous, next),
  }),
  claude: createQuotaLoader(fetchLiveClaudeQuota, LIVE_CLAUDE_QUOTA_TTL_MS, 'Claude quota', {
    resetTimes: quotaResetTimes,
    merge: (previous, next) => mergeQuotaObservation(previous, next),
  }),
  antigravity: createQuotaLoader(fetchAntigravityQuota, 30_000, 'Antigravity quota', {
    resetTimes: (snapshot) => quotaResetTimes({ additionalLimits: snapshot.groups }),
  }),
};
// Running Claude/Codex turns push the provider's own rate-limit headers here.
registerLiveQuotaSink('claude', (snapshot) => liveQuotaLoaders.claude.ingest(snapshot));
registerLiveQuotaSink('codex', (snapshot) => liveQuotaLoaders.codex.ingest({ ...snapshot, provider: 'codex' }));
const loadLiveCodexQuota = liveQuotaLoaders.codex;
const loadLiveClaudeQuota = liveQuotaLoaders.claude;
const loadLiveAntigravityQuota = liveQuotaLoaders.antigravity;

/** Lightweight composer read: no usage-index scan or local token estimates. */
export async function readLiveUsageQuota(provider: LiveQuotaProvider): Promise<LiveQuotaResponse> {
  if (provider === 'meta') return { provider, quota: await readMuseSubscriptionQuota() };
  if ((provider === 'claude' || provider === 'codex') && activeProviderApiKey(provider)) {
    return { provider, quota: null };
  }
  const loader = liveQuotaLoaders[provider];
  // A transient failure (timeout, 429, Keychain) keeps the last snapshot; its old
  // timestamp lets the composer mark it Outdated instead of flipping to Unavailable.
  // Optional call: a dev-server HMR may still hold loaders created before lastKnown existed.
  const fresh = await loader();
  const failure = loader.lastError?.();
  const quota = fresh ?? (isClaudeQuotaAuthError(failure) && failure.authState === 'not_applicable' ? null : loader.lastKnown?.()) ?? null;
  return {
    provider,
    quota: quota ? {
      asOf: quota.timestamp,
      primary: quota.primary,
      secondary: quota.secondary,
      additionalLimits: quota.additionalLimits,
      planType: quota.planType ?? null,
    } : null,
  };
}

export async function buildUsageQuota(
  index: UsageScanIndex,
  options: { refresh?: boolean; provider?: UsageQuotaProvider } = {},
): Promise<UsageQuotaResponse> {
  const wantsCodex = !options.provider || options.provider === 'codex';
  const wantsClaude = !options.provider || options.provider === 'claude';
  const codexApiKey = !!activeProviderApiKey('codex');
  const claudeApiKey = !!activeProviderApiKey('claude');
  const antigravityInstalled = cliInstalled(findAgyBin());
  const wantsAntigravity = (!options.provider || options.provider === 'antigravity') && antigravityInstalled;
  const localCodex = wantsCodex ? latestCodexQuota(index) : null;
  const [liveCodex, liveClaude, liveAntigravity] = await Promise.all([
    wantsCodex && !codexApiKey ? latestLiveCodexQuota(options) : null,
    wantsClaude && !claudeApiKey ? latestLiveClaudeQuota(options) : null,
    wantsAntigravity ? loadLiveAntigravityQuota(options) : null,
  ]);
  const claudeError = loadLiveClaudeQuota.lastError?.();
  const claudeAuthState = isClaudeQuotaAuthError(claudeError) ? claudeError.authState : undefined;
  const lastClaude = liveClaude || (wantsClaude && claudeAuthState !== 'not_applicable' ? loadLiveClaudeQuota.lastKnown?.() : null);
  const knownCodex = liveCodex || (wantsCodex ? loadLiveCodexQuota.lastKnown() : null);
  // Prefer the newer of the last live reading and the transcript snapshot.
  const codexFromLive = !!knownCodex && (!localCodex || Date.parse(knownCodex.timestamp) >= Date.parse(localCodex.timestamp));
  const codex = codexFromLive ? knownCodex : localCodex;
  const lastAntigravity = liveAntigravity || (wantsAntigravity ? loadLiveAntigravityQuota.lastKnown() : null);
  const antigravityError = loadLiveAntigravityQuota.lastError?.();
  const now = Date.now();

  return {
    codex: !wantsCodex ? undefined : codexApiKey
      ? { unavailable: true, reason: 'Codex API-key usage is billed by the API platform and has no ChatGPT subscription quota window.' }
      : codex
      ? {
        primary: codex.primary,
        secondary: codex.secondary,
        additionalLimits: codex.additionalLimits,
        asOf: codex.timestamp,
        stale: !liveCodex || Date.now() - Date.parse(codex.timestamp) > STALE_MS,
        planType: codex.planType,
        limitName: codex.limitName,
        source: codexFromLive ? 'live' : 'local',
        reason: liveCodex ? undefined : codexFromLive
          ? 'Live Codex quota is temporarily unavailable; showing the last successful reading.'
          : 'Using the latest local Codex transcript snapshot because live quota was unavailable.',
      }
      : { unavailable: true, reason: 'No Codex quota data found from the live API or local rollouts.' },
    claude: !wantsClaude ? undefined : claudeApiKey
      ? { unavailable: true, reason: 'Claude API-key usage is billed by the API platform and has no Claude subscription quota window.' }
      : !lastClaude && !cliInstalled(findClaudeBin())
      ? { unavailable: true, notInstalled: true, reason: CLAUDE_NOT_INSTALLED }
      : lastClaude
      ? {
        primary: lastClaude.primary,
        secondary: lastClaude.secondary,
        asOf: lastClaude.timestamp,
        authState: claudeAuthState,
        reason: liveClaude ? undefined : isClaudeQuotaAuthError(claudeError) ? claudeError.message : 'Live Claude quota is temporarily unavailable; showing the last successful reading.',
        stale: !liveClaude || Date.now() - Date.parse(lastClaude.timestamp) > STALE_MS,
        planType: lastClaude.planType,
        limitName: lastClaude.limitName,
        source: 'live',
      }
      : {
        unavailable: true,
        authState: claudeAuthState,
        reason: isClaudeQuotaAuthError(claudeError) ? claudeError.message : 'Claude subscription limits could not be read. Check your connection and refresh.',
      },
    antigravity: !antigravityInstalled
      ? (!options.provider || options.provider === 'antigravity' ? { unavailable: true, notInstalled: true, reason: AGY_NOT_INSTALLED } : undefined)
      : !wantsAntigravity ? undefined : lastAntigravity ? {
      additionalLimits: lastAntigravity.groups,
      asOf: lastAntigravity.timestamp,
      stale: !liveAntigravity || now - Date.parse(lastAntigravity.timestamp) > STALE_MS,
      source: 'live',
      reason: liveAntigravity ? undefined : 'Live Antigravity limits are temporarily unavailable; showing the last successful reading.',
    } : {
      unavailable: true,
      reason: antigravityError instanceof Error ? antigravityError.message : 'Antigravity subscription limits could not be read.',
    },
  };
}

async function latestLiveCodexQuota(options: { refresh?: boolean } = {}): Promise<UsageQuotaSnapshot | null> {
  return loadLiveCodexQuota(options);
}

/** The CLI's app-server first (it renews the login); the usage endpoint with the stored token second. */
async function fetchLiveCodexQuota(): Promise<UsageQuotaSnapshot | null> {
  try {
    const quota = await readCodexAppServerQuota();
    if (quota) return quota;
  } catch (error) {
    console.warn('[usage] Codex app-server quota read failed; trying the usage endpoint:', error instanceof Error ? error.message : String(error));
  }
  return fetchCodexUsageEndpointQuota();
}

async function fetchCodexUsageEndpointQuota(): Promise<UsageQuotaSnapshot | null> {
  const auth = getCodexAuth();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), LIVE_CODEX_QUOTA_TIMEOUT_MS);
  try {
    const res = await fetch('https://chatgpt.com/backend-api/wham/usage', {
      headers: {
        accept: 'application/json',
        authorization: `Bearer ${auth.token}`,
        'content-type': 'application/json',
        'oai-language': 'en-US',
        referer: 'https://chatgpt.com/',
        ...(auth.accountId ? { 'chatgpt-account-id': auth.accountId } : {}),
      },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} from Codex usage endpoint`);
    const data = await res.json();
    const quota = parseLiveCodexQuota(data);
    return quota;
  } finally {
    clearTimeout(timeout);
  }
}

function parseLiveCodexQuota(data: unknown): UsageQuotaSnapshot | null {
  return parseCodexLiveQuota(data);
}

async function latestLiveClaudeQuota(options: { refresh?: boolean } = {}): Promise<ProviderQuotaSnapshot | null> {
  return loadLiveClaudeQuota(options);
}

/**
 * Resolve the provider-reported reset that can unblock a turn which just hit a
 * subscription usage limit. This deliberately bypasses transcript estimates:
 * an automatic continuation must never be scheduled from locally inferred
 * token counts. When more than one window is exhausted, all of them must reset,
 * so the latest exhausted-window timestamp wins.
 */
export async function liveUsageLimitResetAt(provider: 'claude' | 'codex'): Promise<number | null> {
  if (activeProviderApiKey(provider)) return null;
  const quota = provider === 'codex'
    ? await latestLiveCodexQuota({ refresh: true })
    : await latestLiveClaudeQuota({ refresh: true });
  if (!quota) return null;

  const windows = [quota.primary, quota.secondary]
    .filter((window): window is UsageQuotaWindow => !!window && window.resetsAt > 0);
  if (!windows.length) return null;

  const exhausted = windows.filter((window) => window.usedPercent >= 99);
  const candidates = exhausted.length
    ? exhausted
    : windows.filter((window) => window.usedPercent === Math.max(...windows.map((item) => item.usedPercent)));
  return Math.max(...candidates.map((window) => window.resetsAt));
}

async function fetchLiveClaudeQuota(): Promise<ProviderQuotaSnapshot | null> {
  try {
    return await withClaudeOAuthRecovery(async (auth) => parseLiveClaudeQuota(await fetchClaudeUsage(auth), auth));
  } catch (error) {
    // No readable credential on an installed CLI: say so when the CLI confirms a sign-out.
    if (isClaudeQuotaAuthError(error) && error.authState === 'unavailable' && error.message === 'Could not read the active Claude subscription credential.') {
      const status = await claudeCliAuthStatusAsync().catch(() => null);
      if (status && !status.loggedIn && !status.error) {
        throw new ClaudeQuotaAuthError('reauth_required', 'Not signed in to Claude. Run `claude auth login`, then refresh.');
      }
    }
    throw error;
  }
}

async function fetchClaudeUsage(auth: ClaudeCodeOAuth): Promise<any> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), LIVE_CLAUDE_QUOTA_TIMEOUT_MS);
  try {
    const res = await fetch(CLAUDE_CODE_USAGE_URL, {
      headers: {
        accept: 'application/json',
        authorization: `Bearer ${auth.token}`,
        'anthropic-beta': 'oauth-2025-04-20',
        'content-type': 'application/json',
        'user-agent': 'Cortex usage quota',
        ...(auth.organizationUuid ? { 'x-organization-uuid': auth.organizationUuid } : {}),
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      const error = new Error(`HTTP ${res.status} from Claude usage endpoint`) as Error & { status?: number };
      error.status = res.status;
      throw error;
    }
    return res.json();
  } finally {
    clearTimeout(timeout);
  }
}

function parseLiveClaudeQuota(data: any, auth: ClaudeCodeOAuth): ProviderQuotaSnapshot | null {
  if (!data || typeof data !== 'object') return null;
  const timestamp = new Date().toISOString();
  const primary = parseLiveQuotaWindow(data.five_hour, 300);
  const secondary = parseLiveQuotaWindow(data.seven_day, 10080);
  if (!primary && !secondary) return null;
  return {
    provider: 'claude',
    timestamp,
    primary,
    secondary,
    planType: auth.subscriptionType,
    limitName: auth.rateLimitTier,
  };
}

type ClaudeCodeOAuth = ClaudeOAuthCredential;

function parseLiveQuotaWindow(value: unknown, fallbackWindowMinutes?: number): UsageQuotaSnapshot['primary'] {
  return normalizeQuotaWindow(value, fallbackWindowMinutes);
}

function latestCodexQuota(index: UsageScanIndex): UsageQuotaSnapshot | null {
  return mergeCodexQuotas(Object.values(index.files).flatMap((file) => file.provider === 'codex' && file.quota ? [file.quota] : []));
}

/** Only the Muse Code subscription reports account windows; API-key Meta has none. */
async function readMuseSubscriptionQuota() {
  const { metaAccessMode } = await import('../meta-model-api/access-mode');
  if (metaAccessMode() !== 'subscription') return null;
  const { museSubscriptionQuota } = await import('../meta-model-api/muse-code-host');
  return museSubscriptionQuota().catch(() => null);
}
