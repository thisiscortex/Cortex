import type { ChatMessageUsage } from './types';
import { eventCostUsd } from './usage/pricing';
import type { UsageTokenBuckets } from './usage/types';
import { apiTokens, tokenTotal } from './usage/util';

export function chatMessageUsage(
  model: string,
  tokens: UsageTokenBuckets,
  options: { estimated?: boolean } = {},
): ChatMessageUsage {
  const costUsd = eventCostUsd(model, tokens);
  return {
    model,
    tokens: apiTokens(tokens),
    costUsd,
    unpricedTokens: costUsd == null ? tokenTotal(tokens) : 0,
    estimated: options.estimated || undefined,
  };
}
