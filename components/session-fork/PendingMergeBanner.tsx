'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { GitMerge } from 'lucide-react';
import { providerLabel } from '../session-workspace/providerInfo';
import type { Provider } from '../session-workspace/types';
import type { PendingMergeView } from './usePendingMerge';
import styles from './session-fork.module.css';

export function PendingMergeBanner({ merges, parentProvider, onDiscard }: {
  readonly merges: readonly PendingMergeView[];
  readonly parentProvider: Provider;
  readonly onDiscard: (forkId: string) => void;
}) {
  const ui = useTranslations('interfaceLabels');
  const [expanded, setExpanded] = useState<string | null>(null);
  return (
    <div className={styles.mergeBannerStack}>
      {merges.map((merge) => (
        <div key={merge.mergeId} className={styles.mergeBanner} role="status">
          <div className={styles.mergeBannerRow}>
            <GitMerge size={16} strokeWidth={2.3} aria-hidden="true" />
            <span className={styles.mergeBannerText}>
              Merged from {providerLabel(merge.child.provider)} · {merge.turnCount} turn{merge.turnCount === 1 ? '' : 's'} · shared with {providerLabel(parentProvider)} on your next message
            </span>
            <button type="button" onClick={() => setExpanded(expanded === merge.mergeId ? null : merge.mergeId)}>
              {expanded === merge.mergeId ? ui('hide') : ui('view')}
            </button>
            <button type="button" onClick={() => onDiscard(merge.forkId)}>{ui('discard')}</button>
          </div>
          {expanded === merge.mergeId && (
            <ol className={styles.mergePreview}>
              {merge.messages.map((message, index) => (
                <li key={index} data-role={message.role}>
                  <strong>{message.role === 'user' ? ui('you') : providerLabel(merge.child.provider)}</strong>
                  <p>{message.text}</p>
                </li>
              ))}
            </ol>
          )}
        </div>
      ))}
    </div>
  );
}
