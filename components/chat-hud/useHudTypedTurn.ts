'use client';

import { useCallback, useState, type Dispatch, type SetStateAction, type MutableRefObject } from 'react';
import type { ChatMessage } from '@/lib/types';
import type { ChatHudTarget } from '@/lib/chat-hud';
import { createInitialSessionStreamState, type SessionStreamState } from '@/lib/session-stream-reducer';
import { readNdjsonLines } from '@/components/useSessionStream';
import { registerDraftNotificationOwner } from '@/components/task-notifications/registerDraftNotificationOwner';
import { applySecondaryTurnEvent, secondaryTurnError } from '@/components/secondary-chat/turn-state';

/**
 * The HUD has no picker: a turn runs on the model and effort the main window
 * would use for this session. Read at send time so a change there applies.
 */
async function sessionModelSelection(provider: string): Promise<{ model?: string; reasoning?: string }> {
  const settings = await fetch('/api/settings', { cache: 'no-store' })
    .then((response) => (response.ok ? response.json() : null))
    .catch(() => null);
  const model: unknown = settings?.agentModelByProvider?.[provider];
  const reasoning: unknown = settings?.agentReasoningByProvider?.[provider];
  return {
    ...(typeof model === 'string' && model ? { model } : {}),
    ...(typeof reasoning === 'string' && reasoning ? { reasoning } : {}),
  };
}

/** The HUD's POST owner, separate from its read-only peer observer. */
export function useHudTypedTurn(input: {
  target: ChatHudTarget | null; sessionUrl: string | null; computerControlEnabled: boolean; observing: boolean;
  setResponding: Dispatch<SetStateAction<boolean>>;
  setError: Dispatch<SetStateAction<string | null>>;
  setMessages: Dispatch<SetStateAction<ChatMessage[] | null>>;
  adoptingDraftRef: MutableRefObject<boolean>;
  retarget: (target: ChatHudTarget) => void;
}) {
  const [directState, setDirectState] = useState<SessionStreamState | null>(null);
  const { target, sessionUrl, computerControlEnabled, observing, setResponding, setError, setMessages, adoptingDraftRef, retarget } = input;
  const handleSendMessage = useCallback(async (text: string) => {
    if (!target || observing) return;
    const url = target.draft ? '/api/session/new' : sessionUrl;
    if (!url) return;
    setResponding(true); setError(null);
    let state: SessionStreamState = { ...createInitialSessionStreamState(), userMessage: { text, timestamp: new Date().toISOString() } };
    setDirectState(state);
    try {
      const selection = await sessionModelSelection(target.provider);
      const response = await fetch(url, {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...(target.provider === 'meta' ? { 'x-cortex-meta-model-api': '1' } : {}) },
        body: JSON.stringify({ message: text, provider: target.provider, surface: 'chat-hud', ...selection, ...(target.draft ? { computerControl: computerControlEnabled } : {}) }),
      });
      if (!response.ok) throw new Error('Could not send this message.');
      await readNdjsonLines(response, event => {
        registerDraftNotificationOwner(event, 'hud:' + target.provider);
        state = applySecondaryTurnEvent(state, event, url);
        setDirectState(state);
        const error = secondaryTurnError(state);
        if (error) setError(error);
      });
      if (state.terminal.kind === 'done' && target.draft) {
        const { slug, sessionId } = state.terminal;
        if (!slug || !sessionId) throw new Error('The new session finished without a durable identity.');
        adoptingDraftRef.current = true;
        retarget({ provider: target.provider, slug, sessionId });
      } else if (!target.draft) {
        const response = await fetch(url + '?provider=' + target.provider, { cache: 'no-store' });
        if (response.ok) { const data = await response.json(); if (Array.isArray(data.messages)) setMessages(data.messages); }
      }
    } catch (error) { setError(error instanceof Error ? error.message : 'Send failed'); }
    finally { setResponding(false); setDirectState(null); }
  }, [target, sessionUrl, computerControlEnabled, observing, setResponding, setError, setMessages, adoptingDraftRef, retarget]);
  return { handleSendMessage, directState };
}
