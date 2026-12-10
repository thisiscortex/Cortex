import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile } from 'child_process';
import {
  FALLBACK_AGENT_MODEL_OPTIONS,
  normalizeAgentModel,
  normalizeReasoning,
  sanitizeAgentFastModeCapability,
  CLAUDE_UPGRADE_URL,
  type AgentFastModeCapability,
  type AgentModelOption,
} from '@/lib/agent-config';
import type { EngineKind, ReasoningLevel } from '@/lib/engines/types';
import { listAgyModels } from '@/lib/antigravity-cli-auth';
import { listGrokCliModels } from '@/lib/grok-cli-auth';
import { listKimiCliModels } from '@/lib/kimi-cli-auth';
import { localModelOptions } from '@/lib/local-llm';
import { probeMetaModelApi } from '@/lib/meta-model-api/client';
import { metaModelApiFeatureEnabled } from '@/lib/meta-model-api/config';
import { CLAUDE_NO_AUTO_UPDATE_ENV, findClaudeBin, findCodexBin, PROJECTS_DIR } from '@/lib/paths';
import { ensureClaudeLoginFresh } from '@/lib/claude-login-refresh';
import { loadSettings } from '@/lib/settings';
import type { StrictModelCatalog } from '@/lib/ai-trader-inference/types';
import { isolatedProviderEnv } from '@/lib/ai-trader-inference/process';
import { newestClaudeTranscriptFiles, readLatestClaudeTranscriptModel } from '@/lib/claude-model-history';
import { activeProviderApiKey, withClaudeProviderAuthSettings } from '@/lib/provider-auth';
import { AppServerClient, initializeClient } from '@/lib/engines/codex-app-server';

export interface AgentModelCatalog {
  provider: EngineKind;
  models: AgentModelOption[];
  activeModel: string;
  activeReasoning: ReasoningLevel;
  source: 'provider' | 'fallback';
  error?: string;
}

const CLAUDE_CONTEXT_WINDOW = 200_000;
const CLAUDE_MODELS_API_URL = 'https://api.anthropic.com/v1/models';
const CLAUDE_MODELS_API_VERSION = '2026-10-21';
const CLAUDE_MODELS_TIMEOUT_MS = 10_000;
const CODEX_MODELS_MAX_BUFFER = 128 * 1024 * 1024;
const MODEL_CATALOG_CACHE_MS = 5 * 60 * 1000;
const MODEL_CATALOG_ERROR_CACHE_MS = 15 * 1000;
// A live catalog past its cache age still answers at once while one refresh
// runs behind it, so a read every 5 minutes does not wait on provider CLIs.
const MODEL_CATALOG_STALE_MS = 60 * 60 * 1000;
const FAST_MODE_PROBE_MAX_BUFFER = 256 * 1024;
const CLAUDE_FAST_MODE_MIN_VERSION = [2, 1, 205] as const;
const CLAUDE_FAST_MODE_MODELS = new Set(['opus', 'opus[1m]', 'claude-opus-5-5']);

type FastModeProvider = Extract<EngineKind, 'claude' | 'codex'>;
interface FastModeCapabilityProbe {
  capabilities: ReadonlyMap<string, AgentFastModeCapability>;
  verified: boolean;
}

const catalogCache = new Map<EngineKind, { at: number; catalog: AgentModelCatalog }>();
const catalogRequests = new Map<EngineKind, Promise<AgentModelCatalog>>();
const strictCatalogCache = new Map<EngineKind, { at: number; catalog: StrictModelCatalog }>();
const strictCatalogRequests = new Map<EngineKind, Promise<StrictModelCatalog>>();
const fastModeCapabilityCache = new Map<FastModeProvider, { at: number; probe: FastModeCapabilityProbe }>();
const fastModeCapabilityRequests = new Map<FastModeProvider, Promise<FastModeCapabilityProbe>>();
const catalogGeneration = new Map<EngineKind, number>();
let codexLiveModelsRequest: Promise<string> | null = null;

export async function getAgentModelCatalog(provider: EngineKind): Promise<AgentModelCatalog> {
  if (provider === 'local') return localModelCatalog();

  const cached = catalogCache.get(provider);
  const cacheMs = cached?.catalog.source === 'fallback' ? MODEL_CATALOG_ERROR_CACHE_MS : MODEL_CATALOG_CACHE_MS;
  if (cached && Date.now() - cached.at < cacheMs) return cached.catalog;
  const stale = cached?.catalog.source === 'provider' && Date.now() - cached.at < MODEL_CATALOG_STALE_MS
    ? cached.catalog
    : null;

  const existing = catalogRequests.get(provider);
  if (existing) return stale ?? existing;

  const generation = catalogGeneration.get(provider) || 0;
  const request = loadAgentModelCatalog(provider)
    .catch((error: any) => (provider === 'claude' || provider === 'codex') && activeProviderApiKey(provider)
      ? unavailableApiKeyCatalog(provider, error?.message || 'Could not fetch models available to this API key')
      : fallbackCatalog(provider, error?.message || 'Could not fetch provider models'))
    .then((catalog) => {
      if ((catalogGeneration.get(provider) || 0) === generation) {
        catalogCache.set(provider, { at: Date.now(), catalog });
      }
      return catalog;
    })
    .finally(() => {
      if (catalogRequests.get(provider) === request) catalogRequests.delete(provider);
    });
  catalogRequests.set(provider, request);
  return stale ?? request;
}

