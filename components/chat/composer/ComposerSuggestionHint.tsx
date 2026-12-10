'use client';

import { useTranslations } from 'next-intl';
import styles from './composer-suggestion.module.css';

/**
 * The visible half of a prompt suggestion: the textarea placeholder shows the
 * suggested text, and this chip tells how to take it (click works too).
 */
export function ComposerSuggestionHint({ id, text, onAccept }: { id: string; text: string; onAccept: () => void }) {
  const t = useTranslations('chat');
  return (
    <>
      <span id={id} className={styles.srOnly}>{t('suggestionLabel', { text })}</span>
      <button
        type="button"
        className={styles.hint}
        // Keep focus (and the caret) in the textarea.
        onMouseDown={(event) => event.preventDefault()}
        onClick={onAccept}
        aria-label={t('suggestionAccept')}
        title={t('suggestionAccept')}
      >
        <kbd className={styles.key}>Tab</kbd>
      </button>
    </>
  );
}
