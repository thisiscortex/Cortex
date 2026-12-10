import crypto from 'crypto';
import { AiTraderInferenceError, classifyProviderFailure } from '@/lib/ai-trader-inference/errors';
import { runHeadlessStructuredInference } from '@/lib/headless-structured-inference';
import {
  compCrmModelId,
  loadCompCrmConfig,
  markCompCrmModelTested,
  type CompCrmConfigView,
  type CompCrmModelProvider,
} from './config';

const MODEL_TEST_TIMEOUT_MS = 90_000;

export interface CompCrmModelTestResult {
  provider: CompCrmModelProvider;
  model: string;
  reasoning: string;
  testedAt: string;
  config: CompCrmConfigView;
}

function linkedAbortSignal(parent: AbortSignal): { signal: AbortSignal; timedOut: () => boolean; dispose: () => void } {
  const controller = new AbortController();
  let timeoutReached = false;
  const abort = () => controller.abort(parent.reason);
  if (parent.aborted) abort();
  else parent.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(() => {
    timeoutReached = true;
    controller.abort(new Error('CRM model test timed out.'));
  }, MODEL_TEST_TIMEOUT_MS);
  timer.unref?.();
  return {
    signal: controller.signal,
    timedOut: () => timeoutReached,
    dispose: () => {
      clearTimeout(timer);
      parent.removeEventListener('abort', abort);
    },
  };
}

export async function testCompCrmModel(requestSignal: AbortSignal): Promise<CompCrmModelTestResult> {
  const config = loadCompCrmConfig();
  if (!config.model) throw new Error('Choose and save a live CRM model before testing it.');
  const expectedModelId = compCrmModelId(config);
  const nonce = crypto.randomBytes(18).toString('base64url');
  const linked = linkedAbortSignal(requestSignal);
  try {
    const output = await runHeadlessStructuredInference({
      provider: config.provider,
      model: config.model,
      reasoning: config.reasoning,
      systemPrompt: 'You are a Cortex CRM model readiness probe. Do not use tools. Return only the requested JSON object.',
      prompt: `Return exactly this JSON object: {"ok":true,"nonce":"${nonce}"}`,
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['ok', 'nonce'],
        properties: {
          ok: { type: 'boolean', enum: [true] },
          nonce: { type: 'string', enum: [nonce] },
        },
      },
      signal: linked.signal,
    });
    const row = output && typeof output === 'object' && !Array.isArray(output)
      ? output as Record<string, unknown>
      : null;
    if (!row || row.ok !== true || row.nonce !== nonce || Object.keys(row).some((key) => key !== 'ok' && key !== 'nonce')) {
      throw new AiTraderInferenceError('invalid_output', 'The provider did not complete the CRM model readiness probe correctly.');
    }
    const view = markCompCrmModelTested(expectedModelId);
    if (!view.modelTestedAt) throw new Error('CRM model test state could not be persisted.');
    return {
      provider: config.provider,
      model: config.model,
      reasoning: config.reasoning,
      testedAt: view.modelTestedAt,
      config: view,
    };
  } catch (cause) {
    if (linked.timedOut()) throw new AiTraderInferenceError('timeout', 'The CRM model readiness probe timed out.');
    throw classifyProviderFailure(cause);
  } finally {
    linked.dispose();
  }
}
