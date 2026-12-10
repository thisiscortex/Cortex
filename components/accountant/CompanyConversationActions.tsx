'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { AlertCircle, CheckCircle2, History, LoaderCircle, MessageSquare, MessageSquarePlus, X } from 'lucide-react';
import type { AccountantCompanySession } from '@/lib/accountant-company-sessions';
import styles from './company-conversation-actions.module.css';
import { whatsappAgentProviderLabel } from '@/lib/messengers/providers';
import { CompanyConversationPicker } from './CompanyConversationPicker';

type PendingAction = 'open-current' | 'open-previous' | 'reset' | null;

export function CompanyConversationActions({
  accountId, groupId, current, previous, productName, open, onChanged,
}: {
  accountId: string;
  groupId: string;
  current?: AccountantCompanySession;
  previous?: AccountantCompanySession;
  productName: string;
  open?: (session: AccountantCompanySession) => Promise<void>;
  onChanged: () => Promise<void>;
}) {
  const t = useTranslations('accountant');
  const root = useRef<HTMLDivElement>(null);
  const confirmAction = useRef<HTMLButtonElement>(null);
  const [pending, setPending] = useState<PendingAction>(null);
  const [confirming, setConfirming] = useState(false);
  const [resetSession, setResetSession] = useState<AccountantCompanySession>();
  const [error, setError] = useState('');
  const active = current?.sessionId === resetSession?.sessionId ? undefined : current;
  const older = resetSession && current?.sessionId === resetSession.sessionId ? resetSession : previous ?? resetSession;
  const waiting = !active && !!older;
  const provider = active ? whatsappAgentProviderLabel(active.provider) : '';

  useEffect(() => {
    if (!confirming) return;
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setConfirming(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setConfirming(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    const frame = requestAnimationFrame(() => confirmAction.current?.focus());
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [confirming]);

  useEffect(() => {
    if (active && resetSession && active.sessionId !== resetSession.sessionId) {
      setConfirming(false);
      setError('');
    }
  }, [active, resetSession]);

  async function openConversation(session: AccountantCompanySession, action: Exclude<PendingAction, 'reset' | null>) {
    if (!open || pending) return;
    setPending(action);
    setError('');
    try {
      await open(session);
    } catch {
      setError(t('conversationOpenError'));
    } finally {
      setPending(null);
    }
  }

  async function startNew() {
    if (!active || pending) return;
    setPending('reset');
    setError('');
    try {
      const response = await fetch('/api/accountant', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'new_conversation', accountId, groupId, sessionId: active.sessionId }),
      });
      const result = await response.json();
      if (!response.ok) {
        const errorKey = {
          company_busy: 'conversationBusy',
          worker_restart_required: 'conversationRestart',
          session_changed: 'conversationChanged',
        } as const;
        setError(t(errorKey[result.error as keyof typeof errorKey] ?? 'conversationError'));
        if (result.error === 'session_changed') await onChanged();
        return;
      }
      setResetSession(active);
      setConfirming(false);
      await onChanged();
    } catch {
      setError(t('conversationError'));
    } finally {
      setPending(null);
    }
  }

  async function refreshSelectedConversation() {
    setResetSession(undefined);
    setConfirming(false);
    setError('');
    await onChanged();
  }

  return (
    <div ref={root} className={styles.root} data-state={waiting ? 'waiting' : active ? 'active' : 'empty'}>
      <div className={styles.statusChip}>
        <span className={styles.statusIcon} aria-hidden="true">
          {waiting ? <MessageSquarePlus size={15} /> : active ? <CheckCircle2 size={15} /> : <MessageSquare size={15} />}
        </span>
        <span className={styles.statusCopy}>
          <strong>{waiting ? t('conversationPendingTitle') : active ? t('conversationCurrent') : t('conversationNoSession')}</strong>
          <small>{waiting ? t('conversationWaitingShort') : active ? t('conversationProvider', { provider }) : t('conversationNoSessionHint')}</small>
        </span>
      </div>

      <div className={styles.actions}>
        {open && active && (
          <button type="button" className={`${styles.button} ${styles.primary}`} disabled={pending !== null}
            onClick={() => void openConversation(active, 'open-current')}>
            {pending === 'open-current' ? <LoaderCircle className="spin" size={15} /> : <MessageSquare size={15} />}
            <span>{t('openConversationIn', { product: productName })}</span>
          </button>
        )}
        {active && (
          <button type="button" className={`${styles.button} ${styles.secondary}`} disabled={pending !== null}
            aria-expanded={confirming} aria-haspopup="dialog" onClick={() => { setError(''); setConfirming((value) => !value); }}>
            <MessageSquarePlus size={15} />
            <span>{t('newConversation')}</span>
          </button>
        )}
        {(active || older) && (
          <CompanyConversationPicker accountId={accountId} groupId={groupId}
            expectedSessionId={active?.sessionId ?? null} disabled={pending !== null || confirming}
            onChanged={refreshSelectedConversation} />
        )}
        {open && older && (
          <button type="button" className={styles.iconButton} disabled={pending !== null}
            aria-label={t('previousConversation')} title={t('previousConversation')}
            onClick={() => void openConversation(older, 'open-previous')}>
            {pending === 'open-previous' ? <LoaderCircle className="spin" size={15} /> : <History size={15} />}
          </button>
        )}
      </div>

      {confirming && active && (
        <div className={styles.confirmPanel} role="dialog" aria-modal="false" aria-labelledby="accountant-new-conversation-title">
          <button type="button" className={styles.closeConfirm} onClick={() => setConfirming(false)} aria-label={t('cancel')}><X size={14} /></button>
          <span className={styles.confirmIcon} aria-hidden="true"><MessageSquarePlus size={18} /></span>
          <div>
            <strong id="accountant-new-conversation-title">{t('conversationConfirmTitle')}</strong>
            <p>{t('conversationConfirmBody')}</p>
          </div>
          <div className={styles.confirmActions}>
            <button type="button" className={`${styles.button} ${styles.ghost}`} onClick={() => setConfirming(false)} disabled={pending !== null}>{t('cancel')}</button>
            <button ref={confirmAction} type="button" className={`${styles.button} ${styles.primary}`} onClick={() => void startNew()} disabled={pending !== null}>
              {pending === 'reset' ? <LoaderCircle className="spin" size={15} /> : <MessageSquarePlus size={15} />}
              {pending === 'reset' ? t('working') : t('conversationConfirmAction')}
            </button>
          </div>
        </div>
      )}

      <div className={styles.feedback} aria-live="polite" aria-atomic="true">
        {waiting && !error && <span className={styles.waiting}><CheckCircle2 size={14} />{t('conversationWaiting')}</span>}
        {error && <span className={styles.error} role="alert"><AlertCircle size={14} />{error}</span>}
      </div>
    </div>
  );
}
