import { getStrictAgentModelCatalog } from '@/lib/ai-trader-inference';
import { AI_TRADER_PROVIDER_KINDS, type AiTraderConfig } from '@/lib/ai-trader-inference/types';
import { jsonNoStore, readBoundedAiTraderJson, requireAiTraderInternalRequest } from '@/lib/ai-trader-internal-auth';
import { normalizeReasoning } from '@/lib/agent-config';
import type { EngineKind, ReasoningLevel } from '@/lib/engines/types';
import { defaultAiTraderInferenceSettings, loadSettings, saveSettings } from '@/lib/settings';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const denied = requireAiTraderInternalRequest(req);
  if (denied) return denied;
  return jsonNoStore(publicConfig());
}

export async function PATCH(req: Request) {
  const denied = requireAiTraderInternalRequest(req);
  if (denied) return denied;
  const parsed = await readBoundedAiTraderJson(req, 16_384);
  if (!parsed.ok) return parsed.response;
  const body = parsed.value as Record<string, unknown>;
  const allowed = new Set(['inferenceSource', 'provider', 'model', 'reasoning', 'timeoutMs', 'includeCharts', 'includeOhlcv', 'ohlcvSource', 'executionMode', 'acceptDisclosure', 'reset']);
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some((key) => !allowed.has(key))) {
    return jsonNoStore({ error: 'AI Trader config contains unsupported fields.', code: 'AI_TRADER_CONFIG_INVALID' }, 400);
  }
  const current = loadSettings();
  if (body.reset === true) {
    if (Object.keys(body).length !== 1) {
      return jsonNoStore({ error: 'AI Trader reset cannot be combined with other settings.', code: 'AI_TRADER_CONFIG_INVALID' }, 400);
    }
    try {
      saveSettings({ ...current, aiTraderInference: defaultAiTraderInferenceSettings() });
      return jsonNoStore(publicConfig());
    } catch {
      return jsonNoStore({ error: 'Could not reset AI Trader settings.', code: 'AI_TRADER_CONFIG_SAVE_FAILED' }, 500);
    }
  }
  if ('reset' in body) {
    return jsonNoStore({ error: 'AI Trader reset must be explicit.', code: 'AI_TRADER_CONFIG_INVALID' }, 400);
  }
  const next = { ...current, aiTraderInference: { ...current.aiTraderInference } };
  if ('inferenceSource' in body) {
    if (body.inferenceSource !== 'api_key' && body.inferenceSource !== 'cortex_cli') {
      return jsonNoStore({ error: 'Unsupported AI Trader inference source.', code: 'AI_TRADER_INFERENCE_SOURCE_INVALID' }, 400);
    }
    next.aiTraderInference.inferenceSource = body.inferenceSource;
  }
  if ('provider' in body) {
    if (body.provider !== null && !AI_TRADER_PROVIDER_KINDS.includes(body.provider as any)) {
      return jsonNoStore({ error: 'Unsupported AI Trader provider.', code: 'AI_TRADER_PROVIDER_INVALID' }, 400);
    }
    next.aiTraderInference.provider = body.provider as EngineKind | null;
  }
  const provider = next.aiTraderInference.provider;
  if ('model' in body || 'reasoning' in body) {
    if (!provider) return jsonNoStore({ error: 'Select a provider before a model.', code: 'AI_TRADER_PROVIDER_REQUIRED' }, 400);
    let catalog;
    try { catalog = await getStrictAgentModelCatalog(provider); } catch {
      return jsonNoStore({ error: 'A live provider model catalog is required.', code: 'AI_TRADER_CATALOG_UNAVAILABLE' }, 503);
    }
    const model = 'model' in body ? body.model : next.aiTraderInference.modelByProvider[provider];
    if (typeof model !== 'string' || model.length > 200 || !catalog.models.some((option) => option.value === model && !option.disabled)) {
      return jsonNoStore({ error: 'The selected model is not in the live provider catalog.', code: 'AI_TRADER_MODEL_NOT_LIVE' }, 422);
    }
    const reasoning = 'reasoning' in body ? body.reasoning : next.aiTraderInference.reasoningByProvider[provider] || catalog.activeReasoning;
    const normalized = normalizeReasoning(provider, model, reasoning, catalog.models);
    if (provider !== 'antigravity' && (typeof reasoning !== 'string' || normalized !== reasoning)) {
      return jsonNoStore({ error: 'The reasoning level is not supported by this live model.', code: 'AI_TRADER_REASONING_INVALID' }, 422);
    }
    next.aiTraderInference.modelByProvider = { ...next.aiTraderInference.modelByProvider, [provider]: model };
    next.aiTraderInference.reasoningByProvider = { ...next.aiTraderInference.reasoningByProvider, [provider]: normalized };
  }
  if ('timeoutMs' in body) {
    if (typeof body.timeoutMs !== 'number' || !Number.isFinite(body.timeoutMs) || body.timeoutMs < 15_000 || body.timeoutMs > 180_000) {
      return jsonNoStore({ error: 'timeoutMs must be between 15000 and 180000.', code: 'AI_TRADER_TIMEOUT_INVALID' }, 400);
    }
    next.aiTraderInference.timeoutMs = Math.round(body.timeoutMs);
  }
  if ('includeCharts' in body) {
    if (typeof body.includeCharts !== 'boolean') return jsonNoStore({ error: 'includeCharts must be boolean.', code: 'AI_TRADER_CONFIG_INVALID' }, 400);
    next.aiTraderInference.includeCharts = body.includeCharts;
  }
  if ('includeOhlcv' in body) {
    if (typeof body.includeOhlcv !== 'boolean') return jsonNoStore({ error: 'includeOhlcv must be boolean.', code: 'AI_TRADER_CONFIG_INVALID' }, 400);
    next.aiTraderInference.includeOhlcv = body.includeOhlcv;
  }
  if ('ohlcvSource' in body) {
    if (body.ohlcvSource !== 'hyperliquid' && body.ohlcvSource !== 'tradingview_mcp') {
      return jsonNoStore({ error: 'Unsupported OHLCV source.', code: 'AI_TRADER_CONFIG_INVALID' }, 400);
    }
    next.aiTraderInference.ohlcvSource = body.ohlcvSource;
  }
  if ('executionMode' in body) {
    if (body.executionMode !== 'analysis_only' && body.executionMode !== 'confirm_each_trade') {
      return jsonNoStore({ error: 'Invalid execution mode.', code: 'AI_TRADER_EXECUTION_MODE_INVALID' }, 400);
    }
    next.aiTraderInference.executionMode = body.executionMode;
  }
  if ('acceptDisclosure' in body) {
    if (typeof body.acceptDisclosure !== 'boolean') {
      return jsonNoStore({ error: 'Disclosure choice must be explicit.', code: 'AI_TRADER_DISCLOSURE_REQUIRED' }, 400);
    }
    next.aiTraderInference.providerDisclosureAcceptedAt = body.acceptDisclosure ? new Date().toISOString() : null;
    next.aiTraderInference.providerDisclosureVersion = 1;
  }
  try {
    saveSettings(next);
    return jsonNoStore(publicConfig());
  } catch {
    return jsonNoStore({ error: 'Could not save AI Trader settings.', code: 'AI_TRADER_CONFIG_SAVE_FAILED' }, 500);
  }
}

function publicConfig(): AiTraderConfig {
  const config = loadSettings().aiTraderInference;
  const provider = config.provider;
  return {
    ...config,
    modelByProvider: { ...config.modelByProvider },
    reasoningByProvider: { ...config.reasoningByProvider },
    selectedModel: provider ? config.modelByProvider[provider] || null : null,
    selectedReasoning: provider ? (config.reasoningByProvider[provider] as ReasoningLevel || null) : null,
  };
}