export function invalidateAgentModelCatalog(provider: EngineKind): void {
  catalogGeneration.set(provider, (catalogGeneration.get(provider) || 0) + 1);
  catalogCache.delete(provider);
  strictCatalogCache.delete(provider);
  if (provider === 'claude' || provider === 'codex') fastModeCapabilityCache.delete(provider);
  // In-flight probes cannot be cancelled safely here. The generation check
  // prevents an old account's late response from repopulating either cache.
  catalogRequests.delete(provider);
  strictCatalogRequests.delete(provider);
  if (provider === 'claude' || provider === 'codex') fastModeCapabilityRequests.delete(provider);
}

/**
 * AI Trader's trading-readiness catalog. Unlike the normal session picker this
 * function never converts a provider failure into Cortex's curated fallback.
 */
export async function getStrictAgentModelCatalog(
  provider: EngineKind,
  options: { force?: boolean } = {},
): Promise<StrictModelCatalog> {
  if (provider === 'local') throw new Error('Local models are not supported for AI Trader inference.');
  const cached = strictCatalogCache.get(provider);
  if (!options.force && cached && Date.now() - cached.at < MODEL_CATALOG_CACHE_MS) return cached.catalog;
  const existing = strictCatalogRequests.get(provider);
  if (existing) return existing;

  const generation = catalogGeneration.get(provider) || 0;
  const request = loadAgentModelCatalog(provider, { strict: true, force: options.force === true })
    .then((catalog) => {
      if (catalog.source !== 'provider' || !catalog.models.some((model) => !model.disabled)) {
        throw new Error(`${provider} did not return a live selectable model catalog.`);
      }
      const fetchedAt = new Date().toISOString();
      const strict: StrictModelCatalog = {
        provider,
        source: 'provider',
        models: catalog.models.filter((model) => !model.disabled),
        activeModel: catalog.activeModel,
        activeReasoning: catalog.activeReasoning,
        fetchedAt,
        expiresAt: new Date(Date.now() + MODEL_CATALOG_CACHE_MS).toISOString(),
      };
      if ((catalogGeneration.get(provider) || 0) === generation) {
        strictCatalogCache.set(provider, { at: Date.now(), catalog: strict });
      }
      return strict;
    })
    .finally(() => {
      if (strictCatalogRequests.get(provider) === request) strictCatalogRequests.delete(provider);
    });
  strictCatalogRequests.set(provider, request);
  return request;
}

/**
 * The provider catalog plus ChatGPT Web models (GPT x Codex) for Codex.
 *
 * ChatGPT Web models are reserved for Cortex's own chat surfaces. Only the model picker, the
 * settings route and the Cortex chat routes (through `resolveAgentTurnConfig(..., { cortexChat })`)
 * read this catalog; AG-UI, App Store apps, AI Trader, CRM, council, fast-model selection and voice
 * keep using `getAgentModelCatalog`, which never contains them. The rows are appended, so the
 * catalog's default model stays native.
 */
export async function getSelectableAgentModelCatalog(provider: EngineKind): Promise<AgentModelCatalog> {
  if (provider !== 'claude' && provider !== 'codex') return getAgentModelCatalog(provider);

  // Capability probes are chat-only. Starting them beside base discovery keeps
  // provider latency bounded without changing base/strict catalog consumers.
  const [catalog, fastProbe] = await Promise.all([
    getAgentModelCatalog(provider),
    provider === 'claude' && activeProviderApiKey('claude')
      ? Promise.resolve<FastModeCapabilityProbe>({ capabilities: new Map(), verified: true })
      : getFastModeCapabilityProbe(provider),
  ]);
  const augmented = catalog.source === 'provider'
    ? attachFastModeCapabilities(catalog, fastProbe.capabilities)
    : catalog;
  if (activeProviderApiKey(provider)) return augmented;
  if (provider !== 'codex') return augmented;
  // ChatGPT Web models are an optional add-on. A failure to load or query that
  // module must never take down the Codex picker itself.
  const rows = await import('./chatgpt-web-app')
    .then(({ availableChatGptWebModels }) => availableChatGptWebModels())
    .catch(() => []);
  const known = new Set(augmented.models.map((option) => option.value));
  const extra = rows
    .filter((row) => !known.has(row.slug))
    .map((row): AgentModelOption => {
      const effort = row.default_reasoning_level === 'ultra' ? 'max' : row.default_reasoning_level;
      const reasoning: ReasoningLevel = isReasoningLevel(effort) ? effort : 'medium';
      return {
        value: row.slug,
        label: row.display_name,
        contextWindow: row.context_window,
        reasoningLevels: [reasoning],
        defaultReasoning: reasoning,
        description: 'ChatGPT Web through GPT x Codex. Runs in your ChatGPT account and cannot use local tools.',
      };
    });
  return extra.length ? { ...augmented, models: [...augmented.models, ...extra] } : augmented;
}

