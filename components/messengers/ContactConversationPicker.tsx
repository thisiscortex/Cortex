'use client';

import { useLocale, useTranslations } from 'next-intl';
import { AlertCircle, Check, History, LoaderCircle, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { WhatsAppConversationCandidate } from '@/lib/messengers/whatsapp-conversations';
import type { WhatsAppAgentProvider } from '@/lib/messengers/providers';
import styles from './contact-conversation-picker.module.css';

export function ContactConversationPicker({
  accountId, contactKey, provider, expectedSessionId, disabled, onOpen, onChanged,
}: {
  accountId: string;
  contactKey: string;
  provider: WhatsAppAgentProvider;
  expectedSessionId: string | null;
  disabled: boolean;
  onOpen: () => void;
  onChanged: () => Promise<void>;
}) {
  const t = useTranslations('contactBlacklist');
  const locale = useLocale();
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [selecting, setSelecting] = useState('');
  const [conversations, setConversations] = useState<WhatsAppConversationCandidate[]>([]);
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
      const params = new URLSearchParams({
        platform: 'whatsapp', accountId, view: 'conversations', key: contactKey, provider,
      });
      const response = await fetch(`/api/messengers/contact-space?${params}`, { cache: 'no-store' });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(t('conversationPickerLoadError'));
      setConversations(Array.isArray(body.conversations) ? body.conversations : []);
    } catch {
      setError(t('conversationPickerLoadError'));
    } finally {
      setLoading(false);
    }
  }

  async function toggle() {
    if (open) return setOpen(false);
    onOpen();
    setOpen(true);
    await load();
  }

  async function select(conversation: WhatsAppConversationCandidate) {
    if (conversation.active || selecting) return;
    setSelecting(conversation.sessionId);
    setError('');
    try {
      const response = await fetch('/api/messengers/contact-space', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          platform: 'whatsapp', accountId, key: contactKey, action: 'select_conversation',
          provider, sessionId: conversation.sessionId, expectedSessionId,
        }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error === 'conversation_changed'
        ? t('conversationChanged') : body.error || t('conversationPickerSelectError'));
      setOpen(false);
      await onChanged();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('conversationPickerSelectError'));
    } finally {
      setSelecting('');
    }
  }

  const formatter = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' });
  return (
    <div ref={root} className={styles.root}>
      <button type="button" className={styles.trigger} disabled={disabled} aria-expanded={open}
        aria-haspopup="dialog" onClick={() => void toggle()}>
        <History size={13} strokeWidth={2.2} aria-hidden="true" />{t('chooseConversation')}
      </button>
      {open && (
        <div className={styles.panel} role="dialog" aria-label={t('conversationPickerTitle')}>
          <div className={styles.header}>
            <div><strong>{t('conversationPickerTitle')}</strong><span>{t('conversationPickerHint')}</span></div>
            <button type="button" className={styles.close} onClick={() => setOpen(false)} aria-label={t('cancel')}><X size={14} /></button>
          </div>
          <div className={styles.list}>
            {loading && <div className={styles.state}><LoaderCircle className="spin" size={16} />{t('loadingConversations')}</div>}
            {!loading && !error && conversations.length === 0 && <div className={styles.state}>{t('noExistingConversations')}</div>}
            {!loading && conversations.map((conversation) => (
              <button key={conversation.sessionId} type="button" className={styles.row}
                data-active={conversation.active || undefined} disabled={conversation.active || !!selecting}
                onClick={() => void select(conversation)}>
                <span className={styles.icon}>{selecting === conversation.sessionId
                  ? <LoaderCircle className="spin" size={14} /> : conversation.active ? <Check size={14} /> : <History size={14} />}</span>
                <span className={styles.copy}><strong>{conversation.title}</strong>
                  <span>{formatter.format(new Date(conversation.mtime))} · {conversation.sessionId.slice(0, 8)}…</span></span>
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
