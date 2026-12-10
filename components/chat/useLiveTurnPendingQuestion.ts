'use client';

import { useCallback, useRef, useSyncExternalStore } from 'react';
import { liveTurnTailSnapshot, subscribeLiveTurnTail } from '@/lib/live-turn-tail';
import type { ChatMessage } from '@/lib/types';
import { findPendingQuestion, type PendingQuestion } from './pendingQuestion';

/**
 * A running turn's messages live in the tail store, outside the shell's
 * `messages` prop. The result keeps its identity until the question changes, so
 * streaming does not bring back the root render fan-out the tail boundary removes.
 */
export function useLiveTurnPendingQuestion(conversationKey: string | null): PendingQuestion | null {
  const cache = useRef<{ messages: readonly ChatMessage[] | null; value: PendingQuestion | null }>({ messages: null, value: null });
  const subscribe = useCallback(
    (listener: () => void) => subscribeLiveTurnTail(conversationKey, listener),
    [conversationKey],
  );
  const getSnapshot = useCallback(() => {
    const { messages } = liveTurnTailSnapshot(conversationKey);
    if (cache.current.messages === messages) return cache.current.value;
    const next = findPendingQuestion(messages);
    const value = next?.signature === cache.current.value?.signature ? cache.current.value : next;
    cache.current = { messages, value };
    return value;
  }, [conversationKey]);
  return useSyncExternalStore(subscribe, getSnapshot, () => null);
}
