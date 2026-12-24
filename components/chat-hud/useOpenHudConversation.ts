'use client';

import { useEffect, useRef } from 'react';
import { getChatHudMainBridge, type ChatHudTranscript } from '@/lib/chat-hud';
import type { EntityReference } from '@/lib/knowledge-graph/types';
import { requestVoiceResume, voiceResumePrompt } from '@/lib/voice/jarvis-live/voice-resume';
import { createLiveLineWriter } from '@/lib/voice/jarvis-live/live-lines';

type OpenSession = (ref: EntityReference) => void;

async function addTranscript({ returnTo, messages, actions }: ChatHudTranscript): Promise<boolean> {
  // The chat's last turn may still be finishing as its voice call ends.
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const response = await fetch('/api/voice/jarvis-transcript', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ provider: returnTo.provider, slug: returnTo.slug, sessionId: returnTo.sessionId, messages, actions }),
    }).catch(() => null);
    if (response?.ok) return true;
    if (response?.status !== 409) break;
    await new Promise((resolve) => window.setTimeout(resolve, 3000));
  }
  console.error('[jarvis-live] The transcript could not be added to the chat.');
  return false;
}

/**
 * Jarvis turned on from a chat by voice: what is said shows in that chat as it is
 * said, and once the HUD closes the chat's voice call comes back.
 */
export function useOpenHudConversation(openSession: OpenSession) {
  const showSession = useRef(openSession);
  showSession.current = openSession;

  useEffect(() => {
    const bridge = getChatHudMainBridge();
    const lines = createLiveLineWriter();
    const stopLines = bridge?.onJarvisLine?.(lines.add);
    const stopTranscript = bridge?.onJarvisTranscript?.((transcript) => {
      // The last words are written before the chat's voice comes back to read them.
      void lines.flush().then(() => addTranscript(transcript)).then((added) => {
        if (!added) return;
        const { returnTo, messages, actions } = transcript;
        requestVoiceResume({ sessionId: returnTo.sessionId, prompt: voiceResumePrompt(messages, actions) });
        showSession.current({ docId: `conversation:${returnTo.provider}:${returnTo.slug}/${returnTo.sessionId}`, kind: 'conversation', title: returnTo.title || (returnTo.provider === 'claude' ? 'Claude' : 'Codex'), snippet: '' });
      });
    });
    return () => { stopLines?.(); stopTranscript?.(); void lines.flush(); };
  }, []);
}