function attachFastModeCapabilities(
  catalog: AgentModelCatalog,
  capabilities: ReadonlyMap<string, AgentFastModeCapability>,
): AgentModelCatalog {
  if (!capabilities.size) return catalog;
  let changed = false;
  const models = catalog.models.map((model) => {
    const fastMode = capabilities.get(model.value);
    if (!fastMode) return model;
    changed = true;
    return { ...model, fastMode };
  });
  return changed ? { ...catalog, models } : catalog;
}

async function getFastModeCapabilityProbe(provider: FastModeProvider): Promise<FastModeCapabilityProbe> {
  const cached = fastModeCapabilityCache.get(provider);
  const cacheMs = cached?.probe.verified ? MODEL_CATALOG_CACHE_MS : MODEL_CATALOG_ERROR_CACHE_MS;
  if (cached && Date.now() - cached.at < cacheMs) return cached.probe;
  const stale = cached?.probe.verified && Date.now() - cached.at < MODEL_CATALOG_STALE_MS ? cached.probe : null;

  const existing = fastModeCapabilityRequests.get(provider);
  if (existing) return stale ?? existing;

  const generation = catalogGeneration.get(provider) || 0;
  const request = (provider === 'claude' ? probeClaudeFastMode() : probeCodexFastMode())
    .catch((): FastModeCapabilityProbe => ({ capabilities: new Map(), verified: false }))
    .then((probe) => {
      if ((catalogGeneration.get(provider) || 0) === generation) {
        fastModeCapabilityCache.set(provider, { at: Date.now(), probe });
      }
      return probe;
    })
    .finally(() => {
      if (fastModeCapabilityRequests.get(provider) === request) fastModeCapabilityRequests.delete(provider);
    });
  fastModeCapabilityRequests.set(provider, request);
  return stale ?? request;
}

async function probeClaudeFastMode(): Promise<FastModeCapabilityProbe> {
  // Share the same detached renewal gate as `/config`; concurrent selectable
  // discovery coalesces this wait before either stoppable CLI starts.
  await ensureClaudeLoginFresh();
  const bin = findClaudeBin();
  const env = isolatedProviderEnv(CLAUDE_NO_AUTO_UPDATE_ENV);
  const version = await execFileText(bin, ['--version'], {
    timeout: 5_000,
    maxBuffer: FAST_MODE_PROBE_MAX_BUFFER,
    env,
  });
  if (!versionAtLeast(version, CLAUDE_FAST_MODE_MIN_VERSION)) {
    return { capabilities: new Map(), verified: true };
  }

  const output = await execFileText(bin, [
    '-p',
    '--no-session-persistence',
    '--strict-mcp-config',
    '--model', 'opus',
    '--settings', withClaudeProviderAuthSettings('{"fastMode":true}'),
    '--output-format', 'json',
    '/fast on',
  ], {
    timeout: 7_500,
    maxBuffer: FAST_MODE_PROBE_MAX_BUFFER,
    env,
  });
  const result = JSON.parse(output);
  if (result?.is_error === true || result?.num_turns !== 0 || typeof result?.result !== 'string'
    || !result.result.includes('Fast mode ON')) {
    return { capabilities: new Map(), verified: false };
  }

  const capability = sanitizeAgentFastModeCapability({
    description: 'Higher-speed Claude Opus mode with increased usage; provider fallback may use Standard speed.',
  });
  if (!capability) return { capabilities: new Map(), verified: false };
  return {
    capabilities: new Map([...CLAUDE_FAST_MODE_MODELS].map((model) => [model, capability])),
    verified: true,
  };
}

async function probeCodexFastMode(): Promise<FastModeCapabilityProbe> {
  const bin = findCodexBin();
  const env = isolatedProviderEnv();
  const [features, modelsOutput] = await Promise.all([
    execFileText(bin, ['features', 'list'], {
      timeout: 5_000,
      maxBuffer: FAST_MODE_PROBE_MAX_BUFFER,
      env,
    }),
    // Fast capability must come from the live account catalog, never bundled fallback rows.
    readCodexLiveModels(),
  ]);
  const fastEnabled = features.split(/\r?\n/).some((line) => /^fast_mode\s+\S+\s+true\s*$/.test(line.trim()));
  if (!fastEnabled) return { capabilities: new Map(), verified: true };

  const catalog = JSON.parse(modelsOutput);
  const models = Array.isArray(catalog?.models) ? catalog.models : [];
  const capabilities = new Map<string, AgentFastModeCapability>();
  for (const model of models) {
    if (model?.visibility !== 'list' || typeof model?.slug !== 'string') continue;
    const tiers = Array.isArray(model.serviceTiers)
      ? model.serviceTiers
      : Array.isArray(model.service_tiers) ? model.service_tiers : [];
    const fastTiers = tiers.filter((tier: any) => tier?.name === 'Fast');
    if (fastTiers.length !== 1) continue;
    const tier = fastTiers[0];
    const capability = sanitizeAgentFastModeCapability({
      description: typeof tier.description === 'string'
        ? tier.description
        : 'Higher-speed Codex service tier with increased usage.',
      serviceTier: tier.id,
    });
    if (capability?.serviceTier) capabilities.set(model.slug, capability);
  }
  return { capabilities, verified: true };
}

