import type { ChatMessage } from '@/lib/types';
import type { SessionStreamState } from '@/lib/session-stream-reducer';

function time(value: ChatMessage['timestamp']): number {
  if (typeof value === 'number') return value < 1e12 ? value * 1000 : value;
  return typeof value === 'string' ? Date.parse(value) : NaN;
}

/** Replace only the current request's canonical tail, never concatenate two copies. */
export function mergeTurnTranscript(history: readonly ChatMessage[], state: SessionStreamState): ChatMessage[] {
  const user = state.userMessage;
  const requestIdentity = state.turnId || (user ? `request-${user.timestamp}` : 'request-pending');
  const live: ChatMessage[] = state.messages.map((message, index) => ({
    ...message,
    role: 'assistant',
    // Stream reducers replace the current message object on every delta. A
    // stable request/position key prevents React from remounting the row and
    // replaying the global fade-in animation for every token.
    transcriptItemId: `live-${requestIdentity}-assistant-${index}`,
    toolUses: message.toolUses.map(tool => ({ ...tool, input: tool.input ?? {} })),
  }));
  if (state.terminal.kind === 'done' && state.terminal.reply) {
    const last = live.at(-1);
    if (last && !last.toolUses?.length) last.text = state.terminal.reply;
    else if (!last || last.text !== state.terminal.reply) live.push({
      role: 'assistant', text: state.terminal.reply,
      transcriptItemId: `live-${requestIdentity}-assistant-${live.length}`,
    });
  }
  if (!user) return [...history]; // Legacy/incomplete replay: canonical history is safer.
  const start = time(user.timestamp);
  const firstCurrentEvent = history.findIndex(message => time(message.timestamp) >= start);
  if (firstCurrentEvent >= 0) {
    const boundary = history[firstCurrentEvent];
    // The provider's persisted user row can appear on the next worker poll
    // with a different item id/timestamp than the optimistic row. Keep the
    // request-owned identity until reconciliation so the blue bubble is not
    // remounted while the answer streams.
    const prompt: ChatMessage = boundary.role === 'user'
      ? { ...boundary, transcriptItemId: `live-${requestIdentity}-user` }
      : { role: 'user', ...user, transcriptItemId: `live-${requestIdentity}-user` };
    return [...history.slice(0, firstCurrentEvent), prompt, ...live];
  }
  const lastUser = history.findLastIndex(message => message.role === 'user');
  const candidate = history[lastUser];
  // Match a timestamp when available. Text fallback is only for readers that
  // do not expose timestamps; never collapse unrelated historical assistant text.
  const sameRequest = candidate && !Number.isFinite(time(candidate.timestamp)) && candidate.text.trim() === user.text.trim();
  if (sameRequest) return [...history.slice(0, lastUser + 1), ...live];
  if (history.length && lastUser < 0 && history.every(message => !Number.isFinite(time(message.timestamp)))) return [...history];
  return [...history, {
    role: 'user', ...user, transcriptItemId: `live-${requestIdentity}-user`,
  }, ...live];
}
