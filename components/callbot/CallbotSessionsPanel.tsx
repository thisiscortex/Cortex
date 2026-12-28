'use client';

import { useTranslations } from 'next-intl';
import type { CallbotSession } from '@/lib/callbot-sessions';
import { timeAgo } from '../format';
import { HoverScrollTitle } from '../session-workspace/HoverScrollTitle';
import styles from './callbot.module.css';

export function CallbotSessionsPanel({ sessions, failed, onRetry, openId, onOpen }: {
  sessions: CallbotSession[] | null;
  failed: boolean;
  onRetry: () => void;
  openId: string | null;
  onOpen: (id: string) => void;
}) {
  const t = useTranslations('callbotTab');

  if (!sessions) {
    return failed
      ? <button type="button" className={styles.note} onClick={onRetry}>{t('loadFailed')}</button>
      : <p className={styles.note}>{t('loading')}</p>;
  }
  if (!sessions.length) return <p className={styles.note}>{t('empty')}</p>;

  return (
    <>
      {sessions.map((session) => (
        <div
          key={session.id}
          role="button"
          tabIndex={0}
          className={`session-item${openId === session.id ? ' active' : ''}`}
          onClick={() => onOpen(session.id)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            onOpen(session.id);
          }}
        >
          <HoverScrollTitle className="session-title" text={session.title} />
          <div className="session-meta">{timeAgo(session.startedAt)}</div>
        </div>
      ))}
    </>
  );
}