function versionAtLeast(output: string, minimum: readonly [number, number, number]): boolean {
  const match = output.trim().match(/^(\d+)\.(\d+)\.(\d+)/);
  if (!match) return false;
  const current = match.slice(1, 4).map(Number);
  for (let index = 0; index < minimum.length; index += 1) {
    if (current[index] !== minimum[index]) return current[index] > minimum[index];
  }
  return true;
}

export async function resolveAgentTurnConfig(
  provider: EngineKind,
  requestedModel: unknown,
  requestedReasoning: unknown,
  options: { cortexChat?: boolean } = {},
): Promise<{ model: string; reasoning?: ReasoningLevel; catalog: AgentModelCatalog }> {
  const catalog = options.cortexChat ? await getSelectableAgentModelCatalog(provider) : await getAgentModelCatalog(provider);
  const model = normalizeAgentModel(provider, requestedModel, catalog.models, catalog.activeModel);
  return {
    model,
    reasoning: provider === 'antigravity' || provider === 'kimi'
      ? undefined
      : normalizeReasoning(provider, model, requestedReasoning ?? catalog.activeReasoning, catalog.models),
    catalog,
  };
}

/**
 * Meta turns run through the shared Codex app-server harness, so the model in
 * a renderer request is not a trustworthy source of truth. A stale tab or a
 * delayed catalog response must never make a Meta turn use a different model
 * from the one the host has persisted for that provider.
 *
 * Other providers retain their existing request-level selection semantics.
 */
export function hostControlledTurnSelection(
  provider: EngineKind,
  requested: { model: unknown; reasoning: unknown },
  settings: {
    agentModelByProvider: Pick<ReturnType<typeof loadSettings>['agentModelByProvider'], 'meta'>;
    agentReasoningByProvider: Pick<ReturnType<typeof loadSettings>['agentReasoningByProvider'], 'meta'>;
  } = loadSettings(),
): { model: unknown; reasoning: unknown } {
  if (provider !== 'meta') return requested;
  return {
    model: settings.agentModelByProvider.meta,
    reasoning: settings.agentReasoningByProvider.meta,
  };
}

async function loadAgentModelCatalog(
  provider: EngineKind,
  options: { strict?: boolean; force?: boolean } = {},
): Promise<AgentModelCatalog> {
  if (provider === 'antigravity') return antigravityModelCatalog(options.strict === true, options.force === true);
  if (provider === 'grok') return grokModelCatalog(options.strict === true, options.force === true);
  if (provider === 'kimi') return kimiModelCatalog(options.strict === true, options.force === true);
  if (provider === 'codex') return codexModelCatalog(options.strict === true);
  if (provider === 'meta') return metaModelCatalog();
  return claudeModelCatalog();
}

async function metaModelCatalog(): Promise<AgentModelCatalog> {
  if (!metaModelApiFeatureEnabled()) {
    throw Object.assign(new Error('Meta has not been turned on for this Cortex app yet.'), { code: 'meta_disabled' });
  }
  const probe = await probeMetaModelApi();
  const byId = new Map(probe.models.map((model) => [model.id, model]));
  const models = FALLBACK_AGENT_MODEL_OPTIONS.meta.flatMap((fallback): AgentModelOption[] => {
    const model = byId.get(fallback.value);
    if (!model) return [];
    // Only advertise models whose capabilities and pricing Cortex knows. A new
    // upstream id must be reviewed before the UI guesses its context window,
    // reasoning controls, privacy terms, or price.
    return [{
      value: model.id,
      label: model.label,
      contextWindow: model.contextWindow || fallback.contextWindow,
      reasoningLevels: fallback.reasoningLevels,
      defaultReasoning: fallback.defaultReasoning,
      description: fallback.description,
    }];
  });
  if (!models.length) {
    throw Object.assign(new Error('No supported Muse models are available for this account yet.'), { code: 'meta_no_models' });
  }
  const settings = loadSettings();
  const activeModel = normalizeAgentModel('meta', settings.agentModelByProvider.meta, models, models[0]?.value || '');
  const activeReasoning = normalizeReasoning('meta', activeModel, settings.agentReasoningByProvider.meta, models);
  return { provider: 'meta', models, activeModel, activeReasoning, source: 'provider' };
}

