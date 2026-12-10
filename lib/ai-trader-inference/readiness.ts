import { execFile } from 'child_process';
import { getStrictAgentModelCatalog } from '@/lib/agent-models';
import { CLAUDE_NO_AUTO_UPDATE_ENV, AGY_NO_AUTO_UPDATE_ENV, findAgyBin, findClaudeBin, findCodexBin, findGrokBin } from '@/lib/paths';
import { inspectAgyModels } from '@/lib/antigravity-cli-auth';
import { inspectGrokModels } from '@/lib/grok-cli-auth';
import type { EngineKind } from '@/lib/engines/types';
import { AiTraderInferenceError, classifyProviderFailure, sanitizeProviderMessage } from './errors';
import { isolatedProviderEnv } from './process';
import { activeProviderApiKey } from '@/lib/provider-auth';
import { AI_TRADER_PROVIDER_KINDS, type ProviderReadiness } from './types';

const LABELS: Record<EngineKind, string> = {
  claude: 'Claude', codex: 'Codex', meta: 'Meta', local: 'Local', antigravity: 'Antigravity', grok: 'Grok', kimi: 'Kimi',
};
const LOGIN_COMMANDS: Partial<Record<EngineKind, string>> = {
  claude: 'claude auth login', codex: 'codex login', antigravity: 'agy', grok: 'grok login',
};
const PINNED_VERSIONS: Partial<Record<EngineKind, RegExp>> = {
  claude: /\b2\.1\.210\b/,
  codex: /\b0\.144\.4\b/,
  grok: /\b0\.2\.101\b/,
};
const readinessCache = new Map<EngineKind, { at: number; value: ProviderReadiness }>();
const readinessRequests = new Map<EngineKind, Promise<ProviderReadiness>>();
const processVerifiedVersions = new Set<string>();
const lastInference = new Map<EngineKind, {
  status: ProviderReadiness['lastInferenceStatus'];
  at: string;
}>();

export async function listAiTraderProviders(options: { force?: boolean } = {}): Promise<ProviderReadiness[]> {
  return Promise.all(AI_TRADER_PROVIDER_KINDS.map((provider) => probeAiTraderProvider(provider, options)));
}

export async function probeAiTraderProvider(
  provider: EngineKind,
  options: { force?: boolean } = {},
): Promise<ProviderReadiness> {
  if (!AI_TRADER_PROVIDER_KINDS.includes(provider as any)) throw new Error('Provider is not available to AI Trader.');
  const cached = readinessCache.get(provider);
  const ttl = cached?.value.state === 'ready'
    || cached?.value.state === 'needs_capability_fixture'
    || cached?.value.state === 'unsupported'
    ? 60_000
    : 15_000;
  if (!options.force && cached && Date.now() - cached.at < ttl) return cached.value;
  const existing = readinessRequests.get(provider);
  if (existing) return existing;
  const request = runProbe(provider, options.force === true)
    .then((value) => {
      readinessCache.set(provider, { at: Date.now(), value });
      return value;
    })
    .finally(() => readinessRequests.delete(provider));
  readinessRequests.set(provider, request);
  return request;
}

export function recordAiTraderInferenceStatus(
  provider: EngineKind,
  status: ProviderReadiness['lastInferenceStatus'],
): void {
  lastInference.set(provider, { status, at: new Date().toISOString() });
  readinessCache.delete(provider);
}

export function requiresAiTraderCapabilityFixture(readiness: ProviderReadiness): boolean {
  return readiness.provider !== 'antigravity'
    && (readiness.state === 'needs_capability_fixture'
      || (
        readiness.state === 'unsupported'
        && /has not passed the strict AI Trader capability fixture/i.test(readiness.message || '')
      ))
    && readiness.inferenceCapability === 'unsupported'
    && readiness.catalogState === 'live'
    && readiness.modelCount !== null
    && readiness.modelCount > 0;
}

