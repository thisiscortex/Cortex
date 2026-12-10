'use client';

import { useState } from 'react';
import type { ChatMarkdownSlots } from './slots';
import { resolveLabels } from './slots';
import MarkdownMessage from './MarkdownMessage';
import styles from './markdown.module.css';

export interface UserMarkdownMessageProps {
  text: string;
  streaming?: boolean;
  slots?: ChatMarkdownSlots;
}

export default function UserMarkdownMessage({ text, streaming = false, slots }: UserMarkdownMessageProps) {
  const labels = resolveLabels(slots);
  const [raw, setRaw] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const lines = text.split('\n');
  const long = lines.length > 25;
  const collapsed = long && !expanded;
  // Render only the preview so keyboard focus cannot enter clipped controls.
  // The parent message's Copy action still receives the complete source.
  const visibleText = collapsed ? lines.slice(0, 25).join('\n') + '\n' : text;
  const hasFormatting = long || /[`*_~|\[\]]|^(?:#{1,6}|>|[-+] |\d+[.)])|\n(?:#{1,6}|>|[-+] |\d+[.)] |\|)/m.test(text);
  return <div className={styles.userMessage}>
    <div>
      {raw ? <div className={styles.raw}>{visibleText}</div> : <MarkdownMessage text={visibleText} variant="user" streaming={streaming || collapsed} highlightSlashCommand slots={slots} />}
    </div>
    {hasFormatting ? <div className={styles.toolbar}>
      <button type="button" aria-pressed={raw} onClick={() => setRaw(!raw)}>{raw ? labels.showRendered : labels.showRaw}</button>
      {long ? <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? labels.showLess : labels.showMore}</button> : null}
    </div> : null}
  </div>;
}
