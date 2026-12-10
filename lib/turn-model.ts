import type { ChatMessage } from './types';

const MAX_TURN_MODEL_LENGTH = 512;

/**
 * Provider model identifiers are display metadata from CLI/app-server output
 * or provider-owned transcripts. Keep them single-line and bounded before they
 * cross into the renderer, without trying to remap historical ids through the
 * current live model catalog.
 */
export function normalizeTurnModel(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const normalized = value
    .replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!normalized) return undefined;
  if (normalized === '<synthetic>' || /^unknown(?:-[a-z0-9]+)*-model$/i.test(normalized)) return undefined;
  if (normalized.length <= MAX_TURN_MODEL_LENGTH) return normalized;
  return `${normalized.slice(0, MAX_TURN_MODEL_LENGTH - 1)}…`;
}

/** Ordered, de-duplicated primary model ids for one rendered assistant turn. */
export function assistantTurnModels(messages: ChatMessage[]): string[] {
  const models: string[] = [];
  const seen = new Set<string>();
  for (const message of messages) {
    if (message.role !== 'assistant') continue;
    const model = normalizeTurnModel(message.model)
      || (!message.usage?.estimated ? normalizeTurnModel(message.usage?.model) : undefined);
    if (!model || seen.has(model)) continue;
    seen.add(model);
    models.push(model);
  }
  return models;
}
