import { randomUUID } from 'crypto';
import { getStrictAgentModelCatalog } from '@/lib/agent-models';
import { normalizeReasoning } from '@/lib/agent-config';
import { loadSettings } from '@/lib/settings';
import { ensureAiTraderProviderCapability } from './capability';
import type { EngineKind } from '@/lib/engines/types';
import { getAiTraderProvider } from './providers';
import { probeAiTraderProvider, recordAiTraderInferenceStatus, requiresAiTraderCapabilityFixture } from './readiness';
import { validateDecisionBatch, validateInferenceRequest } from './schemas';
import { AiTraderInferenceError, classifyProviderFailure, holdCodeForError } from './errors';
import { recordAiTraderAudit } from './audit';
import type {
  AiTraderAnalysisResult,
  AiTraderHoldCode,
  HyperliquidInferenceRequest,
} from './types';

export async function runAiTraderInference(
  rawRequest: unknown,
  options: { signal: AbortSignal },
): Promise<AiTraderAnalysisResult> {
  const started = Date.now();
  const analysisId = randomUUID();
  let request: HyperliquidInferenceRequest | null = null;
  let providerKind: EngineKind | null = null;
  let model: string | null = null;
  try {
    request = validateInferenceRequest(rawRequest);
  } catch (error) {
    const failure = classifyProviderFailure(error);
    return hold({ analysisId, requestId: rawRequest && typeof rawRequest === 'object' && typeof (rawRequest as any).requestId === 'string' ? (rawRequest as any).requestId : randomUUID(), request, providerKind, model, code: failure.message.includes('stale') ? 'snapshot_stale' : failure.kind === 'input_too_large' ? 'input_too_large' : 'snapshot_invalid', message: failure.message, retryable: false });
  }

  const settings = loadSettings().aiTraderInference;
  providerKind = settings.provider;
  if (settings.inferenceSource !== 'cortex_cli') {
    return hold({ analysisId, requestId: request.requestId, request, providerKind, model, code: 'provider_not_ready', message: 'Select Cortex LLM CLI in AI Trader settings before CLI analysis.', retryable: false });
  }
  if (!providerKind || !settings.providerDisclosureAcceptedAt || settings.providerDisclosureVersion !== 1) {
    return hold({ analysisId, requestId: request.requestId, request, providerKind, model, code: 'provider_not_ready', message: 'Select a provider and accept the provider data disclosure before analysis.', retryable: false });
  }
  const provider = getAiTraderProvider(providerKind);
  if (!provider) return hold({ analysisId, requestId: request.requestId, request, providerKind, model, code: 'provider_not_ready', message: 'The selected provider is not supported for AI Trader inference.', retryable: false });

  const readiness = await probeAiTraderProvider(providerKind);
  const needsCapabilityFixture = requiresAiTraderCapabilityFixture(readiness);
  if (!readiness.usable && !needsCapabilityFixture) {
    return hold({ analysisId, requestId: request.requestId, request, providerKind, model, code: 'provider_not_ready', message: readiness.message || 'The provider is not ready.', retryable: readiness.state === 'timeout' || readiness.state === 'catalog_unavailable' });
  }
  const catalog = await getStrictAgentModelCatalog(providerKind);
  model = settings.modelByProvider[providerKind] || null;
  if (!model || !catalog.models.some((option) => option.value === model && !option.disabled)) {
    return hold({ analysisId, requestId: request.requestId, request, providerKind, model, code: 'model_not_live', message: 'The saved model is not present in the current live provider catalog.', retryable: false });
  }
  const reasoning = normalizeReasoning(
    providerKind,
    model,
    settings.reasoningByProvider[providerKind] || catalog.activeReasoning,
    catalog.models,
  );
  const deadline = new AbortController();
  const propagateAbort = () => deadline.abort(options.signal.reason);
  if (options.signal.aborted) propagateAbort();
  else options.signal.addEventListener('abort', propagateAbort, { once: true });
  const timer = setTimeout(
    () => deadline.abort(new Error('AI Trader provider timeout')),
    Math.min(360_000, settings.timeoutMs * (needsCapabilityFixture ? 2 : 1)),
  );
  timer.unref?.();
  try {
    if (needsCapabilityFixture) {
      await ensureAiTraderProviderCapability(providerKind, model, { signal: deadline.signal });
      const verifiedReadiness = await probeAiTraderProvider(providerKind, { force: true });
      if (!verifiedReadiness.usable) {
        throw new AiTraderInferenceError('provider_error', verifiedReadiness.message || 'The provider is not ready.');
      }
    }
    // The decision call is deliberately one shot: no retry, repair,
    // continuation, title, summary, or quality-check call.
    const raw = await provider.analyzeHyperliquid({ ...request, model, reasoning }, deadline.signal);
    const batch = validateDecisionBatch(raw, request);
    recordAiTraderInferenceStatus(providerKind, 'ok');
    const createdAt = new Date().toISOString();
    const result: AiTraderAnalysisResult = {
      status: 'decision', analysisId, requestId: request.requestId, snapshotId: request.snapshot.snapshotId,
      provider: providerKind, model, decisions: batch.decisions, createdAt,
      expiresAt: request.snapshot.expiresAt, latencyMs: Date.now() - started,
    };
    recordAiTraderAudit({
      requestId: request.requestId, snapshotId: request.snapshot.snapshotId, provider: providerKind, model,
      status: 'decision', symbolCount: request.snapshot.symbols.length, hadCharts: request.attachments.length > 0,
      startedAt: new Date(started).toISOString(), durationMs: Date.now() - started,
    });
    return result;
  } catch (error) {
    const failure = deadline.signal.aborted && !options.signal.aborted
      ? new AiTraderInferenceError('timeout', 'The provider request timed out.')
      : options.signal.aborted
        ? new AiTraderInferenceError('cancelled', 'The provider request was cancelled.')
        : classifyProviderFailure(error);
    recordAiTraderInferenceStatus(
      providerKind,
      failure.kind === 'signed_out' ? 'signed_out' : failure.kind === 'quota_exhausted' ? 'quota_exhausted' : failure.kind === 'timeout' ? 'timeout' : 'error',
    );
    const result = hold({
      analysisId, requestId: request.requestId, request, providerKind, model,
      code: holdCodeForError(failure), message: failure.message,
      retryable: failure.kind === 'timeout' || failure.kind === 'quota_exhausted' || failure.kind === 'provider_error',
    });
    recordAiTraderAudit({
      requestId: request.requestId, snapshotId: request.snapshot.snapshotId, provider: providerKind, model,
      status: 'hold', holdCode: result.code, symbolCount: request.snapshot.symbols.length,
      hadCharts: request.attachments.length > 0, startedAt: new Date(started).toISOString(),
      durationMs: Date.now() - started, forbiddenEvent: failure.details?.event,
    });
    return result;
  } finally {
    clearTimeout(timer);
    options.signal.removeEventListener('abort', propagateAbort);
  }
}

function hold(input: {
  analysisId: string;
  requestId: string;
  request: HyperliquidInferenceRequest | null;
  providerKind: EngineKind | null;
  model: string | null;
  code: AiTraderHoldCode;
  message: string;
  retryable: boolean;
}): Extract<AiTraderAnalysisResult, { status: 'hold' }> {
  return {
    status: 'hold', analysisId: input.analysisId, requestId: input.requestId,
    snapshotId: input.request?.snapshot.snapshotId || null, provider: input.providerKind, model: input.model,
    code: input.code, message: input.message, createdAt: new Date().toISOString(), retryable: input.retryable,
  };
}

export * from './types';
export { testAiTraderProvider } from './capability';
export { listAiTraderProviders, probeAiTraderProvider } from './readiness';
export { getStrictAgentModelCatalog } from './catalogs';
