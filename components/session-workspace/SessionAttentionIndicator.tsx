'use client';

import { useTranslations } from 'next-intl';
import type { SessionAttention } from './hooks/useSessionAttention';
import styles from './SessionAttentionIndicator.module.css';

export function SessionAttentionIndicator({ attention }: { attention: SessionAttention }) {
  const ui = useTranslations('interfaceLabels');
  return (
    <span className={styles.root} data-session-attention={attention.kind} aria-label={ui('newAgentActivityValue', { value: attention.excerpt })}>
      <span className={styles.dot} aria-hidden="true" />
      <span className={styles.excerpt}>{attention.excerpt}</span>
    </span>
  );
}
