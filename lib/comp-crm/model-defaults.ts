import type { ReasoningLevel } from '@/lib/engines/types';

export const COMP_CRM_MODEL_PROVIDERS = ['claude', 'codex', 'grok'] as const;
export type CompCrmModelProvider = (typeof COMP_CRM_MODEL_PROVIDERS)[number];

export const COMP_CRM_DEFAULT_MODEL_PROVIDER: CompCrmModelProvider = 'codex';
export const COMP_CRM_DEFAULT_MODEL = 'gpt-5.6-terra';

export interface CompCrmDraftModelOption {
  value: string;
  reasoningLevels?: string[];
  defaultReasoning?: string;
}

export function resolveCompCrmInitialModelDraft(
  config: {
    modelConfigured: boolean;
    provider: CompCrmModelProvider;
    model: string;
    reasoning: string;
  },
  models: CompCrmDraftModelOption[],
): { provider: CompCrmModelProvider; model: string; reasoning: string } {
  if (config.modelConfigured) {
    return { provider: config.provider, model: config.model, reasoning: config.reasoning };
  }

  const preferred = models.find((model) => model.value === COMP_CRM_DEFAULT_MODEL);
  const levels = preferred?.reasoningLevels || [];
  const reasoning = levels.length === 0 || levels.includes(config.reasoning)
    ? config.reasoning
    : preferred?.defaultReasoning && levels.includes(preferred.defaultReasoning)
      ? preferred.defaultReasoning
      : levels[0];

  return {
    provider: COMP_CRM_DEFAULT_MODEL_PROVIDER,
    model: preferred?.value || '',
    reasoning: reasoning as ReasoningLevel,
  };
}
