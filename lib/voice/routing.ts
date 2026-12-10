import type { AgentModelOption } from '@/lib/agent-config';
import { isChatGptWebModel } from '@/lib/chatgpt-web-app/model-slug';
import type { EngineKind, ReasoningLevel } from '@/lib/engines/types';
import type { VoiceExecutorModelPreference } from '@/lib/settings';

const VOICE_MODEL_PREFERENCES: Record<EngineKind, readonly string[]> = {
  claude: ['haiku'],
  codex: ['gpt-5.6-luna'],
  // Meta keeps the model chosen for the session. A voice turn must not silently
  // turn Muse 1.1 into 1.2 merely because 1.2 is also available.
  meta: [],
  local: [],
  antigravity: ['Gemini 3.5 Flash (Medium)'],
  grok: [],
  kimi: [],
};

// Antigravity and Kimi turns carry no separate reasoning effort, so the fast
// path must not invent one for them.
const VOICE_REASONING_SUPPORTED: Record<EngineKind, boolean> = {
  claude: true,
  codex: true,
  meta: true,
  local: true,
  antigravity: false,
  grok: true,
  kimi: false,
};

export function resolveVoiceModel(
  provider: EngineKind,
  models: AgentModelOption[],
  fallback: string,
): string {
  // ChatGPT Web models are Cortex-chat only and never run a voice turn, even
  // when the chat's picker currently selects one.
  const available = new Set(models
    .filter((model) => !model.disabled && !isChatGptWebModel(model.value))
    .map((model) => model.value));
  const preferred = VOICE_MODEL_PREFERENCES[provider].find((model) => available.has(model));
  if (preferred) return preferred;
  if (available.has(fallback)) return fallback;
  return [...available][0] ?? fallback;
}

export function coerceVoiceReasoning(model: AgentModelOption | undefined, preferred: ReasoningLevel): ReasoningLevel {
  if (!model?.reasoningLevels.length) return preferred;
  return model.reasoningLevels.includes(preferred) ? preferred : model.defaultReasoning;
}

export function balancedVoiceReasoning(
  model: AgentModelOption | undefined,
  selected: ReasoningLevel | undefined,
): ReasoningLevel | undefined {
  if (selected === undefined || !model?.reasoningLevels.length) return selected;
  if (selected === 'medium' || selected === 'high' || selected === 'xhigh' || selected === 'max') return selected;
  if (model.reasoningLevels.includes('medium')) return 'medium';
  return model.defaultReasoning;
}

export type VoiceModelSource = 'fast' | 'session';

/**
 * Model selection for one spoken turn on the ordinary session routes.
 *
 * - `session` policy: the user chose to talk to the chat's selected model, so
 *   keep its model and reasoning untouched.
 * - `balanced` policy: use the selected chat model and raise low reasoning to a
 *   supported medium/default level for delegated work.
 *
 * A ChatGPT Web model is never kept for a voice turn; it falls back to the
 * fast path under either policy.
 */
export function applyVoiceModelPolicy(input: {
  provider: EngineKind;
  models: AgentModelOption[];
  model: string;
  reasoning: ReasoningLevel | undefined;
  policy: VoiceExecutorModelPreference;
  browserIntent: boolean;
}): { model: string; reasoning: ReasoningLevel | undefined; source: VoiceModelSource } {
  const keepSessionModel = !isChatGptWebModel(input.model);
  if (keepSessionModel) {
    const reasoning = input.policy === 'balanced' && VOICE_REASONING_SUPPORTED[input.provider]
      ? balancedVoiceReasoning(input.models.find((option) => option.value === input.model), input.reasoning)
      : input.reasoning;
    return { model: input.model, reasoning, source: 'session' };
  }
  const model = resolveVoiceModel(input.provider, input.models, input.model);
  const reasoning = VOICE_REASONING_SUPPORTED[input.provider]
    ? coerceVoiceReasoning(input.models.find((option) => option.value === model), 'low')
    : input.reasoning;
  return { model, reasoning, source: 'fast' };
}
