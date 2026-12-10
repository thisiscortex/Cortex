'use client';

import type { ChatMessage } from '@/lib/types';
import type React from 'react';
import { useWorkerTranscriptPolling } from './hooks/useWorkerTranscriptPolling';
import type { SessionTranscriptHistoryLoadProgress } from '@/lib/session-transcripts/history-load';

export interface WorkerTranscriptPanelProps {
  readonly url: string;
  readonly navigationEpoch: number;
  readonly sendEpoch: number;
  readonly intervalMs: number;
  readonly buildEarlierUrl: (cursor: string) => string | null;
  readonly children: (state: {
    readonly messages: readonly ChatMessage[];
    readonly hasEarlier: boolean;
    readonly loadingEarlier: boolean;
    readonly historyLoadProgress: SessionTranscriptHistoryLoadProgress | null;
    readonly loadEarlier: () => Promise<boolean>;
    readonly error: Error | null;
    readonly retry: () => Promise<void>;
  }) => React.ReactNode;
}

/** Thin feature boundary for worker-backed history; coordinator owns layout only. */
export function WorkerTranscriptPanel(props: WorkerTranscriptPanelProps) {
  const poll = useWorkerTranscriptPolling({
    enabled: true,
    url: props.url,
    navigationEpoch: props.navigationEpoch,
    sendEpoch: props.sendEpoch,
    intervalMs: props.intervalMs,
    earlierUrl: props.buildEarlierUrl,
  });
  return props.children({
    messages: poll.activeSnapshot.messages,
    hasEarlier: poll.hasEarlier,
    loadingEarlier: poll.loadingEarlier,
    historyLoadProgress: poll.historyLoadProgress,
    loadEarlier: poll.loadEarlier,
    error: poll.error,
    retry: poll.retry,
  });
}
