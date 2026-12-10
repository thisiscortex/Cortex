'use client';

import type { SessionAttention } from './hooks/useSessionAttention';
import styles from './SessionAttentionIndicator.module.css';

export function SessionAttentionIndicator({ attention }: { attention: SessionAttention }) {
  return (
    <span className={styles.root} data-session-attention={attention.kind} aria-label={`New agent activity: ${attention.excerpt}`}>
      <span className={styles.dot} aria-hidden="true" />
      <span className={styles.excerpt}>{attention.excerpt}</span>
    </span>
  );
}
