import type { ChatMessage, SubagentRef } from '@/lib/types';

function agentForEvent(event: NonNullable<ChatMessage['subagentEvent']>, agents: readonly SubagentRef[]): SubagentRef | undefined {
  return agents.find((agent) => agent.id === event.agentId
    || agent.name === event.agentId
    || agent.spawnToolUseId === event.agentId
    || agent.name.endsWith(`/${event.agentId}`));
}

/**
 * Some Codex turns terminate on a child FINAL_ANSWER without persisting a
 * separate parent `phase=final_answer` row. Coordination stays out of the
 * transcript, but the last completed child result becomes the visible answer
 * only for a turn that otherwise has no user-facing assistant response.
 */
export function parentSubagentAnswerFallbacks(
  messages: readonly ChatMessage[],
  agents: readonly SubagentRef[],
): ReadonlyMap<number, ChatMessage> {
  const fallbacks = new Map<number, ChatMessage>();
  const inspectTurn = (start: number, end: number) => {
    const hasAnswer = messages.slice(start, end).some((message) => message.role === 'assistant'
      && !message.subagentEvent
      && !!message.text.trim()
      && message.phase !== 'commentary');
    if (hasAnswer) return;
    for (let index = end - 1; index >= start; index -= 1) {
      const event = messages[index].subagentEvent;
      if (!event || event.kind !== 'completed') continue;
      const agent = agentForEvent(event, agents);
      // A child preview belongs in its drawer. Only a result delivered into
      // the parent transcript may stand in for a missing parent final answer.
      const result = event.result?.trim();
      if (!result) continue;
      fallbacks.set(index, {
        role: 'assistant',
        text: result,
        phase: 'final_answer',
        timestamp: agent?.completedAt || messages[index].timestamp,
      });
      return;
    }
  };

  let turnStart = 0;
  for (let index = 0; index < messages.length; index += 1) {
    if (messages[index].role !== 'user') continue;
    if (index > turnStart) inspectTurn(turnStart, index);
    turnStart = index + 1;
  }
  inspectTurn(turnStart, messages.length);
  return fallbacks;
}
