'use client';

import { useEffect, useRef } from 'react';
import { getChatHudMainBridge, type ChatHudReturnTo, type ChatHudTranscript } from '@/lib/chat-hud';
import type { EntityReference } from '@/lib/knowledge-graph/types';
import { requestVoiceResume, switchResumePrompt, voiceResumePrompt } from '@/lib/voice/jarvis-live/voice-resume';
import { createLiveLineWriter } from '@/lib/voice/jarvis-live/live-lines';

type OpenSession = (ref: EntityReference) => void;
/** Opens a new Codex chat with computer use on; returns what finishes its setup once a call is up. */
type OpenVoiceDraft = (backend: 'skydive-reverse' | 'cua') => Promise<() => void>;

const patchComputer = (url: string, computerBackend: 'skydive-reverse' | 'cua') => fetch(url, {
  method: 'PATCH',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ settings: { computerControl: true, computerBackend } }),
});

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
export function useOpenHudConversation(openSession: OpenSession, openVoiceDraft: OpenVoiceDraft, openChat: () => ChatHudReturnTo | null) {
  const currentChat = useRef(openChat);
  currentChat.current = openChat;
  const showSession = useRef(openSession);
  showSession.current = openSession;
  const newVoiceChat = useRef(openVoiceDraft);
  newVoiceChat.current = openVoiceDraft;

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
    const stopTurbo = bridge?.onJarvisTurbo?.(({ returnTo: openedFrom, backend, messages, actions }) => {
      // Live opened by typing or by the shortcut names no chat: carry on in the one on screen.
      const returnTo = openedFrom ?? currentChat.current();
      void lines.flush().then(async () => {
        const prompt = switchResumePrompt(messages, actions, backend);
        if (returnTo && (messages.length || actions.length)) {
          await addTranscript({ returnTo, messages, actions, conversation: { source: 'chatgpt', id: '', title: '' } });
        }
        // Skyreverse is Codex's only, so Turbo from anywhere else carries on in a new Codex chat.
        if (!returnTo || (backend === 'skydive-reverse' && returnTo.provider !== 'codex')) {
          const after = await newVoiceChat.current(backend);
          requestVoiceResume({ sessionId: 'draft:codex', prompt, after });
          return;
        }
        const { provider } = returnTo;
        const saved = await patchComputer(`/api/session/${encodeURIComponent(returnTo.slug)}/${encodeURIComponent(returnTo.sessionId)}?provider=${provider}`, backend);
        if (!saved.ok) throw new Error((await saved.json().catch(() => null))?.error || 'Could not switch this chat to Jarvis voice.');
        requestVoiceResume({ sessionId: returnTo.sessionId, prompt });
        showSession.current({ docId: `conversation:${provider}:${returnTo.slug}/${returnTo.sessionId}`, kind: 'conversation', title: returnTo.title || (provider === 'claude' ? 'Claude' : 'Codex'), snippet: '' });
      }).catch((error) => window.alert(error instanceof Error ? error.message : String(error)));
    });
    return () => { stopLines?.(); stopTranscript?.(); stopTurbo?.(); void lines.flush(); };
  }, []);
}
