'use client';

import { useEffect, useMemo, useState } from 'react';
import type { ChatMessage } from '@/lib/types';
import { findSessionMatches, type SessionMatch } from '@/lib/session-match-search';
import type { UiConversationSource } from '@/lib/ui-conversation-sources';

/** Account-search sources whose full transcript can be read to find more matches. */
const WEB_TRANSCRIPT_ROUTE: Partial<Record<UiConversationSource, string>> = {
  chatgpt: 'codex',
  claude: 'claude',
};

export function webTranscriptUrl(source: UiConversationSource, id: string): string | null {
  const route = WEB_TRANSCRIPT_ROUTE[source];
  return route ? `/api/${route}/conversation/${encodeURIComponent(id)}` : null;
}

/** A local session's transcript, from the same route that opens it. */
export function localTranscriptUrl(provider: string, slug: string, sessionId: string): string {
  return `/api/session/${encodeURIComponent(slug)}/${encodeURIComponent(sessionId)}?provider=${encodeURIComponent(provider)}`;
}

export interface SessionMatchesState {
  status: 'loading' | 'ready' | 'error';
  matches: SessionMatch[];
  total: number;
  error: string | null;
}

/**
 * Loads one conversation's transcript once, then finds every message that
 * contains `query`. A changed query only re-scans the loaded transcript.
 * A null `transcriptUrl` loads nothing yet (status stays 'loading').
 */
export default function useSessionMatches(
  transcriptUrl: string | null,
  query: string,
): SessionMatchesState {
  const [messages, setMessages] = useState<ChatMessage[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setMessages(null);
    setError(null);
    if (!transcriptUrl) return () => controller.abort();
    void (async () => {
      try {
        const response = await fetch(transcriptUrl, {
          signal: controller.signal,
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !Array.isArray((data as { messages?: unknown }).messages)) {
          throw new Error(
            typeof (data as { error?: unknown }).error === 'string'
              ? (data as { error: string }).error
              : 'Could not load this conversation.',
          );
        }
        setMessages((data as { messages: ChatMessage[] }).messages);
      } catch (value) {
        if (controller.signal.aborted) return;
        setError(value instanceof Error ? value.message : 'Could not load this conversation.');
      }
    })();
    return () => controller.abort();
  }, [transcriptUrl]);

  return useMemo<SessionMatchesState>(() => {
    if (error) return { status: 'error', matches: [], total: 0, error };
    if (!messages) return { status: 'loading', matches: [], total: 0, error: null };
    return { status: 'ready', ...findSessionMatches(messages, query), error: null };
  }, [messages, error, query]);
}
