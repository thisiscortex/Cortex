import type { ChatMessage } from '@/lib/types';

export function estimateContextTokens(messages: ChatMessage[] | null): number {
  if (!messages?.length) return 0;
  return messages.reduce((sum, msg) => {
    const textTokens = approximateTokens([
      msg.role,
      msg.text || '',
      msg.thinking || '',
      msg.toolUses?.length ? stableStringify(msg.toolUses) : '',
    ].filter(Boolean).join('\n'));
    const imageTokens = (msg.images?.length || 0) * 1_000;
    return sum + textTokens + imageTokens;
  }, 0);
}

export function approximateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export function stableStringify(value: unknown): string {
  try {
    return JSON.stringify(value) || '';
  } catch {
    return '';
  }
}
