'use client';

import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { MarkdownCopyButton } from '@cortex/chat-markdown';

/** A draft ChatGPT wrote for the user to reuse: titled card with one copy action. */
export default function ChatGptWriting({ title, body, children }: { title: unknown; body: unknown; children?: ReactNode }) {
  const t = useTranslations('markdown');
  return <div className="cortex-gpt-writing">
    <div className="cortex-gpt-writing-bar">
      <strong>{typeof title === 'string' ? title : ''}</strong>
      <MarkdownCopyButton icon text={typeof body === 'string' ? body : ''} label={t('copyDraft')} />
    </div>
    <div className="cortex-gpt-writing-body">{children}</div>
  </div>;
}