export async function markCurrentProviderVersionVerified(provider: EngineKind): Promise<void> {
  const version = await providerVersion(provider);
  processVerifiedVersions.add(`${provider}:${version}`);
  readinessCache.delete(provider);
}

async function runProbe(provider: EngineKind, force: boolean): Promise<ProviderReadiness> {
  const checkedAtMs = Date.now();
  let version = '';
  try {
    version = await providerVersion(provider);
  } catch (error) {
    return failureReadiness(provider, classifyProviderFailure(error), checkedAtMs, null);
  }
  try {
    await probeAuth(provider);
  } catch (error) {
    return failureReadiness(provider, classifyProviderFailure(error), checkedAtMs, version);
  }

  let modelCount: number | null = null;
  let catalogFailure: AiTraderInferenceError | null = null;
  try {
    const catalog = await getStrictAgentModelCatalog(provider, { force });
    modelCount = catalog.models.length;
  } catch (error) {
    catalogFailure = classifyProviderFailure(error);
  }

  const capability = provider !== 'antigravity'
    && (PINNED_VERSIONS[provider]?.test(version) || processVerifiedVersions.has(`${provider}:${version}`));
  const needsCapabilityFixture = provider !== 'antigravity' && !capability;
  const recent = lastInference.get(provider);
  const signedOut = recent?.status === 'signed_out';
  const quota = recent?.status === 'quota_exhausted';
  const state: ProviderReadiness['state'] = provider === 'antigravity'
    ? 'unsupported'
    : signedOut
      ? 'signed_out'
      : catalogFailure || !modelCount
        ? 'catalog_unavailable'
        : needsCapabilityFixture
          ? 'needs_capability_fixture'
          : quota
            ? 'quota_exhausted'
            : 'ready';
  const message = provider === 'antigravity'
    ? 'Connected and models discovered. This Antigravity CLI cannot yet guarantee one-shot structured output with tools disabled.'
    : signedOut
      ? 'The most recent provider request rejected this CLI login. Sign in again, then run Test.'
      : catalogFailure
        ? sanitizeProviderMessage(catalogFailure.message)
        : !modelCount
          ? 'No live provider models were discovered.'
          : needsCapabilityFixture
            ? `CLI version ${version} will be verified with the strict AI Trader capability fixture before first use. Use Test to verify it now.`
            : quota
              ? 'The most recent inference reported a quota or rate limit.'
              : null;
  const expiresMs = state === 'ready' || state === 'needs_capability_fixture' || state === 'unsupported' ? 60_000 : 15_000;
  return {
    provider,
    label: LABELS[provider],
    state,
    installed: true,
    authenticated: !signedOut,
    catalogState: catalogFailure ? 'unavailable' : 'live',
    inferenceCapability: capability ? 'strict_one_shot' : 'unsupported',
    usable: (state === 'ready' || state === 'needs_capability_fixture') && modelCount !== null && modelCount > 0,
    modelCount,
    message,
    loginCommand: signedOut ? LOGIN_COMMANDS[provider] || null : null,
    checkedAt: new Date(checkedAtMs).toISOString(),
    cacheExpiresAt: new Date(checkedAtMs + expiresMs).toISOString(),
    lastInferenceStatus: recent?.status || 'untested',
    lastInferenceAt: recent?.at || null,
    version,
  };
}

function failureReadiness(
  provider: EngineKind,
  failure: AiTraderInferenceError,
  checkedAtMs: number,
  version: string | null,
): ProviderReadiness {
  const state = failure.kind === 'missing' ? 'missing'
    : failure.kind === 'signed_out' ? 'signed_out'
      : failure.kind === 'timeout' ? 'timeout'
        : 'error';
  const recent = lastInference.get(provider);
  return {
    provider,
    label: LABELS[provider],
    state,
    installed: state !== 'missing',
    authenticated: false,
    catalogState: 'not_checked',
    inferenceCapability: provider === 'antigravity' ? 'unsupported' : 'strict_one_shot',
    usable: false,
    modelCount: null,
    message: failure.message,
    loginCommand: state === 'signed_out' ? LOGIN_COMMANDS[provider] || null : null,
    checkedAt: new Date(checkedAtMs).toISOString(),
    cacheExpiresAt: new Date(checkedAtMs + 15_000).toISOString(),
    lastInferenceStatus: recent?.status || 'untested',
    lastInferenceAt: recent?.at || null,
    version,
  };
}

