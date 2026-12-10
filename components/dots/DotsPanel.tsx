'use client';

import { useEffect, useRef } from 'react';
import { useTranslations } from 'next-intl';
import { ExternalLink, Minus } from 'lucide-react';
import type { ChatGptAppStatus, DotSummary } from '@/lib/dots/types';
import type { DotViewMessage } from './useDotsState';
import DotAvatar from './DotAvatar';
import DotsAppHint from './DotsAppHint';
import DotsComposer from './DotsComposer';
import DotsMessageList from './DotsMessageList';
import { openChatGpt } from './openChatGpt';
import styles from './dots.module.css';

interface DotsPanelProps {
  dot: DotSummary;
  dots: DotSummary[];
  messages: DotViewMessage[];
  awaiting: boolean;
  /** Title of the browser task the dot is running now. */
  runningActivity: string | null;
  chatgptApp: ChatGptAppStatus | null;
  appHintDismissed: boolean;
  onDismissAppHint: () => void;
  offline: boolean;
  closing: boolean;
  earlierState: 'idle' | 'loading' | 'done';
  unreadCount: (dotId: string) => number;
  onSelectDot: (dotId: string) => void;
  onSend: (text: string) => void;
  onRetry: (requestId: string) => void;
  onDiscard: (requestId: string) => void;
  onLoadEarlier: () => void;
  onClose: () => void;
}

/** The messenger-style conversation with one dot. */
export default function DotsPanel(props: DotsPanelProps) {
  const { dot, dots, messages, awaiting, runningActivity, chatgptApp, appHintDismissed, onDismissAppHint, offline, closing, earlierState, unreadCount, onSelectDot, onSend, onRetry, onDiscard, onLoadEarlier, onClose } = props;
  const t = useTranslations('dots');
  const rootRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && rootRef.current?.contains(document.activeElement)) {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const working = awaiting || !!runningActivity;
  const status = dot.paused
    ? t('statusPaused')
    : runningActivity ? t('statusBrowsing', { title: runningActivity })
      : awaiting ? t('statusWorking', { name: dot.name }) : t('statusReady');
  const showAppHint = !!chatgptApp?.installed && !chatgptApp.running && !appHintDismissed && !dot.paused;

  return (
    <section
      ref={rootRef}
      className={`${styles.panel}${closing ? ` ${styles.panelClosing}` : ''}`}
      aria-label={t('conversation', { name: dot.name })}
      data-toast-avoid
    >
      <header className={styles.panelHeader}>
        <DotAvatar dot={dot} size={34} working={working} />
        <div className={styles.panelTitle}>
          <span className={styles.panelName}>{dot.name}</span>
          <span className={`${styles.panelStatus}${working ? ` ${styles.panelStatusWorking}` : ''}`} title={status}>
            <span className={styles.statusLight} aria-hidden="true" /><span className={styles.statusText}>{status}</span>
          </span>
        </div>
        <button type="button" className={styles.iconButton} aria-label={t('openInChatGpt')} title={t('openInChatGpt')} onClick={() => void openChatGpt(!!chatgptApp?.installed)}>
          <ExternalLink size={15} strokeWidth={2.2} aria-hidden="true" />
        </button>
        <button type="button" className={styles.iconButton} aria-label={t('close')} title={t('close')} onClick={onClose}>
          <Minus size={16} strokeWidth={2.4} aria-hidden="true" />
        </button>
      </header>

      {dots.length > 1 && (
        <nav className={styles.switcher} aria-label={t('switcher')}>
          {dots.map((candidate) => {
            const unread = candidate.id === dot.id ? 0 : unreadCount(candidate.id);
            return (
              <button
                key={candidate.id}
                type="button"
                className={`${styles.switcherItem}${candidate.id === dot.id ? ` ${styles.switcherActive}` : ''}`}
                aria-pressed={candidate.id === dot.id}
                onClick={() => onSelectDot(candidate.id)}
              >
                <DotAvatar dot={candidate} size={18} />
                <span>{candidate.name}</span>
                {unread > 0 && <span className={styles.switcherBadge}>{unread}</span>}
              </button>
            );
          })}
        </nav>
      )}

      {offline && <div className={styles.offline} role="status">{t('offline')}</div>}
      {showAppHint && <DotsAppHint dotName={dot.name} awaiting={awaiting} onDismiss={onDismissAppHint} />}

      <DotsMessageList
        key={dot.id}
        dot={dot}
        messages={messages}
        awaiting={awaiting}
        earlierState={earlierState}
        onLoadEarlier={onLoadEarlier}
        onRetry={onRetry}
        onDiscard={onDiscard}
      />

      <DotsComposer dotName={dot.name} disabled={dot.paused} onSend={onSend} autoFocus={!closing} />
    </section>
  );
}
