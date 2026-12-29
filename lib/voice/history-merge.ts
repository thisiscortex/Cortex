import type { ChatMessage, Conversation } from '@/lib/types';
import type { VoiceTurn } from './realtime-ui';
import type { VoiceHistoryTurn } from './history-types';
const normalized = (text: string) => text.replace(/\s+/g, ' ').trim();
const time = (value: string | number | undefined): number => typeof value === 'number' ? value : value ? Date.parse(value) : NaN;

/** Archive rows stay presentation overlays, so provider export/rewind/fork
 * ordinals are never shifted by application-owned speech. */
export function projectSavedVoiceHistory(messages: ChatMessage[] | null, rows: readonly VoiceHistoryTurn[]): { messages: ChatMessage[] | null; turns: VoiceTurn[] } {
  if (!messages || !rows.length) return { messages, turns: [] };
  const result = messages.slice(), used = new Set<number>(), turns: VoiceTurn[] = [];
  const entries = [...new Map(rows.map(row => [row.id, row])).values()];
  for (let i = 0; i < entries.length; i++) {
    const row = entries[i];
    let existing = -1, closest = Infinity;
    result.forEach((message, index) => {
      if (used.has(index) || message.role !== row.role || normalized(message.text) !== normalized(row.text)) return;
      const delta = Math.abs(time(message.timestamp) - row.timestamp);
      if (delta <= 30_000 && delta < closest) { closest = delta; existing = index; }
    });
    if (existing >= 0) {
      used.add(existing); const source = result[existing], marked = { ...source, voice: true };
      if (source.transcriptItemId) Object.defineProperty(marked, 'transcriptItemId', { value: source.transcriptItemId, enumerable: false, configurable: true });
      result[existing] = marked;
    } else {
      turns.push({ callId: -1, seq: row.sequence ?? i+1, order: -1_000_000 + (row.sequence ?? i+1), role: row.role, text: row.text, status: 'final', archiveTimestamp: row.timestamp, screenTask: row.screenTask });
    }
  }
  return { messages: result, turns };
}

/** Speech saved after this chat's own call ended (Jarvis Live) follows that call's lines.
 * The overlay sorts by `order`, and saved rows carry one that would put them first. */
export function placeSpeechAfterCall(saved: readonly VoiceTurn[], live: readonly VoiceTurn[], endedAt: number): VoiceTurn[] {
  const later = (turn: VoiceTurn) => (turn.archiveTimestamp ?? 0) >= endedAt;
  return [...saved.filter(turn => !later(turn)), ...live,
    ...saved.filter(later).map(turn => ({ ...turn, order: Number.MAX_SAFE_INTEGER - 1_000_000 + turn.seq }))];
}

export function savedVoiceInsertionIndex(messages: readonly ChatMessage[], timestamp: number): number {
  let index = messages.findIndex(message => Number.isFinite(time(message.timestamp)) && time(message.timestamp) > timestamp);
  if (index < 0) return messages.length;
  // A collapsed provider assistant group is one indivisible visual row. Never
  // leave speech in an interior bucket that the grouped renderer cannot visit.
  while (index > 0 && index < messages.length && messages[index].role === 'assistant' && messages[index-1].role === 'assistant') index++;
  return index;
}

/** A live line by the time it was said. The voice's acknowledgement is heard just
 * before the chat records the spoken request it delegated, so it goes under it. */
export function liveVoiceInsertionIndex(messages: readonly ChatMessage[], role: ChatMessage['role'], spokenAt: number): number {
  const index = savedVoiceInsertionIndex(messages, spokenAt);
  const next = messages[index];
  return role === 'assistant' && next?.role === 'user' && next.voice && time(next.timestamp) - spokenAt <= 3_000
    ? index + 1
    : index;
}

/** Read-only model context may include speech without claiming provider provenance. */
export function conversationWithVoiceHistory(conversation: Conversation, rows: readonly VoiceHistoryTurn[]): Conversation {
  const projected = projectSavedVoiceHistory(conversation.messages, rows);
  const messages = [...(projected.messages || [])];
  for (const turn of projected.turns) {
    const timestamp = turn.archiveTimestamp!;
    const index = savedVoiceInsertionIndex(messages, timestamp);
    messages.splice(index, 0, { role: turn.role, text: turn.text, timestamp, voice: true });
  }
  return { ...conversation, messages };
}
