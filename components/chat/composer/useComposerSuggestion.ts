'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { EngineKind } from '@/lib/engines/types';

const SUPPORTED: ReadonlySet<string> = new Set(['claude', 'codex']);

/**
 * Predicted next message for a local Claude or Codex chat
 * (lib/prompt-suggestions.ts). Asks once when a turn stops streaming, shows
 * nothing while the user types, and cancels the server-side work as soon as
 * the user types, sends or leaves the chat.
 */
export function useComposerSuggestion({
  provider,
  sessionId,
  streaming,
  text,
}: {
  provider?: EngineKind;
  sessionId?: string | null;
  /** True while a turn of this chat is running. */
  streaming: boolean;
  text: string;
}): { suggestion: string | null; dismiss: () => void } {
  const key = provider && sessionId && SUPPORTED.has(provider) ? `${provider}:${sessionId}` : null;
  const [state, setState] = useState<{ key: string; text: string } | null>(null);
  const request = useRef<AbortController | null>(null);
  const wasStreaming = useRef(streaming);

  const abort = useCallback(() => {
    request.current?.abort();
    request.current = null;
  }, []);

  const dismiss = useCallback(() => {
    abort();
    setState(null);
  }, [abort]);

  useEffect(() => {
    const ended = wasStreaming.current && !streaming;
    wasStreaming.current = streaming;
    if (streaming) {
      dismiss();
      return;
    }
    if (!ended || !key || !provider || !sessionId) return;
    abort();
    const controller = new AbortController();
    request.current = controller;
    void fetch('/api/prompt-suggestion', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider, sessionId }),
      signal: controller.signal,
    })
      .then((response) => (response.ok ? response.json() : null))
      .then((data: { suggestion?: unknown } | null) => {
        if (controller.signal.aborted) return;
        const next = typeof data?.suggestion === 'string' ? data.suggestion.trim() : '';
        if (next) setState({ key, text: next });
      })
      .catch(() => { /* No suggestion; the composer works as before. */ })
      .finally(() => {
        if (request.current === controller) request.current = null;
      });
  }, [abort, dismiss, key, provider, sessionId, streaming]);

  // Typing replaces the suggestion; it does not come back when the text is cleared.
  useEffect(() => {
    if (text.length > 0) dismiss();
  }, [dismiss, text]);

  // A different chat never shows (or keeps waiting for) this one's suggestion.
  useEffect(() => () => abort(), [abort, key]);

  return { suggestion: state && state.key === key ? state.text : null, dismiss };
}