async function claudeModelCatalog(): Promise<AgentModelCatalog> {
  const apiKey = activeProviderApiKey('claude');
  if (apiKey) return claudeApiKeyModelCatalog(apiKey.apiKey);
  // The catalog CLI is stopped after 5 s; it must not be the one renewing the login.
  await ensureClaudeLoginFresh();
  // In print mode Claude writes local-command output to stderr rather than stdout.
  // The model list does not depend on MCP servers, and starting them takes longer
  // than the rest of the probe. `--bare` is not an option: it never reads the login.
  const config = await execFileText(
    findClaudeBin(),
    ['--print', '--no-session-persistence', '--strict-mcp-config', '--settings', withClaudeProviderAuthSettings(), '/config'],
    { timeout: 5_000, includeStderr: true, env: isolatedProviderEnv(CLAUDE_NO_AUTO_UPDATE_ENV) },
  );
  const values = parseClaudeConfigModels(config);
  const blocked = disabledClaudeModelFamilies();
  const planLocked = planLockedClaudeModelFamilies();
  const models = values
    .filter((value) => value !== 'default')
    .filter((value) => !blocked.has(value) && !blocked.has(claudeFamily(value) || ''))
    .map(claudeModelOption)
    .map((model) => (planLocked.has(claudeFamily(model.value) || '')
      ? { ...model, disabled: true, upgradeUrl: CLAUDE_UPGRADE_URL }
      : model));

  // Claude Code's /config often reports only family aliases. Keep the reviewed
  // pinned Opus 5.5 ID selectable when the provider reports Opus availability.
  const pinnedOpus = FALLBACK_AGENT_MODEL_OPTIONS.claude.find((model) => model.value === 'claude-opus-5-5');
  const opusIndex = models.findIndex((model) => model.value === 'opus');
  if (pinnedOpus && opusIndex !== -1 && !models.some((model) => model.value === pinnedOpus.value)) {
    models.splice(opusIndex + 1, 0, pinnedOpus);
  }
  // Claude Code can promote the `haiku` alias to Sonnet in Plan mode. Keep an
  // explicit Haiku ID next to the alias so cost-sensitive API-key turns can
  // select the model they will actually be billed for.
  const pinnedHaiku = FALLBACK_AGENT_MODEL_OPTIONS.claude.find((model) => model.value === 'claude-haiku-5-5');
  const haikuIndex = models.findIndex((model) => model.value === 'haiku');
  if (pinnedHaiku && haikuIndex !== -1 && !models.some((model) => model.value === pinnedHaiku.value)) {
    models.splice(haikuIndex + 1, 0, pinnedHaiku);
  }

  if (!models.length) throw new Error('Claude did not report any selectable models');

  const settings = readJson(path.join(os.homedir(), '.claude', 'settings.json'));
  const activeFromSettings = typeof settings?.model === 'string' ? settings.model : undefined;
  const configured = activeFromSettings && models.some((model) => model.value === activeFromSettings && !model.disabled)
    ? activeFromSettings
    : undefined;
  const recent = configured ? undefined : await latestClaudeTranscriptModel();
  const activeModel = normalizeAgentModel(
    'claude',
    configured || recent || 'sonnet',
    models,
    models.some((model) => model.value === 'sonnet') ? 'sonnet' : models[0].value,
  );
  const activeReasoning = normalizeReasoning(
    'claude',
    activeModel,
    typeof settings?.effortLevel === 'string' ? settings.effortLevel : undefined,
    models,
  );

  return { provider: 'claude', models, activeModel, activeReasoning, source: 'provider' };
}

async function claudeApiKeyModelCatalog(apiKey: string): Promise<AgentModelCatalog> {
  const rows: any[] = [];
  const seen = new Set<string>();
  let afterId = '';
  for (let page = 0; page < 10; page += 1) {
    const url = new URL(CLAUDE_MODELS_API_URL);
    url.searchParams.set('limit', '1000');
    url.searchParams.append('lifecycle[]', 'active');
    if (afterId) url.searchParams.set('after_id', afterId);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), CLAUDE_MODELS_TIMEOUT_MS);
    let response: Response;
    try {
      response = await fetch(url, {
        headers: {
          authorization: `Bearer ${apiKey}`,
          'anthropic-version': CLAUDE_MODELS_API_VERSION,
        },
        signal: controller.signal,
        cache: 'no-store',
      });
    } finally {
      clearTimeout(timer);
    }
    if (!response.ok) throw new Error(`Claude API-key model catalog returned HTTP ${response.status}.`);
    const body = await response.json();
    if (!body || !Array.isArray(body.data)) throw new Error('Claude returned an invalid API-key model catalog.');
    for (const row of body.data) {
      if (row?.lifecycle !== 'active' || typeof row?.id !== 'string' || seen.has(row.id)) continue;
      seen.add(row.id);
      rows.push(row);
    }
    if (body.has_more !== true) break;
    if (typeof body.last_id !== 'string' || !body.last_id || body.last_id === afterId) {
      throw new Error('Claude API-key model catalog pagination did not advance.');
    }
    afterId = body.last_id;
  }
  const models = rows.map(claudeApiKeyModelOption).filter((model): model is AgentModelOption => !!model);
  if (!models.length) throw new Error('This Claude API key has no active models available.');
  const settings = loadSettings();
  const activeModel = normalizeAgentModel('claude', settings.agentModelByProvider.claude, models, models[0].value);
  return {
    provider: 'claude',
    models,
    activeModel,
    activeReasoning: normalizeReasoning('claude', activeModel, settings.agentReasoningByProvider.claude, models),
    source: 'provider',
  };
}

