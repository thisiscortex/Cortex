import { ExternalLink } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { activityTime, activityTimeFull } from './gmail-thread-format';
import type { GmailActivity } from './useGmailAutoReply';
import styles from './gmail-auto-reply.module.css';

type Tone = 'sent' | 'review' | 'skipped' | 'pending';

function outcome(status: string | undefined): { label: string; tone: Tone } {
  switch (status) {
    case 'drafted': return { label: 'outcomeDrafted', tone: 'pending' };
    case 'sent': return { label: 'outcomeSent', tone: 'sent' };
    case 'skipped':
    case 'skip': return { label: 'outcomeSkipped', tone: 'skipped' };
    case 'pending':
    case 'sending': return { label: 'outcomePending', tone: 'pending' };
    default: return { label: 'outcomeReview', tone: 'review' };
  }
}

/** Recent replies, newest first; subject and reason come from email, shown as text only. */
export default function GmailReplyResults({ rows, account, onOpenThread }: {
  rows: GmailActivity[];
  account: string | null;
  /** Gmail opens in the internal browser beside the app; the host closes its dialog. */
  onOpenThread?: () => void;
}) {
  const t = useTranslations('gmailAutoReply');
  const locale = useLocale();
  if (rows.length === 0) return <p className={styles.notice}>{t('noActivity')}</p>;
  return (
    <ul className={styles.entries}>
      {rows.map((row, index) => {
        const { label, tone } = outcome(row.status);
        const threadUrl = account && row.threadId && /^[a-zA-Z0-9_-]+$/.test(row.threadId)
          ? `https://mail.google.com/mail/u/?authuser=${encodeURIComponent(account)}#all/${row.threadId}` : null;
        return (
          <li key={row.id ?? row.messageId ?? index} className={styles.entry}>
            <span className={styles.pill} data-tone={tone}>{t(label)}</span>
            <div className={styles.entryText}>
              <strong>{row.subject || t('noSubject')}</strong>
              {row.reason && <span>{row.reason}</span>}
            </div>
            <div className={styles.entryAside}>
              {row.at !== undefined && (
                <time className={styles.entryTime} dateTime={new Date(row.at).toISOString()} title={activityTimeFull(row.at, locale)}>
                  {activityTime(row.at, locale)}
                </time>
              )}
              {threadUrl && (
                <a className={styles.open} href={threadUrl} target="_blank" rel="noopener noreferrer" aria-label={t('openThread')} onClick={onOpenThread}>
                  {t('openThread')}<ExternalLink size={12} aria-hidden="true" />
                </a>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
