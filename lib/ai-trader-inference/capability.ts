import { randomUUID } from 'crypto';
import { getStrictAgentModelCatalog } from '@/lib/agent-models';
import type { EngineKind } from '@/lib/engines/types';
import { AiTraderInferenceError, classifyProviderFailure } from './errors';
import { getAiTraderProvider } from './providers';
import { markCurrentProviderVersionVerified, recordAiTraderInferenceStatus } from './readiness';
import { validateProviderTestOutput } from './schemas';
import type { ProviderTestResult } from './types';

export async function testAiTraderProvider(
  providerKind: EngineKind,
  model: string,
  options: { signal: AbortSignal },
): Promise<ProviderTestResult> {
  const testedAt = new Date().toISOString();
  const started = Date.now();
  const provider = getAiTraderProvider(providerKind);
  if (!provider || providerKind === 'antigravity') {
    return { provider: providerKind, model, status: 'error', latencyMs: 0, testedAt, message: 'This provider does not support strict AI Trader inference.' };
  }
  try {
    const catalog = await getStrictAgentModelCatalog(providerKind);
    if (!catalog.models.some((option) => option.value === model && !option.disabled)) {
      throw new AiTraderInferenceError('unsupported_model', 'The selected model is not in the current live provider catalog.');
    }
    const nonce = randomUUID();
    const raw = await provider.test({ model, nonce }, options.signal);
    validateProviderTestOutput(raw, nonce);
    await markCurrentProviderVersionVerified(providerKind);
    recordAiTraderInferenceStatus(providerKind, 'ok');
    return { provider: providerKind, model, status: 'ok', latencyMs: Date.now() - started, testedAt, message: 'One-shot structured output passed with no tool event.' };
  } catch (error) {
    const failure = classifyProviderFailure(error);
    const status = failure.kind === 'signed_out' ? 'signed_out'
      : failure.kind === 'quota_exhausted' ? 'quota_exhausted'
        : failure.kind === 'timeout' ? 'timeout'
          : failure.kind === 'tool_attempted' ? 'tool_attempted'
            : 'error';
    recordAiTraderInferenceStatus(
      providerKind,
      status === 'signed_out' ? 'signed_out' : status === 'quota_exhausted' ? 'quota_exhausted' : status === 'timeout' ? 'timeout' : 'error',
    );
    return { provider: providerKind, model, status, latencyMs: Date.now() - started, testedAt, message: failure.message };
  }
}

export async function ensureAiTraderProviderCapability(
  providerKind: EngineKind,
  model: string,
  options: { signal: AbortSignal },
): Promise<void> {
  const result = await testAiTraderProvider(providerKind, model, options);
  if (result.status === 'ok') return;
  const kind = result.status === 'signed_out' ? 'signed_out'
    : result.status === 'quota_exhausted' ? 'quota_exhausted'
      : result.status === 'timeout' ? 'timeout'
        : result.status === 'tool_attempted' ? 'tool_attempted'
          : 'provider_error';
  throw new AiTraderInferenceError(kind, `Provider capability test failed before AI Trader inference: ${result.message}`);
}
