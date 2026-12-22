'use client';

import { useEffect, useRef } from 'react';
import { getChatHudMainBridge } from '@/lib/chat-hud';

type OpenChat = (key: string, options: {
  title: string;
  meta: string;
  source: 'chatgpt';
  url: string;
  sendUrl: string;
}) => unknown;

/**
 * Closing the Jarvis HUD hands its ChatGPT conversation to the workspace: the
 * same open the sidebar and the ChatGPT popup do for a web conversation, which
 * reads and continues it with the account's own token.
 */
export function useOpenHudConversation(openChat: OpenChat) {
  const open = useRef(openChat);
  open.current = openChat;
  useEffect(() => getChatHudMainBridge()?.onOpenConversation?.((target) => {
    if (target?.source !== 'chatgpt' || !target.id) return;
    const url = `/api/codex/conversation/${encodeURIComponent(target.id)}`;
    open.current(`chatgpt:${target.id}`, { title: target.title || 'ChatGPT', meta: target.id, source: 'chatgpt', url, sendUrl: url });
  }), []);
}