async function providerVersion(provider: EngineKind): Promise<string> {
  const binary = providerBinary(provider);
  const output = await exec(binary, ['--version'], 10_000, providerEnv(provider));
  const line = output.trim().split(/\r?\n/)[0];
  if (!line) throw new Error('Provider did not report its CLI version.');
  return line.slice(0, 120);
}

async function probeAuth(provider: EngineKind): Promise<void> {
  if ((provider === 'claude' || provider === 'codex') && activeProviderApiKey(provider)) return;
  if (provider === 'claude') {
    const output = await exec(findClaudeBin(), ['auth', 'status'], 10_000, providerEnv(provider));
    let loggedIn = false;
    try { loggedIn = JSON.parse(output)?.loggedIn === true; } catch { loggedIn = /loggedIn["':\s]+true/i.test(output); }
    if (!loggedIn) throw new AiTraderInferenceError('signed_out', 'Claude CLI is signed out. Run claude auth login.');
    return;
  }
  if (provider === 'codex') {
    const output = await exec(findCodexBin(), ['login', 'status'], 10_000, providerEnv(provider), true);
    if (!/logged in/i.test(output) || /not logged in/i.test(output)) {
      throw new AiTraderInferenceError('signed_out', 'Codex CLI is signed out. Run codex login.');
    }
    return;
  }
  // For Antigravity and Grok, the live catalog command is also the cheapest
  // authenticated status probe. Preserve its typed timeout/auth distinction.
  const result = provider === 'antigravity' ? await inspectAgyModels() : await inspectGrokModels();
  if (result.ok) return;
  if (result.kind === 'missing') throw new AiTraderInferenceError('missing', `${LABELS[provider]} CLI is not installed.`);
  if (result.kind === 'signed_out') throw new AiTraderInferenceError('signed_out', `${LABELS[provider]} CLI is signed out.`);
  if (result.kind === 'timeout') throw new AiTraderInferenceError('timeout', `${LABELS[provider]} readiness check timed out.`);
  throw new AiTraderInferenceError('provider_error', `Could not inspect ${LABELS[provider]} CLI readiness.`);
}

function providerBinary(provider: EngineKind): string {
  if (provider === 'claude') return findClaudeBin();
  if (provider === 'codex') return findCodexBin();
  if (provider === 'antigravity') return findAgyBin();
  if (provider === 'grok') return findGrokBin();
  throw new Error('Unsupported AI Trader provider.');
}

function providerEnv(provider: EngineKind): NodeJS.ProcessEnv {
  if (provider === 'claude') return isolatedProviderEnv(CLAUDE_NO_AUTO_UPDATE_ENV);
  if (provider === 'antigravity') return isolatedProviderEnv(AGY_NO_AUTO_UPDATE_ENV);
  if (provider === 'grok') return isolatedProviderEnv({ GROK_DISABLE_AUTOUPDATER: '1' });
  return isolatedProviderEnv();
}

function exec(
  command: string,
  args: string[],
  timeout: number,
  env: NodeJS.ProcessEnv,
  includeStderr = false,
): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(command, args, { encoding: 'utf8', timeout, env }, (error, stdout, stderr) => {
      const output = `${stdout || ''}${includeStderr ? stderr || '' : ''}`;
      if (error) {
        const failure = error as Error & { stdout?: string; stderr?: string };
        failure.message = `${output}\n${stderr || ''}\n${failure.message}`;
        reject(failure);
      } else resolve(output);
    });
  });
}
