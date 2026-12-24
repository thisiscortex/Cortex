import { isChatLockSessionProtected } from '@/lib/chat-lock/filter';
import { appendChatLockVoiceHistory, readChatLockVoiceHistory } from '@/lib/chat-lock/service';
import type { EngineKind } from '@/lib/engines/types';
import type { VoiceHistoryTurn } from './history-types';
import { voiceHistoryFile, appendVoiceHistoryFile, readVoiceHistoryFile, upsertVoiceHistoryFile } from './history-store';

export function readVoiceHistory(provider: EngineKind, slug: string, sessionId: string, homeKey?: string): VoiceHistoryTurn[] {
  const protectedRows = readChatLockVoiceHistory({ provider, slug, sessionId });
  if (protectedRows) return protectedRows;
  if (isChatLockSessionProtected(provider, sessionId)) throw Object.assign(new Error('The protected voice history identity must be unlocked.'), { status: 423 });
  return readVoiceHistoryFile(voiceHistoryFile(provider, sessionId, homeKey));
}
export function appendVoiceHistory(provider: EngineKind, slug: string, sessionId: string, entry: VoiceHistoryTurn, homeKey?: string): void {
  if (sessionId.startsWith('draft-voice-')) return;
  if (!appendChatLockVoiceHistory({ provider, slug, sessionId }, entry)) {
    if (isChatLockSessionProtected(provider, sessionId)) throw Object.assign(new Error('The protected voice history identity must be unlocked.'), { status: 423 });
    appendVoiceHistoryFile(voiceHistoryFile(provider, sessionId, homeKey), entry);
  }
}

/** Like `appendVoiceHistory`, for a line whose text may still grow. */
export function upsertVoiceHistory(provider: EngineKind, slug: string, sessionId: string, entry: VoiceHistoryTurn): void {
  if (!appendChatLockVoiceHistory({ provider, slug, sessionId }, entry, true)) {
    if (isChatLockSessionProtected(provider, sessionId)) throw Object.assign(new Error('The protected voice history identity must be unlocked.'), { status: 423 });
    upsertVoiceHistoryFile(voiceHistoryFile(provider, sessionId), entry);
  }
}
