'use client';

import { CheckCircle2, ExternalLink, FileText, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { AppOverlay } from '../NativeViewOcclusion';
import messengerStyles from '../messengers/messengers.module.css';
import { senderName } from './gmail-thread-format';
import { fetchGmailThread, resolveGmailThreadMessage, type GmailThread, type GmailThreadSummary } from './useGmailThreads';
import styles from './gmail-threads.module.css';

const THREAD_ID = /^[a-zA-Z0-9_-]{1,64}$/;

/**
 * One Gmail thread as a conversation: each incoming mail (an excerpt), then
 * what Cortex did with it — the reply it sent, or why it held it for review.
 * Email text is shown as plain text only.
 */
export default function GmailThreadDialog({ summary, onClose, onChanged }: {
  summary: GmailThreadSummary;
  onClose: () => void;
  /** The thread changed here (a held message was marked handled). */
  onChanged: (updatedAt: number) => void;
}) {
  const t = useTranslations('gmailAutoReply');
  const [thread, setThread] = useState<GmailThread | null | undefined>(undefined);
  const [resolving, setResolving] = useState<string | null>(null);
  const [resolveFailed, setResolveFailed] = useState(false);

  async function resolve(messageId: string) {
    setResolving(messageId);
    setResolveFailed(false);
    try {
      const next = await resolveGmailThreadMessage(summary.threadId, messageId);
      if (next) setThread(next);
      onChanged(Date.now());
    } catch {
      setResolveFailed(true);
    } finally {
      setResolving(null);
    }
  }

  useEffect(() => {
    let current = true;
    void fetchGmailThread(summary.threadId).then((value) => { if (current) setThread(value); }, () => { if (current) setThread(null); });
    return () => { current = false; };
  }, [summary.threadId, summary.updatedAt]);

  const gmailUrl = THREAD_ID.test(summary.threadId)
    ? `https://mail.google.com/mail/u/?authuser=${encodeURIComponent(summary.account)}#all/${summary.threadId}` : null;
  const time = (at: number) => new Date(at).toLocaleString();

  return (
    <AppOverlay className="webhook-modal-overlay" onClick={onClose} role="presentation">
      <div
        className={`webhook-modal ${messengerStyles.settingsModal}`}
        onClick={(event) => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={summary.subject || t('noSubject')}
      >
        <div className="webhook-modal-head">
          <div>
            <div className="webhook-modal-title">{summary.subject || t('noSubject')}</div>
            <div className="webhook-modal-subtitle">{t('threadSubtitle', { count: String(summary.count) })}</div>
          </div>
          <div className="bot-actions">
            {gmailUrl && (
              <a className={styles.openGmail} href={gmailUrl} target="_blank" rel="noopener noreferrer" onClick={onClose}>
                {t('openInGmail')}<ExternalLink size={12} aria-hidden="true" />
              </a>
            )}
            <button className="webhook-modal-close" onClick={onClose} type="button" aria-label={t('close')}>
              <X size={15} strokeWidth={2.4} aria-hidden="true" />
            </button>
          </div>
        </div>

        {thread === undefined ? <div className="webhook-modal-loading">{t('loading')}</div>
          : thread === null ? <div className="webhook-modal-loading">{t('threadUnavailable')}</div>
            : (
              <ol className={styles.conversation}>
                {thread.messages.map((message) => (
                  <li key={message.messageId} className={styles.turn}>
                    <div className={styles.incoming}>
                      <div className={styles.bubbleHead}>
                        <strong>{senderName(message.from) || t('unknownSender')}</strong>
                        <span>{time(message.receivedAt)}</span>
                      </div>
                      <p className={styles.bubbleText}>{message.excerpt || t('noBody')}</p>
                    </div>
                    {message.reply ? (
                      <div className={styles.outgoing}>
                        <div className={styles.bubbleHead}>
                          <strong>{t(message.status === 'drafted' ? 'threadDrafted' : 'threadReplied')}</strong>
                          <span>{time(message.handledAt)}</span>
                        </div>
                        <p className={styles.bubbleText}>{message.reply}</p>
                        {message.rule && (
                          <p className={styles.rule}><FileText size={11} aria-hidden="true" />{message.rule}</p>
                        )}
                      </div>
                    ) : message.resolvedAt ? (
                      <div className={styles.note} data-status="resolved">
                        <strong><CheckCircle2 size={12} aria-hidden="true" />{t('reviewResolved')}</strong>
                        <span>{time(message.resolvedAt)}</span>
                      </div>
                    ) : (
                      <div className={styles.note} data-status={message.status}>
                        <strong>{t(`threadStatus_${message.status}`)}</strong>
                        {message.reason && <span>{message.reason}</span>}
                        <span className={styles.noteHelp}>{t(message.status === 'unknown' ? 'reviewHelpUnknown' : 'reviewHelp')}</span>
                        <div className={styles.noteActions}>
                          {gmailUrl && (
                            <a className={styles.openGmail} href={gmailUrl} target="_blank" rel="noopener noreferrer" onClick={onClose}>
                              {t('reviewReplyInGmail')}<ExternalLink size={12} aria-hidden="true" />
                            </a>
                          )}
                          <button type="button" className={styles.resolve} disabled={resolving !== null}
                            onClick={() => void resolve(message.messageId)}>
                            {resolving === message.messageId ? t('reviewResolving') : t('reviewResolve')}
                          </button>
                        </div>
                        {resolveFailed && <span className={styles.noteError} role="alert">{t('requestError')}</span>}
                      </div>
                    )}
                  </li>
                ))}
              </ol>
            )}
        <p className={styles.footnote}>{t('threadFolderNote')}</p>
      </div>
    </AppOverlay>
  );
}
