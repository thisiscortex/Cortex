import type { ChatMessage, MessageChangeSummary } from '@/lib/types';

function messageSignature(message: ChatMessage): string {
  return [
    message.role,
    message.timestamp || '',
    message.text || '',
    message.toolUses?.length || 0,
  ].join('\u0000');
}

function sameMessage(left: ChatMessage, right: ChatMessage): boolean {
  if (left.transcriptItemId && right.transcriptItemId) {
    return left.transcriptItemId === right.transcriptItemId;
  }
  return messageSignature(left) === messageSignature(right);
}

function latestUserTurnMatches(incoming: ChatMessage[], previous: readonly ChatMessage[]): {
  incomingUserIndex: number;
  previousUserIndex: number;
} | null {
  const incomingUserIndex = incoming.findLastIndex((message) => message.role === 'user');
  const previousUserIndex = previous.findLastIndex((message) => message.role === 'user');
  if (incomingUserIndex < 0 || previousUserIndex < 0) return null;
  const incomingUser = incoming[incomingUserIndex];
  const previousUser = previous[previousUserIndex];
  if (
    incomingUser.transcriptItemId
    && previousUser.transcriptItemId
    && incomingUser.transcriptItemId !== previousUser.transcriptItemId
  ) return null;
  return incomingUser.text === previousUser.text ? { incomingUserIndex, previousUserIndex } : null;
}

/**
 * Preserve ephemeral Git change cards while provider-owned transcript rows
 * replace live renderer rows. Exact row identity wins. The only fallback is a
 * summary emitted for the latest active turn (`turnId` required), attached
 * within that same latest user turn. Old history is never moved to a newer turn.
 */
export function preserveTurnChangeSummaries(
  incoming: ChatMessage[],
  previous: readonly ChatMessage[] | null,
): ChatMessage[] {
  if (!previous?.some((message) => message.changeSummary)) return incoming;
  const next = incoming.slice();
  const latestTurn = latestUserTurnMatches(next, previous);

  previous.forEach((message, previousIndex) => {
    const summary = message.changeSummary;
    if (!summary || summary.scope === 'chat') return;
    if (next.some((candidate) => candidate.changeSummary?.baselineId === summary.baselineId)) return;

    let targetIndex = next.findIndex((candidate) => (
      !candidate.changeSummary
      && candidate.role === 'assistant'
      && !candidate.toolUses?.length
      && sameMessage(candidate, message)
    ));
    if (
      targetIndex < 0
      && summary.turnId
      && latestTurn
      && previousIndex > latestTurn.previousUserIndex
    ) {
      for (let index = next.length - 1; index > latestTurn.incomingUserIndex; index -= 1) {
        if (next[index].role === 'assistant' && !next[index].toolUses?.length) {
          targetIndex = index;
          break;
        }
      }
    }

    if (targetIndex >= 0) next[targetIndex] = { ...next[targetIndex], changeSummary: summary };
  });
  return next;
}
