'use client';

import { useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import type { CallbotMessage, CallbotSession } from '@/lib/callbot-sessions';
import type { ChatMessage } from '@/lib/types';
import ChatView from '../ChatView';
import { useNativeViewOcclusion } from '../NativeViewOcclusion';
import styles from './callbot.module.css';

const REFRESH_MS = 5000;

/** One call, shown in the main area like a CLI session but read-only: without
 * `onSendMessage` the chat has no composer. */
export function CallbotChatPane({ session }: { session: CallbotSession }) {
  const t = useTranslations('callbotTab');
  const locale = useLocale();
  const [messages, setMessages] = useState<ChatMessage[] | null>(null);
  const [failed, setFailed] = useState(false);
  // The pane covers the workbench, so its native browser view must hide too.
  useNativeViewOcclusion(true);

  useEffect(() => {
    const controller = new AbortController();
    setMessages(null);
    setFailed(false);
    const load = () => fetch(`/api/callbot/sessions?id=${encodeURIComponent(session.id)}`, { cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(String(response.status));
        const data = await response.json() as { messages: CallbotMessage[] };
        setMessages(data.messages.map((message) => ({
          role: message.speaker === 'agent' ? 'assistant' : 'user',
          text: message.text,
          timestamp: message.timestamp,
        })));
        setFailed(false);
      })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    void load();
    // A call that is still running keeps adding lines.
    const timer = window.setInterval(() => { void load(); }, REFRESH_MS);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [session.id]);

  return (
    <div className={styles.pane}>
      <ChatView
        key={session.id}
        conversationKey={`callbot:${session.id}`}
        title={session.title}
        meta={new Date(session.startedAt).toLocaleString(locale)}
        source="callbot"
        assistantBrand="callbot"
        messages={messages}
        loading={!messages && !failed}
        error={failed && !messages ? t('transcriptFailed') : null}
        emptyText={t('noTranscript')}
      />
    </div>
  );
}
