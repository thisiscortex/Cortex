'use client';

import { ChevronDown, Mail } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import GmailThreadDialog from './GmailThreadDialog';
import { relativeTime, senderName } from './gmail-thread-format';
import { useGmailThreads, type GmailThreadSummary } from './useGmailThreads';
import styles from './gmail-threads.module.css';

/**
 * Gmail's group in the sidebar's Auto-reply tab, beside the WhatsApp and
 * Telegram conversations: one row per thread Auto-Reply answered or held for
 * review (read from `<data>/gmail-autoreply/`). A row opens the thread.
 */
export default function GmailThreadsGroup({ active, installed, onShown }: {
  active: boolean;
  installed: boolean;
  /** Whether the group is showing threads, so the tab can drop its empty message. */
  onShown?: (shown: boolean) => void;
}) {
  const t = useTranslations('gmailAutoReply');
  const { threads, refresh, seen, markSeen } = useGmailThreads(active && installed);
  const shown = installed && Boolean(threads?.length);
  useEffect(() => { onShown?.(shown); }, [onShown, shown]);
  const [collapsed, setCollapsed] = useState(false);
  const [open, setOpen] = useState<GmailThreadSummary | null>(null);
  if (!installed || !threads || threads.length === 0) return null;
  const unread = (thread: GmailThreadSummary) => (seen[thread.threadId] ?? 0) < thread.updatedAt;
  const unreadCount = threads.filter(unread).length;
  const openThread = (thread: GmailThreadSummary) => {
    markSeen(thread.threadId, thread.updatedAt);
    setOpen(thread);
  };

  return (
    <div className={styles.group}>
      <div className={`project-label${collapsed ? ' collapsed' : ''}`}>
        <button type="button" className={styles.toggle} aria-expanded={!collapsed} onClick={() => setCollapsed((value) => !value)}>
          <ChevronDown className="arrow" size={13} strokeWidth={2.3} aria-hidden="true" />
          <Mail className={styles.icon} size={13} strokeWidth={2.2} aria-hidden="true" />
          <span className="project-label-text">{t('threadsTitle')}</span>
          <span className={styles.count} data-unread={unreadCount > 0 || undefined}>{unreadCount > 0 ? unreadCount : threads.length}</span>
        </button>
      </div>
      {!collapsed && threads.map((thread) => (
        <div
          key={thread.threadId}
          className={`session-item${open?.threadId === thread.threadId ? ' active' : ''} ${styles.row}`}
          data-unread={unread(thread) || undefined}
          role="button"
          tabIndex={0}
          onClick={() => openThread(thread)}
          onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openThread(thread); } }}
        >
          <span className={`session-title ${styles.title}`}>
            {unread(thread) && <span className={styles.unread} role="img" aria-label={t('threadUnread')} />}
            {thread.subject || t('noSubject')}
          </span>
          <div className={`session-meta ${styles.meta}`}>
            {thread.needsReview && <span className={styles.reviewTag}>{t('threadStatus_review')}</span>}
            <span className={styles.sender}>{senderName(thread.from)}</span>
            <span className={styles.time}>{relativeTime(thread.updatedAt)}</span>
          </div>
        </div>
      ))}
      {open && (
        <GmailThreadDialog
          summary={open}
          onClose={() => setOpen(null)}
          onChanged={(updatedAt) => { markSeen(open.threadId, updatedAt); void refresh(); }}
        />
      )}
    </div>
  );
}
