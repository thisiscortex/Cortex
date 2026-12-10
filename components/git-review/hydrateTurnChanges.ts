import type { ChatMessage } from '@/lib/types';
import type { TurnBaseline } from './types';
import { messageChangeSummaryFromTurnBaseline } from './turnChanges';

export const PER_TURN_CHANGES_CONTRACT = 'cortex-per-turn-changes-durable-v1';

interface TranscriptTurn {
  userIndex: number;
  targetIndex: number;
  prompt: string;
  timestamp: number | null;
}

function parsedTime(value: string | number | undefined): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizedPrompt(value: string): string {
  return value.trim().replace(/\s+/g, ' ').slice(0, 240);
}

function transcriptTurns(messages: readonly ChatMessage[]): TranscriptTurn[] {
  const turns: TranscriptTurn[] = [];
  for (let userIndex = 0; userIndex < messages.length; userIndex += 1) {
    const user = messages[userIndex];
    if (user.role !== 'user') continue;
    let targetIndex = -1;
    let fallbackIndex = -1;
    for (let index = userIndex + 1; index < messages.length && messages[index].role !== 'user'; index += 1) {
      if (messages[index].role !== 'assistant') continue;
      fallbackIndex = index;
      if (!messages[index].toolUses?.length) targetIndex = index;
    }
    targetIndex = targetIndex >= 0 ? targetIndex : fallbackIndex;
    if (targetIndex < 0) continue;
    turns.push({
      userIndex,
      targetIndex,
      prompt: normalizedPrompt(user.text),
      timestamp: parsedTime(user.timestamp) ?? parsedTime(messages[targetIndex].timestamp),
    });
  }
  return turns;
}

function finalizedBaselines(baselines: readonly TurnBaseline[]): TurnBaseline[] {
  return baselines
    .filter((baseline) => (
      !baseline.legacy
      && !!baseline.finalizedAt
      && (baseline.state === 'done' || baseline.state === 'stopped' || baseline.state === 'error')
    ))
    .slice()
    .sort((left, right) => (parsedTime(left.createdAt) ?? 0) - (parsedTime(right.createdAt) ?? 0));
}

function owningTurn(
  turns: readonly TranscriptTurn[],
  baseline: TurnBaseline,
  nextBaseline: TurnBaseline | undefined,
  usedTargets: ReadonlySet<number>,
): TranscriptTurn | null {
  const available = turns.filter((turn) => !usedTargets.has(turn.targetIndex));
  const prompt = normalizedPrompt(baseline.promptExcerpt || '');
  const promptMatches = prompt
    ? available.filter((turn) => turn.prompt === prompt)
    : [];
  const start = parsedTime(baseline.createdAt);
  const end = parsedTime(nextBaseline?.createdAt);
  const inWindow = (turn: TranscriptTurn) => (
    start !== null
    && turn.timestamp !== null
    && turn.timestamp >= start
    && (end === null || turn.timestamp < end)
  );
  const promptWindowMatches = promptMatches.filter(inWindow);
  if (promptWindowMatches.length === 1) return promptWindowMatches[0];
  if (promptMatches.length === 1) return promptMatches[0];
  if (!prompt) {
    const windowMatches = available.filter(inWindow);
    if (windowMatches.length === 1) return windowMatches[0];
  }
  return null;
}

/**
 * Hydrate durable Git baselines back into the assistant row owned by each turn.
 * Existing live/transcript summaries win. Ambiguous anchors are omitted instead
 * of moving a card onto the wrong turn.
 */
export function hydrateTurnChanges(
  messages: readonly ChatMessage[],
  baselines: readonly TurnBaseline[],
): ChatMessage[] {
  if (!messages.length || !baselines.length) return messages as ChatMessage[];
  const next = messages.slice();
  const turns = transcriptTurns(next);
  const ordered = finalizedBaselines(baselines);
  const existing = new Set(
    next.flatMap((message) => message.changeSummary?.baselineId ? [message.changeSummary.baselineId] : []),
  );
  const usedTargets = new Set<number>();
  turns.forEach((turn) => {
    if (next[turn.targetIndex].changeSummary) usedTargets.add(turn.targetIndex);
  });

  ordered.forEach((baseline, index) => {
    const summary = messageChangeSummaryFromTurnBaseline(baseline);
    if (!summary || existing.has(summary.baselineId)) return;
    const turn = owningTurn(turns, baseline, ordered[index + 1], usedTargets);
    if (!turn) return;
    next[turn.targetIndex] = { ...next[turn.targetIndex], changeSummary: summary };
    existing.add(summary.baselineId);
    usedTargets.add(turn.targetIndex);
  });
  return next;
}
