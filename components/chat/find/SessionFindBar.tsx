'use client';

import { ChevronDown, ChevronUp, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { SessionFind } from './useSessionFind';
import styles from './session-find.module.css';

/** Class for the transcript scroller so the match highlights paint inside it. */
export const sessionFindScopeClass = styles.scope;

const sessionFindHighlightStyles = `
.${styles.scope} ::highlight(cortex-session-find) {
  background-color: color-mix(in srgb, var(--cortex-warning-strong) 38%, transparent);
  color: inherit;
}
.${styles.scope} ::highlight(cortex-session-find-active) {
  background-color: var(--cortex-warning-strong);
  color: var(--cortex-ink);
}`;

/** Find bar for the open session's rendered transcript; state comes from `useSessionFind`. */
export function SessionFindBar({ find }: { find: SessionFind }) {
  const t = useTranslations('chat');
  if (!find.open) return null;
  const searched = !!find.query.trim();
  const status = !searched ? '' : find.total
    ? t('findCount', { current: find.active + 1, total: find.total })
    : t('findNoResults');
  return (
    <>
      <style>{sessionFindHighlightStyles}</style>
      <div className={styles.bar} role="search" aria-label={t('findLabel')}>
      <input
        ref={find.inputRef}
        className={styles.input}
        type="text"
        value={find.query}
        placeholder={t('findPlaceholder')}
        aria-label={t('findPlaceholder')}
        spellCheck={false}
        autoComplete="off"
        onChange={(event) => find.changeQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            if (event.shiftKey) find.previous();
            else find.next();
          } else if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            find.close();
          }
        }}
      />
      <span className={`${styles.status}${searched && !find.total ? ` ${styles.empty}` : ''}`} aria-live="polite">{status}</span>
      <button type="button" className={styles.action} onClick={find.previous} disabled={!find.total}
        aria-label={t('findPrevious')} title={t('findPrevious')}>
        <ChevronUp size={15} strokeWidth={2} aria-hidden />
      </button>
      <button type="button" className={styles.action} onClick={find.next} disabled={!find.total}
        aria-label={t('findNext')} title={t('findNext')}>
        <ChevronDown size={15} strokeWidth={2} aria-hidden />
      </button>
      <button type="button" className={styles.action} onClick={find.close}
        aria-label={t('findClose')} title={t('findClose')}>
        <X size={15} strokeWidth={2} aria-hidden />
      </button>
      </div>
    </>
  );
}
