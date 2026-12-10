import type { WhatsAppAgentProvider } from '../providers';
import { runGrokWhatsAppTurn } from './grok';
import { runMuseWhatsAppTurn } from './muse';
import { runAntigravityWhatsAppTurn } from './antigravity';

export type WhatsAppProviderTurnScope = 'contact' | 'company';

export interface WhatsAppProviderTurnInput {
  provider: WhatsAppAgentProvider;
  scope: WhatsAppProviderTurnScope;
  cwd: string;
  readDirs: string[];
  prompt: string;
  systemPrompt: string;
  sessionId: string | null;
  signal: AbortSignal;
}

export interface WhatsAppProviderTurnResult {
  sessionId: string;
  slug: string;
  reply: string;
}

export type WhatsAppProviderTurnAdapter = (
  input: WhatsAppProviderTurnInput,
) => Promise<WhatsAppProviderTurnResult>;

/**
 * Production remains fail-closed until each provider slice installs a reviewed
 * messenger adapter. The broker is implemented and tested independently first.
 */
export const runWhatsAppProviderTurn: WhatsAppProviderTurnAdapter = async (input) => {
  if (input.provider === 'grok') return runGrokWhatsAppTurn(input);
  if (input.provider === 'meta') return runMuseWhatsAppTurn(input);
  if (input.provider === 'antigravity') return runAntigravityWhatsAppTurn(input);
  throw Object.assign(new Error(`${input.provider} has no qualified WhatsApp adapter yet.`), {
    code: 'provider_not_enabled',
  });
};
