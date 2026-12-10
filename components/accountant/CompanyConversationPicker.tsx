'use client';

import { useEffect, useRef, useState } from 'react';
import { AlertCircle, Check, History, LoaderCircle, X } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import type { AccountantConversationCandidate } from '@/lib/accountant-company-sessions';
import styles from './company-conversation-picker.module.css';

export function CompanyConversationPicker({
  accountId, groupId, expectedSessionId, disabled, onChanged,
}: {
  accountId: string;
  groupId: string;
  expectedSessionId: string | null;
  disabled: boolean;
  onChanged: () => Promise<void>;
}) {
  const t = useTranslations('accountant');
  const locale = useLocale();
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [selecting, setSelecting] = useState('');
  const [conversations, setConversations] = useState<AccountantConversationCandidate[]>([]);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  async function load() {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ view: 'conversations', accountId, groupId });
      const response = await fetch(`/api/accountant?${params}`, { cache: 'no-store' });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || t('conversationPickerLoadError'));
      setConversations(Array.isArray(body.conversations) ? body.conversations : []);
    } catch (cause) {
      setError(cause instanceof Error && cause.message !== 'company_not_found'
        ? cause.message : t('conversationPickerLoadError'));
    } finally {
      setLoading(false);
    }
  }

  async function toggle() {
    if (open) return setOpen(false);
    setOpen(true);
    await load();
  }

  async function select(conversation: AccountantConversationCandidate) {
    if (conversation.active || selecting) return;
    setSelecting(conversation.sessionId);
    setError('');
    try {
      const response = await fetch('/api/accountant', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'select_conversation', accountId, groupId,
          provider: conversation.provider, sessionId: conversation.sessionId, expectedSessionId,
        }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (body.error === 'session_changed') await onChanged();
        const errorKey = body.error === 'company_busy' ? 'conversationBusy'
          : body.error === 'worker_restart_required' ? 'conversationRestart'
            : body.error === 'session_changed' ? 'conversationChanged'
              : 'conversationPickerSelectError';
        throw new Error(t(errorKey));
      }
      setOpen(false);
      await onChanged();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('conversationPickerSelectError'));
    } finally {
      setSelecting('');
    }
  }

  const time = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' });
  return (
    <div ref={root} className={styles.root}>
      <button type="button" className={styles.trigger} disabled={disabled} aria-expanded={open}
        aria-haspopup="dialog" onClick={() => void toggle()}>
        <History size={15} />
        <span>{t('chooseConversation')}</span>
      </button>
      {open && (
        <div className={styles.panel} role="dialog" aria-label={t('conversationPickerTitle')}>
          <div className={styles.header}>
            <div><strong>{t('conversationPickerTitle')}</strong><p>{t('conversationPickerHint')}</p></div>
            <button type="button" className={styles.close} onClick={() => setOpen(false)} aria-label={t('cancel')}><X size={15} /></button>
          </div>
          <div className={styles.list}>
            {loading && <div className={styles.state}><LoaderCircle className="spin" size={17} />{t('loadingConversations')}</div>}
            {!loading && !error && conversations.length === 0 && <div className={styles.state}>{t('noExistingConversations')}</div>}
            {!loading && conversations.map((conversation) => (
              <button key={`${conversation.provider}:${conversation.sessionId}`} type="button"
                className={styles.row} data-active={conversation.active || undefined}
                disabled={conversation.active || !!selecting} onClick={() => void select(conversation)}>
                <span className={styles.rowIcon}>{selecting === conversation.sessionId
                  ? <LoaderCircle className="spin" size={15} /> : conversation.active ? <Check size={15} /> : <History size={15} />}</span>
                <span className={styles.copy}>
                  <span className={styles.title}>{conversation.title}</span>
                  <span className={styles.meta}>{time.format(new Date(conversation.mtime))} · {conversation.sessionId.slice(0, 8)}…</span>
                </span>
                {conversation.active && <span className={styles.badge}>{t('conversationCurrentBadge')}</span>}
                {!conversation.active && conversation.previous && <span className={styles.badge}>{t('conversationPreviousBadge')}</span>}
              </button>
            ))}
          </div>
          {error && <div className={styles.error} role="alert"><AlertCircle size={14} /><span>{error}</span>
            <button type="button" onClick={() => void load()}>{t('tryAgain')}</button></div>}
        </div>
      )}
    </div>
  );
}
