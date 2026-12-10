'use client';

import { memo } from 'react';
import { useTranslations } from 'next-intl';
import { UserMarkdownMessage as BaseUserMessage } from '@cortex/chat-markdown';

/** Cortex-bound user message: translated labels over the shared renderer. */
const UserMarkdownMessage = memo(function UserMarkdownMessage({ text, streaming = false }: { text: string; streaming?: boolean }) {
  const t = useTranslations('markdown');
  return <BaseUserMessage text={text} streaming={streaming} slots={{ labels: {
    plainText: t('plainText'),
    copyCode: t('copyCode'),
    showMore: t('showMore'),
    showLess: t('showLess'),
    showRaw: t('showRaw'),
    showRendered: t('showRendered'),
    copied: t('copied'),
    failed: t('failed'),
    copyMarkdown: t('copyMarkdown'),
    copyTsv: t('copyTsv'),
    table: t('table'),
    wrapLines: t('wrapLines'),
    truncateLines: t('truncateLines'),
    highlightPaused: t('highlightPaused'),
  } }} />;
});

export default UserMarkdownMessage;
