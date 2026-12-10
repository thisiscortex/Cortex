'use client';

import { useCallback, useEffect } from 'react';
import type { ChatMessage } from '@/lib/types';
import type { SessionTranscriptPageConversation } from '@/lib/session-transcripts/page-service';
import type { SessionTranscriptHistoryLoadProgress } from '@/lib/session-transcripts/history-load';
import { useWorkerTranscriptPolling } from './hooks/useWorkerTranscriptPolling';

export interface WorkerTranscriptChatBridgeProps {
  readonly url: string | null;
  readonly conversationKey: string | null;
  readonly navigationEpoch: number;
  readonly sendEpoch: number;
  readonly settingsReady?: boolean;
  readonly onReadError?: (
    message: string | null,
    owner: { readonly conversationKey: string | null; readonly navigationEpoch: number },
  ) => void;
  readonly onSnapshot: (value: {
    readonly conversationKey: string | null;
    readonly navigationEpoch: number;
    readonly messages: readonly ChatMessage[];
    readonly conversation: SessionTranscriptPageConversation;
    readonly hasEarlier: boolean;
    readonly loadingEarlier: boolean;
    readonly historyLoadProgress?: SessionTranscriptHistoryLoadProgress | null;
    readonly loadEarlier: () => Promise<boolean>;
    readonly settingsReady: boolean;
    /** False while the snapshot is cached history no fresh read has confirmed yet. */
    readonly validated?: boolean;
  }) => void;
}

/** Mounts the worker page pipeline without coupling its reducer to legacy chat pagination. */
export function WorkerTranscriptChatBridge(props: WorkerTranscriptChatBridgeProps) {
  const earlierUrl = useCallback((cursor: string) => {
    if (!props.url) return null;
    const next = new URL(props.url, 'http://cortex.local');
    next.searchParams.set('cursor', cursor);
    next.searchParams.delete('direction');
    return `${next.pathname}${next.search}`;
  }, [props.url]);
  const poll = useWorkerTranscriptPolling({
    enabled: !!props.url,
    url: props.url,
    navigationEpoch: props.navigationEpoch,
    sendEpoch: props.sendEpoch,
    intervalMs: 1_000,
    earlierUrl,
  });
  const readError = poll.error?.message ?? null;
  useEffect(() => {
    const owner = { conversationKey: props.conversationKey, navigationEpoch: props.navigationEpoch };
    if (!readError) { props.onReadError?.(null, owner); return; }
    const timer = window.setTimeout(() => props.onReadError?.(readError, owner), 1200);
    return () => window.clearTimeout(timer);
  }, [readError, props.conversationKey, props.navigationEpoch, props.onReadError]);
  useEffect(() => {
    const conversation = poll.state.conversation;
    if (!conversation || poll.activeSnapshot.unresolvedEntryCount > 0) return;
    props.onSnapshot({
      conversationKey: props.conversationKey,
      navigationEpoch: props.navigationEpoch,
      messages: poll.activeSnapshot.messages,
      conversation,
      hasEarlier: poll.hasEarlier,
      loadingEarlier: poll.loadingEarlier,
      historyLoadProgress: poll.historyLoadProgress,
      loadEarlier: poll.loadEarlier,
      settingsReady: props.settingsReady !== false && poll.state.appliedRequest > 0 && !poll.state.staged,
      validated: poll.state.appliedRequest > 0,
    });
  }, [poll.activeSnapshot, poll.hasEarlier, poll.historyLoadProgress, poll.loadEarlier, poll.loadingEarlier, poll.state.conversation, poll.state.appliedRequest > 0, !!poll.state.staged, props.conversationKey, props.navigationEpoch, props.onSnapshot, props.settingsReady]);
  return null;
}
