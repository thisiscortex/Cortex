'use client';

import { useEffect, useRef } from 'react';
import { getChatHudMainBridge, type ChatHudTranscript } from '@/lib/chat-hud';
import type { EntityReference } from '@/lib/knowledge-graph/types';
import { requestVoiceResume, voiceResumePrompt } from '@/lib/voice/jarvis-live/voice-resume';

type OpenChat = (key: string, options: {
  title: string;
  meta: string;
  source: 'chatgpt';
  url: string;
  sendUrl: string;
}) => unknown;

type OpenSession = (ref: EntityReference) => void;

async function addTranscript({ returnTo, messages, actions }: ChatHudTranscript): Promise<boolean> {
  // The chat's last turn may still be finishing as its voice call ends.
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const response = await fetch('/api/voice/jarvis-transcript', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ slug: returnTo.slug, sessionId: returnTo.sessionId, messages, actions }),
    }).catch(() => null);
    if (response?.ok) return true;
    if (response?.status !== 409) break;
    await new Promise((resolve) => window.setTimeout(resolve, 3000));
  }
  console.error('[jarvis-live] The transcript could not be added to the chat.');
  return false;
}

/**
 * Closing the Jarvis HUD hands its ChatGPT conversation to the workspace: the
 * same open the sidebar and the ChatGPT popup do for a web conversation, which
 * reads and continues it with the account's own token.
 */
export function useOpenHudConversation(openChat: OpenChat, openSession: OpenSession) {
  const open = useRef(openChat);
  open.current = openChat;
  const showSession = useRef(openSession);
  showSession.current = openSession;

  // Jarvis was turned on from a chat by voice: its transcript goes into that chat.
  useEffect(() => getChatHudMainBridge()?.onJarvisTranscript?.((transcript) => {
    void addTranscript(transcript).then((added) => {
      const { returnTo, conversation, messages, actions } = transcript;
      if (added) {
        requestVoiceResume({ sessionId: returnTo.sessionId, prompt: voiceResumePrompt(messages, actions) });
        showSession.current({ docId: `conversation:codex:${returnTo.slug}/${returnTo.sessionId}`, kind: 'conversation', title: returnTo.title || 'Codex', snippet: '' });
        return;
      }
      // The transcript is not lost: show it where it was spoken.
      const url = `/api/codex/conversation/${encodeURIComponent(conversation.id)}`;
      open.current(`chatgpt:${conversation.id}`, { title: conversation.title || 'ChatGPT', meta: conversation.id, source: 'chatgpt', url, sendUrl: url });
    });
  }), []);

  useEffect(() => getChatHudMainBridge()?.onOpenConversation?.((target) => {
    if (target?.source !== 'chatgpt' || !target.id) return;
    const url = `/api/codex/conversation/${encodeURIComponent(target.id)}`;
    open.current(`chatgpt:${target.id}`, { title: target.title || 'ChatGPT', meta: target.id, source: 'chatgpt', url, sendUrl: url });
  }), []);
}
