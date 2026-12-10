'use client';

import { useCallback, useEffect, useState } from 'react';
import styles from './conversation-reply-control.module.css';
import { useTranslations } from 'next-intl';
import { whatsappAgentProviderLabel, type WhatsAppAgentProvider } from '@/lib/messengers/providers';

interface ConversationOwner {
  accountId: string;
  accountLabel: string;
  key: string;
  provider: WhatsAppAgentProvider;
  sessionId: string;
  name: string;
  active: boolean;
  multipleAccounts: boolean;
}
export function ConversationReplyControl({ provider, sessionId }: { provider: WhatsAppAgentProvider; sessionId: string }) {
  const t = useTranslations('botControl');
  const [owner, setOwner] = useState<ConversationOwner | null>(null);
  const [busy, setBusy] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [error, setError] = useState('');
  const [confirmation, setConfirmation] = useState('');

  const load = useCallback(async () => {
    try {
      const params = new URLSearchParams({ platform: 'whatsapp', provider, sessionId });
      const response = await fetch(`/api/messengers/contact-space?${params}`, { cache: 'no-store' });
      if (!response.ok) return setOwner(null);
      const body = await response.json();
      setOwner(body.conversation || null);
    } catch { setOwner(null); }
  }, [provider, sessionId]);

  useEffect(() => { void load(); }, [load]);

  const select = async () => {
    if (!owner || owner.active || busy) return;
    setBusy(true);
    setBlocked(false);
    setError('');
    setConfirmation('');
    try {
      const response = await fetch('/api/messengers/contact-space', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          platform: 'whatsapp',
          action: 'select_conversation',
          accountId: owner.accountId,
          key: owner.key,
          provider,
          sessionId,
        }),
      });
      const body = await response.json().catch(() => ({}));
      if (response.status === 409) {
        setBlocked(true);
        setError(t('contactReplying', { name: owner.name }));
        return;
      }
      if (!response.ok) throw new Error(body.error || t('switchConversationFailed'));
      setOwner((current) => current ? { ...current, active: true } : current);
      setConfirmation(t('conversationSelected', { name: owner.name, provider: whatsappAgentProviderLabel(provider) }));
      window.dispatchEvent(new Event('cortex:whatsapp-conversation-changed'));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('switchConversationFailed'));
    } finally { setBusy(false); }
  };

  if (!owner) return null;
  if (owner.active) return (
    <div className={styles.control}>
      <span className={styles.active}>{owner.multipleAccounts ? t('replyingHere', { account: owner.accountLabel }) : t('replyingHereSingle')}</span>
      {confirmation ? <span className={styles.confirmation} role="status">{confirmation}</span> : null}
    </div>
  );
  return (
    <div className={styles.control}>
      <button type="button" className={styles.button} disabled={busy} onClick={() => void select()}>
        {busy ? t('switchingConversation') : t('useProviderForReplies', { provider: whatsappAgentProviderLabel(provider) })}
      </button>
      {error ? (
        <span className={styles.error} role="status">
          {error}
          {blocked ? <button type="button" onClick={() => void select()}>{t('tryAgain')}</button> : null}
        </span>
      ) : null}
    </div>
  );
}
