'use client';

import { useMemo, type ReactNode } from 'react';
import type { ChatMessage } from '@/lib/types';
import { openExternalUrl } from '@/lib/browser-actions';
import { WebArtifactBoundary } from '../web-artifacts/WebArtifactContext';
import { withHtmlArtifacts } from '../web-artifacts/LatestHtmlArtifact';

/**
 * What a ChatGPT transcript needs around `ChatBody`: its attached widgets and
 * HTML previews. The main view and the side chat both render through this, so
 * they cannot drift apart. Other sources pass through untouched.
 */
export default function ChatGptTranscript({ source, conversationKey, messages, onOpenUrl = openExternalUrl, children }: {
  source: string | undefined;
  conversationKey: string;
  messages: ChatMessage[] | null;
  onOpenUrl?: (url: string) => void | Promise<void>;
  children: (messages: ChatMessage[] | null) => ReactNode;
}) {
  const chatGpt = source === 'chatgpt';
  const shown = useMemo(() => chatGpt ? withHtmlArtifacts(messages) : messages, [chatGpt, messages]);
  const widgets = useMemo(() => chatGpt ? messages?.flatMap(message => message.webArtifact?.widgets || []) : undefined, [chatGpt, messages]);
  if (!chatGpt) return <>{children(messages)}</>;
  const owner = conversationKey.startsWith('chatgpt:') ? conversationKey : `chatgpt:${conversationKey}`;
  return <WebArtifactBoundary owner={owner} inlineWidgets={widgets} onOpenUrl={onOpenUrl}>{children(shown)}</WebArtifactBoundary>;
}
