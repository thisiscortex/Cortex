import { runAntigravityMessengerTurn } from '@/lib/antigravity-messenger-acp';
import { findAgyBin } from '@/lib/paths';
import { cwdToSlug } from '@/lib/sessions';
import type { WhatsAppProviderTurnAdapter } from './index';

export const runAntigravityWhatsAppTurn: WhatsAppProviderTurnAdapter = async (input) => {
  if (process.platform === 'win32') {
    throw Object.assign(new Error('Antigravity WhatsApp isolation has not been qualified on Windows yet.'), {
      code: 'messenger_isolation_unavailable',
    });
  }
  const result = await runAntigravityMessengerTurn({
    binPath: findAgyBin(), cwd: input.cwd, readDirs: input.readDirs,
    sessionId: input.sessionId || undefined, prompt: input.prompt,
    systemPrompt: input.systemPrompt, scope: input.scope, signal: input.signal,
  });
  return { sessionId: result.sessionId, slug: cwdToSlug(input.cwd), reply: result.reply };
};
