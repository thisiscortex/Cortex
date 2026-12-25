import type { EngineKind, ReasoningLevel } from '@/lib/engines/types';
import { runClaudeStructured } from '@/lib/ai-trader-inference/adapters/claude';
import { runCodexStructured } from '@/lib/ai-trader-inference/adapters/codex';
import { runGrokStructured } from '@/lib/ai-trader-inference/adapters/grok';
import { runMuseStructured } from '@/lib/ai-trader-inference/adapters/muse';
import { runAntigravityStructured } from '@/lib/ai-trader-inference/adapters/antigravity';
import { chatGptWebError } from '@/lib/chatgpt-web-app/errors';
import { isChatGptWebModel } from '@/lib/chatgpt-web-app/model-slug';

export interface HeadlessStructuredInferenceInput {
  provider: Extract<EngineKind, 'claude' | 'codex' | 'grok' | 'meta' | 'antigravity'>;
  model: string;
  reasoning: ReasoningLevel;
  prompt: string;
  systemPrompt: string;
  schema: unknown;
  signal: AbortSignal;
  codexTimeoutMs?: number;
}

/**
 * Shared, tool-disabled, ephemeral provider inference. Claude/Codex/Grok also
 * serve AI Trader; Muse/Antigravity serve the unified App AG-UI gate. Process
 * isolation and forbidden-event rejection remain one audited boundary rather
 * than diverging between App Store apps and installed HTML miniapps.
 */
export function runHeadlessStructuredInference(input: HeadlessStructuredInferenceInput): Promise<unknown> {
  // App inference (AG-UI `llm:invoke`), CRM and AI Trader never run ChatGPT Web models; those are
  // reserved for Cortex chats through GPT x Codex.
  if (isChatGptWebModel(input.model)) return Promise.reject(chatGptWebError('CHATGPT_WEB_SURFACE_FORBIDDEN'));
  const options = {
    model: input.model,
    reasoning: input.reasoning,
    prompt: input.prompt,
    systemPrompt: input.systemPrompt,
    schema: input.schema,
    signal: input.signal,
  };
  if (input.provider === 'claude') return runClaudeStructured(options);
  if (input.provider === 'codex') return runCodexStructured({ ...options, timeoutMs: input.codexTimeoutMs });
  if (input.provider === 'grok') return runGrokStructured(options);
  if (input.provider === 'meta') return runMuseStructured(options);
  return runAntigravityStructured(options);
}