function claudeApiKeyModelOption(row: any): AgentModelOption | null {
  if (typeof row?.id !== 'string' || !row.id) return null;
  const effort = row?.capabilities?.effort;
  const reasoningLevels = (['low', 'medium', 'high', 'xhigh', 'max'] as ReasoningLevel[])
    .filter((level) => effort?.[level]?.supported === true);
  const defaultReasoning: ReasoningLevel = reasoningLevels.includes('medium')
    ? 'medium'
    : reasoningLevels.includes('low') ? 'low' : reasoningLevels[0] || 'medium';
  return {
    value: row.id,
    label: typeof row.display_name === 'string' && row.display_name ? row.display_name : row.id,
    contextWindow: numberValue(row.max_input_tokens) || CLAUDE_CONTEXT_WINDOW,
    reasoningLevels,
    defaultReasoning,
    description: 'Active model reported by Anthropic for this API key.',
  };
}

function parseClaudeConfigModels(output: string): string[] {
  const match = output.match(/\bmodel=([^\n]+)/);
  const values = match?.[1]
    ?.trim()
    .split('|')
    .map((value) => value.trim())
    .filter(Boolean);
  return values?.length ? values : [];
}

function claudeModelOption(value: string): AgentModelOption {
  const pinned = FALLBACK_AGENT_MODEL_OPTIONS.claude.find((model) => model.value === value && value.startsWith('claude-'));
  if (pinned) return pinned;
  const label = value === 'opusplan'
    ? 'Opus Plan'
    : value === 'haiku'
      ? 'Haiku (provider alias)'
      : value.charAt(0).toUpperCase() + value.slice(1);
  return {
    value,
    label,
    contextWindow: value === 'opus' || value === 'opusplan' ? 1_000_000 : CLAUDE_CONTEXT_WINDOW,
    reasoningLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
    defaultReasoning: value === 'opus' || value === 'opusplan' ? 'high' : 'medium',
    ...(value === 'haiku'
      ? { description: 'Claude Code may promote this alias in Plan mode; choose Haiku 5.5 for a pinned billing model.' }
      : {}),
  };
}

function disabledClaudeModelFamilies(): Set<string> {
  const root = readJson(path.join(os.homedir(), '.claude.json'));
  const blocked = new Set<string>();
  const overrides = root?.cachedGrowthBookFeatures?.['tengu-model-error-overrides'];
  if (overrides && typeof overrides === 'object') {
    for (const model of Object.keys(overrides)) addClaudeFamily(blocked, model);
  }
  const extra = Array.isArray(root?.additionalModelOptionsCache) ? root.additionalModelOptionsCache : [];
  for (const option of extra) {
    if (option?.disabled === true && typeof option.value === 'string') addClaudeFamily(blocked, option.value);
  }
  return blocked;
}

// Claude Code still lists credits-only models (Fable) for a Pro account even
// when Extra Usage is off. Keep those aliases visible but selectable only when
// the account explicitly enables Extra Usage and the cached entitlement names
// that model family.
const CLAUDE_UPGRADE_REQUIRED_ORG_TYPES = new Set(['claude_pro']);
const CLAUDE_EXTRA_USAGE_MODEL_FAMILIES = new Set(['fable']);

function planLockedClaudeModelFamilies(): Set<string> {
  const root = readJson(path.join(os.homedir(), '.claude.json'));
  const locked = new Set<string>();
  if (!CLAUDE_UPGRADE_REQUIRED_ORG_TYPES.has(root?.oauthAccount?.organizationType)) return locked;
  const available = new Set<string>();
  const included = root?.cachedGrowthBookFeatures?.['tengu_usage_overage_included_models'];
  if (root?.oauthAccount?.hasExtraUsageEnabled === true && Array.isArray(included)) {
    for (const model of included) {
      if (typeof model === 'string') addClaudeFamily(available, model);
    }
  }
  for (const family of CLAUDE_EXTRA_USAGE_MODEL_FAMILIES) {
    if (!available.has(family)) locked.add(family);
  }
  return locked;
}

function addClaudeFamily(out: Set<string>, model: string): void {
  const lower = model.toLowerCase();
  if (lower.includes('fable')) out.add('fable');
  if (lower.includes('sonnet')) out.add('sonnet');
  if (lower.includes('opus')) out.add('opus');
  if (lower.includes('haiku')) out.add('haiku');
}

async function latestClaudeTranscriptModel(): Promise<string | undefined> {
  const files = await newestClaudeTranscriptFiles(PROJECTS_DIR, 20);
  for (const file of files) {
    const model = await readLatestClaudeTranscriptModel(file);
    const family = claudeFamily(model);
    if (family) return family;
  }
  return undefined;
}

function claudeFamily(model?: string): string | undefined {
  if (!model) return undefined;
  const lower = model.toLowerCase();
  if (lower.includes('sonnet')) return 'sonnet';
  if (lower.includes('opus')) return 'opus';
  if (lower.includes('haiku')) return 'haiku';
  if (lower.includes('fable')) return 'fable';
  return undefined;
}

