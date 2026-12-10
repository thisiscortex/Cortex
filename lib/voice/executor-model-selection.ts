import { normalizeReasoning, type AgentModelOption } from '@/lib/agent-config';
import { isChatGptWebModel } from '@/lib/chatgpt-web-app/model-slug';
import type { EngineKind, ReasoningLevel } from '@/lib/engines/types';
import { loadSettings, type Settings, type VoiceExecutorModelPreference } from '@/lib/settings';
import { balancedVoiceReasoning, coerceVoiceReasoning, resolveVoiceModel } from './routing';

type PickerSettings = Pick<Settings, 'agentModelByProvider' | 'agentReasoningByProvider'>;

/**
 * The chat picker's persisted model/reasoning for a provider. The composer
 * sends the same values on typed turns; a realtime call has no composer
 * request, so it reads them from settings.
 */
export function realtimeExecutorPickerSelection(
  provider: EngineKind,
  settings: PickerSettings = loadSettings(),
): { model: string; reasoning: ReasoningLevel } {
  return {
    model: settings.agentModelByProvider[provider],
    reasoning: settings.agentReasoningByProvider[provider],
  };
}

export interface RealtimeExecutorSelection {
  executorModel?: string;
  executorReasoning?: ReasoningLevel;
  executorFullModel?: string;
  executorFullReasoning?: ReasoningLevel;
  executorBalancedReasoning?: ReasoningLevel;
  voiceExecutorModel: VoiceExecutorModelPreference;
}

/**
 * Re-read the voice policy and chat picker between executor turns so a change
 * made during a live call applies to the next delegated turn. Validation uses
 * the catalog discovered at call start: no discovery runs on the speech path,
 * and a model that is not in it (including ChatGPT Web) keeps the current one.
 */
export function refreshedRealtimeExecutorSelection(input: {
  provider: EngineKind;
  options: readonly AgentModelOption[] | undefined;
  current: RealtimeExecutorSelection;
  settings?: PickerSettings & Pick<Settings, 'voiceExecutorModel'>;
}): RealtimeExecutorSelection {
  const settings = input.settings ?? loadSettings();
  const next: RealtimeExecutorSelection = { ...input.current, voiceExecutorModel: settings.voiceExecutorModel };
  const options = input.options?.filter((option) => !option.disabled && !isChatGptWebModel(option.value)) ?? [];
  // Without a start-time catalog there is no executor to retarget (business
  // calls and native executors); only the policy can change.
  if (!options.length || !input.current.executorFullModel) return next;
  const picked = realtimeExecutorPickerSelection(input.provider, settings);
  if (!options.some((option) => option.value === picked.model)) return next;
  // Keep the absent-reasoning contract of providers whose turns carry none.
  const carriesReasoning = input.current.executorFullReasoning !== undefined;
  next.executorFullModel = picked.model;
  next.executorFullReasoning = carriesReasoning
    ? normalizeReasoning(input.provider, picked.model, picked.reasoning, [...options])
    : undefined;
  next.executorBalancedReasoning = balancedVoiceReasoning(
    options.find((option) => option.value === picked.model),
    next.executorFullReasoning,
  );
  next.executorModel = resolveVoiceModel(input.provider, [...options], picked.model);
  next.executorReasoning = input.current.executorReasoning !== undefined
    ? coerceVoiceReasoning(options.find((option) => option.value === next.executorModel), 'low')
    : undefined;
  return next;
}
