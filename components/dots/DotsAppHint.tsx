'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { X } from 'lucide-react';
import { openChatGptApp } from './openChatGpt';
import styles from './dots.module.css';

interface DotsAppHintProps {
  dotName: string;
  /** A reply is expected; the hint then explains a slow answer. */
  awaiting: boolean;
  onDismiss: () => void;
}

/**
 * Shown while the ChatGPT desktop app is installed but closed: a dot's
 * reminders and scheduled tasks run in that app, so they wait until it opens.
 */
export default function DotsAppHint({ dotName, awaiting, onDismiss }: DotsAppHintProps) {
  const t = useTranslations('dots');
  const [opening, setOpening] = useState(false);
  const open = async () => {
    setOpening(true);
    await openChatGptApp();
    // The panel's next poll sees the app running and drops this hint.
    window.setTimeout(() => setOpening(false), 4_000);
  };
  return (
    <div className={styles.appHint} role="status">
      <span className={styles.appHintText}>{awaiting ? t('appClosedAwaiting', { name: dotName }) : t('appClosed', { name: dotName })}</span>
      <button type="button" className={styles.appHintButton} disabled={opening} onClick={() => void open()}>
        {opening ? t('appOpening') : t('openApp')}
      </button>
      <button type="button" className={styles.iconButton} aria-label={t('dismiss')} title={t('dismiss')} onClick={onDismiss}>
        <X size={13} strokeWidth={2.4} aria-hidden="true" />
      </button>
    </div>
  );
}