async function codexModelCatalog(strict = false): Promise<AgentModelCatalog> {
  const catalog = await readCodexCatalog(strict);
  const providerModels: AgentModelOption[] = Array.isArray(catalog?.models)
    ? catalog.models
        .filter((model: any) => model?.visibility === 'list')
        .map(codexModelOption)
        .filter((model: AgentModelOption | null): model is AgentModelOption => !!model)
    : [];
  // Only list what the account's live catalog reports: injecting curated slugs
  // here once kept retired models (GPT-5.5) selectable after Codex dropped them.
  const models = providerModels;

  if (!models.length) throw new Error('Codex did not report any selectable models');

  const activeModel = normalizeAgentModel('codex', models[0].value, models, models[0].value);
  const activeReasoning = normalizeReasoning('codex', activeModel, undefined, models);
  return { provider: 'codex', models, activeModel, activeReasoning, source: 'provider' };
}

/** One live `codex debug models` for every reader in flight: base, strict and Fast discovery start together. */
function readCodexLiveModels(): Promise<string> {
  if (codexLiveModelsRequest) return codexLiveModelsRequest;
  const request = (activeProviderApiKey('codex')
    ? readManagedCodexLiveModels()
    : execFileText(findCodexBin(), ['debug', 'models'], {
        timeout: 15_000,
        maxBuffer: CODEX_MODELS_MAX_BUFFER,
        env: isolatedProviderEnv(),
      })).finally(() => {
    if (codexLiveModelsRequest === request) codexLiveModelsRequest = null;
  });
  codexLiveModelsRequest = request;
  return request;
}

async function readManagedCodexLiveModels(): Promise<string> {
  const client = new AppServerClient(findCodexBin(), os.tmpdir());
  try {
    await initializeClient(client);
    const result = await client.request('model/list', { limit: 100 });
    const rows = Array.isArray(result?.data) ? result.data : [];
    return JSON.stringify({
      models: rows.map((model: any) => ({
        slug: typeof model?.model === 'string' ? model.model : model?.id,
        display_name: model?.displayName,
        description: model?.description,
        visibility: model?.hidden === true ? 'hide' : 'list',
        supported_reasoning_levels: Array.isArray(model?.supportedReasoningEfforts)
          ? model.supportedReasoningEfforts.map((level: any) => ({ effort: level?.reasoningEffort }))
          : [],
        default_reasoning_level: model?.defaultReasoningEffort,
        serviceTiers: model?.serviceTiers,
      })),
    });
  } finally {
    client.close();
    await client.whenTerminated();
  }
}

async function readCodexCatalog(strict = false): Promise<any> {
  try {
    return JSON.parse(await readCodexLiveModels());
  } catch {
    if (activeProviderApiKey('codex')) {
      throw new Error('Codex did not return the models available to this API key.');
    }
    if (strict) throw new Error('Codex did not return its live account model catalog.');
    return JSON.parse(await execFileText(findCodexBin(), ['debug', 'models', '--bundled'], {
      timeout: 10_000,
      maxBuffer: CODEX_MODELS_MAX_BUFFER,
      env: isolatedProviderEnv(),
    }));
  }
}

function codexModelOption(model: any): AgentModelOption | null {
  if (!model?.slug || typeof model.slug !== 'string') return null;
  const reasoningLevels = Array.isArray(model.supported_reasoning_levels)
    ? model.supported_reasoning_levels
        .map((level: any) => level?.effort)
        .filter(isReasoningLevel)
    : [];
  return {
    value: model.slug,
    label: typeof model.display_name === 'string' && model.display_name ? model.display_name : model.slug,
    contextWindow: numberValue(model.context_window) || numberValue(model.max_context_window) || 272_000,
    reasoningLevels: reasoningLevels.length ? reasoningLevels : ['low', 'medium', 'high', 'xhigh'],
    defaultReasoning: isReasoningLevel(model.default_reasoning_level)
      ? model.default_reasoning_level
      : 'medium',
    description: typeof model.description === 'string' ? model.description : undefined,
  };
}

function localModelCatalog(): AgentModelCatalog {
  const settings = loadSettings();
  const local = settings.localLlm;
  if (!local.baseUrl) {
    return {
      provider: 'local',
      models: [],
      activeModel: '',
      activeReasoning: 'medium',
      source: 'provider',
      error: 'Local LLM endpoint is not configured.',
    };
  }

  const models = localModelOptions(local.cachedModels);
  if (!models.length) {
    return {
      provider: 'local',
      models: [],
      activeModel: '',
      activeReasoning: 'medium',
      source: 'provider',
      error: local.cachedModels.length
        ? 'Local LLM has installed models, but none are chat models. Install a local chat model from Local setup.'
        : 'Local LLM endpoint has no cached models. Refresh models from Local setup.',
    };
  }

  const activeModel = normalizeAgentModel('local', settings.agentModelByProvider.local, models, models[0].value);
  return {
    provider: 'local',
    models,
    activeModel,
    activeReasoning: 'medium',
    source: 'provider',
  };
}

