import React from 'react';
import MarkdownMessage, { type MarkdownMessageProps } from './markdown/MarkdownMessage';

/** Relative "x ago" label from a timestamp (ms number or date string). */
export function timeAgo(val: string | number | undefined): string {
  const ms = typeof val === 'number' ? val : new Date(val ?? '').getTime();
  if (!ms || isNaN(ms)) return '';
  const diff = Date.now() - ms;
  if (diff < 60000) return 'just now';
  if (diff < 3600000) return Math.floor(diff / 60000) + 'm ago';
  if (diff < 86400000) return Math.floor(diff / 3600000) + 'h ago';
  return Math.floor(diff / 86400000) + 'd ago';
}

/** Compatibility entry point for compact chat surfaces. */
export function formatText(
  text: string,
  highlightSlashCommand = false,
  options: Pick<MarkdownMessageProps, 'streaming' | 'variant'> = {},
): React.ReactNode {
  return <MarkdownMessage text={text} highlightSlashCommand={highlightSlashCommand} variant="compact" {...options} />;
}
