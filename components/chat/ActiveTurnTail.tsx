'use client';

import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';
import type { AssistantBrand, Source } from './types';
import type { ChatMessage, SubagentRef } from '@/lib/types';
import { liveTurnTailSnapshot, subscribeLiveTurnTail } from '@/lib/live-turn-tail';
import { ChatBody } from './ChatBody';
import { ThinkingBubble } from './primitives/ThinkingBubble';
import { suppressChangeSummary } from '../git-review/changeSummaryPresentation';

export function ActiveTurnTail({
  conversationKey,
  source,
  brand,
  baseUserCount,
  keepTurnsExpanded,
  onReviewChanges,
  onUndoChanges,
  onExportTurn,
  onTailUpdate,
  waiting = true,
  subagents,
  onViewSubagent,
}: {
  conversationKey: string | null;
  source: Source;
  brand: AssistantBrand;
  baseUserCount: number;
  keepTurnsExpanded?: boolean;
  onReviewChanges?: (baselineId: string, filePath?: string) => void;
  onUndoChanges?: (baselineId: string) => Promise<void> | void;
  onExportTurn?: (turnIndex: number, userTimestamp?: string | number) => void;
  onTailUpdate: () => void;
  /** The tail owns the generic wait indicator unless another live state replaces it. */
  waiting?: boolean;
  subagents?: readonly SubagentRef[];
  onViewSubagent?: (agent: SubagentRef) => void;
}) {
  const subscribe = useCallback(
    (listener: () => void) => subscribeLiveTurnTail(conversationKey, listener),
    [conversationKey],
  );
  const getSnapshot = useCallback(
    () => liveTurnTailSnapshot(conversationKey),
    [conversationKey],
  );
  const snapshot = useSyncExternalStore(
    subscribe,
    getSnapshot,
    () => liveTurnTailSnapshot(null),
  );
  // Stable per-turn export adapter: the inline arrow form below would give
  // ChatBody a new onExportTurn identity on every tail publish, defeating
  // its memo on every streaming chunk.
  const exportTurn = useMemo(
    () => (onExportTurn
      ? (turnIndex: number, timestamp?: string | number) => onExportTurn(baseUserCount + turnIndex, timestamp)
      : undefined),
    [onExportTurn, baseUserCount],
  );
  const presentedMessages = useMemo(
    () => suppressChangeSummary(snapshot.messages, null),
    [snapshot.messages],
  );
  useEffect(() => {
    if (snapshot.messages.length) onTailUpdate();
  }, [onTailUpdate, snapshot]);

  if (!presentedMessages.length) return null;
  const last = presentedMessages[presentedMessages.length - 1];
  const streaming = last?.role === 'assistant' && !last.toolUses?.length;
  const waitingAfterSteer = waiting && last?.role === 'user';
  return (
    <div className="active-turn-tail" aria-live="polite">
      <ChatBody
        messages={presentedMessages as ChatMessage[]}
        loading={false}
        error={null}
        source={source}
        brand={brand}
        streaming={streaming}
        waiting={waiting}
        responding
        brainHistorySection="tail"
        keepTurnsExpanded={keepTurnsExpanded}
        subagents={subagents}
        onViewSubagent={onViewSubagent}
        onReviewChanges={onReviewChanges}
        onUndoChanges={onUndoChanges}
        onExportTurn={exportTurn}
      />
      {waitingAfterSteer ? <ThinkingBubble brand={brand} /> : null}
    </div>
  );
}
