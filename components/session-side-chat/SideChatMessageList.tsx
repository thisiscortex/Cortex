'use client';

import { useEffect, useRef } from 'react';
import { useTranslations } from 'next-intl';
import MarkdownMessage from '@/components/markdown/MarkdownMessage';
import type { SideChatMessage } from './sessionSideChatStore';
import styles from './session-side-chat.module.css';

/** User bubbles, streaming assistant Markdown and compact tool chips. */
export function SideChatMessageList({ messages, emptyText }: { messages: SideChatMessage[]; emptyText: string }) {
  const t = useTranslations('sessionSideChat');
  const listRef = useRef<HTMLDivElement>(null);
  // Whether the view follows new text; measured on scroll, before content grows.
  const followRef = useRef(true);
  const last = messages[messages.length - 1];
  const count = messages.length;

  // A new message (the user just sent) always brings the view back down.
  useEffect(() => {
    followRef.current = true;
  }, [count]);

  // Follow the reply while it streams, unless the user scrolled up to read.
  useEffect(() => {
    const list = listRef.current;
    if (list && followRef.current) list.scrollTop = list.scrollHeight;
  }, [count, last?.text, last?.tools.length]);

  const onScroll = () => {
    const list = listRef.current;
    if (list) followRef.current = list.scrollHeight - list.scrollTop - list.clientHeight < 80;
  };

  return (
    <div ref={listRef} className={styles.list} aria-live="polite" onScroll={onScroll}>
      {messages.length === 0 ? <p className={styles.empty}>{emptyText}</p> : null}
      {messages.map((message) => (message.role === 'user'
        ? <div key={message.id} className={styles.user}>{message.text}</div>
        : (
          <div key={message.id} className={styles.assistant}>
            {message.tools.length ? (
              <div className={styles.chips}>
                {message.tools.map((tool, index) => (
                  <span key={index} className={styles.chip} title={`${tool.tool} ${tool.detail}`.trim()}>
                    {tool.detail ? `${tool.tool} ${tool.detail}` : tool.tool}
                  </span>
                ))}
              </div>
            ) : null}
            {message.text
              ? <MarkdownMessage identity={`side-chat:${message.id}`} text={message.text} variant="compact" streaming={message.streaming} />
              : message.streaming ? <span className={styles.pending}>{t('thinking')}</span> : null}
            {message.interrupted ? <div className={styles.messageNote}>{t('interrupted')}</div> : null}
            {message.error ? <div className={styles.messageError} role="alert">{message.error}</div> : null}
          </div>
        )))}
    </div>
  );
}

export default SideChatMessageList;
