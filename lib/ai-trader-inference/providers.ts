import type { EngineKind } from '@/lib/engines/types';
import type { AiTraderInferenceProvider } from './types';
import { claudeAiTraderAdapter } from './adapters/claude';
import { codexAiTraderAdapter } from './adapters/codex';
import { antigravityAiTraderAdapter } from './adapters/antigravity';
import { grokAiTraderAdapter } from './adapters/grok';

const PROVIDERS = new Map<EngineKind, AiTraderInferenceProvider>([
  ['claude', claudeAiTraderAdapter],
  ['codex', codexAiTraderAdapter],
  ['antigravity', antigravityAiTraderAdapter],
  ['grok', grokAiTraderAdapter],
]);

export function getAiTraderProvider(provider: EngineKind): AiTraderInferenceProvider | null {
  return PROVIDERS.get(provider) || null;
}
