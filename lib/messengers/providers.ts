import type { EngineKind } from '@/lib/engines/types';

/** Providers whose sessions may be owned by WhatsApp Auto Reply or Accountant. */
export const WHATSAPP_AGENT_PROVIDERS = [
  'claude',
  'codex',
  'grok',
  'antigravity',
  'meta',
] as const satisfies readonly EngineKind[];

export type WhatsAppAgentProvider = (typeof WHATSAPP_AGENT_PROVIDERS)[number];

export const WHATSAPP_NEW_AGENT_PROVIDERS = [
  'grok',
  'antigravity',
  'meta',
] as const satisfies readonly WhatsAppAgentProvider[];

export function isWhatsAppAgentProvider(value: unknown): value is WhatsAppAgentProvider {
  return WHATSAPP_AGENT_PROVIDERS.includes(value as WhatsAppAgentProvider);
}

export function whatsappAgentProviderLabel(provider: WhatsAppAgentProvider): string {
  if (provider === 'claude') return 'Claude';
  if (provider === 'codex') return 'Codex';
  if (provider === 'grok') return 'Grok';
  if (provider === 'antigravity') return 'Antigravity';
  return 'Muse';
}

/** `meta` is accepted here only as the existing Muse subscription engine. */
export function isMuseMessengerProvider(provider: WhatsAppAgentProvider): provider is 'meta' {
  return provider === 'meta';
}