async function antigravityModelCatalog(strict = false, force = false): Promise<AgentModelCatalog> {
  const fallback = FALLBACK_AGENT_MODEL_OPTIONS.antigravity;
  // Prefer the live `agy models` list so new subscription models show up without
  // a Cortex release; fall back to the curated static list when agy is
  // unavailable or not signed in.
  const live = await listAgyModels(force);
  const liveOptions: AgentModelOption[] = live.map((name) => {
    const known = fallback.find((option) => option.value === name);
    return (
      known || {
        value: name,
        label: name,
        contextWindow: 1_000_000,
        reasoningLevels: [],
        defaultReasoning: 'medium' as ReasoningLevel,
      }
    );
  });
  if (strict && !liveOptions.length) throw new Error('Antigravity did not return a live model catalog.');
  const models = liveOptions.length ? liveOptions : fallback;
  return {
    provider: 'antigravity',
    models,
    activeModel: models[0]?.value || fallback[0]?.value || '',
    activeReasoning: models[0]?.defaultReasoning || 'medium',
    source: liveOptions.length ? 'provider' : 'fallback',
  };
}

async function grokModelCatalog(strict = false, force = false): Promise<AgentModelCatalog> {
  const fallback = FALLBACK_AGENT_MODEL_OPTIONS.grok;
  const live = await listGrokCliModels(force);
  const liveOptions: AgentModelOption[] = live.map((id) => {
    const known = fallback.find((option) => option.value === id);
    return known || {
      value: id,
      label: id === 'grok-build' ? 'Grok Build' : id,
      contextWindow: grokContextWindow(id),
      reasoningLevels: /multi-agent/i.test(id) ? ['low', 'medium', 'high', 'xhigh'] : ['low', 'medium', 'high'],
      defaultReasoning: 'high' as ReasoningLevel,
      description: 'Model reported by the installed Grok Build CLI.',
    };
  });
  if (strict && !liveOptions.length) throw new Error('Grok did not return a live model catalog.');
  const models = liveOptions.length ? liveOptions : fallback;
  const settings = loadSettings();
  const activeModel = normalizeAgentModel('grok', settings.agentModelByProvider.grok, models, models[0]?.value || 'grok-4.5');
  return {
    provider: 'grok',
    models,
    activeModel,
    activeReasoning: normalizeReasoning('grok', activeModel, settings.agentReasoningByProvider.grok, models),
    source: liveOptions.length ? 'provider' : 'fallback',
  };
}

async function kimiModelCatalog(strict = false, force = false): Promise<AgentModelCatalog> {
  const fallback = FALLBACK_AGENT_MODEL_OPTIONS.kimi;
  const live = await listKimiCliModels(force);
  const liveOptions: AgentModelOption[] = live.map((model) => {
    const known = fallback.find((option) => option.value === model.id);
    return known || {
      value: model.id,
      label: model.label || model.id,
      contextWindow: model.contextWindow || 262_144,
      reasoningLevels: [],
      defaultReasoning: 'medium' as ReasoningLevel,
      description: 'Model reported by the installed Kimi Code CLI.',
    };
  });
  if (strict && !liveOptions.length) throw new Error('Kimi did not return a live model catalog.');
  const models = liveOptions.length ? liveOptions : fallback;
  const settings = loadSettings();
  const activeModel = normalizeAgentModel('kimi', settings.agentModelByProvider.kimi, models, models[0]?.value || fallback[0]?.value || '');
  return {
    provider: 'kimi',
    models,
    activeModel,
    activeReasoning: models[0]?.defaultReasoning || 'medium',
    source: liveOptions.length ? 'provider' : 'fallback',
  };
}

function grokContextWindow(id: string): number {
  if (/grok-build-0\.1/i.test(id)) return 256_000;
  if (/grok-4\.5|grok-build(?:-latest)?$/i.test(id)) return 500_000;
  return 1_000_000;
}

function execFileText(
  command: string,
  args: string[],
  options: { timeout: number; maxBuffer?: number; includeStderr?: boolean; env?: NodeJS.ProcessEnv },
): Promise<string> {
  return new Promise((resolve, reject) => {
    const { includeStderr, ...execOptions } = options;
    const child = execFile(command, args, {
      encoding: 'utf8',
      ...execOptions,
    }, (error, stdout, stderr) => {
      if (error) reject(error);
      else resolve(includeStderr ? `${stdout || ''}\n${stderr || ''}` : stdout || '');
    });
    // `claude -p` waits about 3 s for piped input before it runs; these probes send none.
    child.stdin?.on('error', () => { });
    child.stdin?.end();
  });
}

function fallbackCatalog(provider: EngineKind, error: string): AgentModelCatalog {
  const models = FALLBACK_AGENT_MODEL_OPTIONS[provider];
  const activeModel = models[0]?.value || '';
  return {
    provider,
    models,
    activeModel,
    activeReasoning: models[0]?.defaultReasoning || 'medium',
    source: 'fallback',
    error,
  };
}

function unavailableApiKeyCatalog(provider: Extract<EngineKind, 'claude' | 'codex'>, error: string): AgentModelCatalog {
  return {
    provider,
    models: [],
    activeModel: '',
    activeReasoning: 'medium',
    source: 'fallback',
    error,
  };
}

function readJson(filePath: string): any {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function isReasoningLevel(value: unknown): value is ReasoningLevel {
  return value === 'none' || value === 'low' || value === 'medium' || value === 'high' || value === 'xhigh' || value === 'max';
}

function numberValue(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;
}
