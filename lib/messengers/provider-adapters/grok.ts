import { runGrokTurn } from '@/lib/grok-cli-runner';
import type { WhatsAppProviderTurnAdapter } from './index';

export const runGrokWhatsAppTurn: WhatsAppProviderTurnAdapter = async (input) => {
  if (process.platform === 'win32') {
    throw Object.assign(new Error('Grok WhatsApp isolation has not been qualified on Windows yet.'), {
      code: 'messenger_isolation_unavailable',
    });
  }
  const result = await runGrokTurn({
    sessionId: input.sessionId || undefined,
    prompt: input.prompt,
    systemPrompt: input.systemPrompt,
    cwd: input.cwd,
    permissionMode: 'default',
    messengerPolicy: { scope: input.scope, readDirs: input.readDirs },
    providerBrowserAccess: 'disabled',
    signal: input.signal,
  });
  return { sessionId: result.sessionId, slug: result.slug, reply: result.reply };
};
