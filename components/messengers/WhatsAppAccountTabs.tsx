'use client';

import { Plus } from 'lucide-react';
import type { KeyboardEvent } from 'react';
import type { WhatsAppAccountView } from './hooks/useWhatsAppAccounts';
import styles from './whatsapp-account-tabs.module.css';
import { useTranslations } from 'next-intl';

export function WhatsAppAccountTabs({
  accounts,
  selectedId,
  busy,
  onSelect,
  onAdd,
  panelId = 'whatsapp-account-panel',
}: {
  accounts: WhatsAppAccountView[];
  selectedId: string;
  busy: boolean;
  onSelect: (accountId: string) => void;
  onAdd?: () => void;
  panelId?: string;
}) {
  const t = useTranslations('botControl');
  const statusLabel = (state: WhatsAppAccountView['state']) => {
    if (state === 'ready') return t('accountStatusConnected');
    if (state === 'qr') return t('accountStatusScanQr');
    if (state === 'syncing') return t('accountStatusSyncing');
    if (state === 'loading' || state === 'authenticated') return t('accountStatusConnecting');
    if (state === 'stopping') return t('accountStatusStopping');
    if (state === 'disconnected' || state === 'auth_failure') return t('accountStatusError');
    return t('accountStatusStopped');
  };
  const move = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? accounts.length - 1
      : (index + (event.key === 'ArrowRight' ? 1 : -1) + accounts.length) % accounts.length;
    const id = accounts[next]?.id;
    if (!id) return;
    onSelect(id);
    event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
  };
  return (
    <div className={styles.wrap}>
      <div className={styles.tabs} role="tablist" aria-label={t('whatsappAccounts')}>
        {accounts.map((account, index) => (
          <button
            key={account.id}
            type="button"
            role="tab"
            aria-selected={account.id === selectedId}
            aria-controls={panelId}
            id={`whatsapp-account-tab-${account.id}`}
            tabIndex={account.id === selectedId ? 0 : -1}
            aria-label={`${account.label} · ${statusLabel(account.state)}`}
            title={statusLabel(account.state)}
            className={`${styles.tab}${account.id === selectedId ? ` ${styles.selected}` : ''}`}
            onClick={() => onSelect(account.id)}
            onKeyDown={(event) => move(event, index)}
          >
            <span className={styles.label}>{account.label}</span>
            <span className={styles.dot} data-state={account.state} aria-hidden="true" />
            <span className="sr-only">{statusLabel(account.state)}</span>
          </button>
        ))}
      </div>
      {onAdd ? (
        <button type="button" className={styles.add} disabled={busy} onClick={onAdd} aria-label={t('addWhatsappAccount')} title={t('addWhatsappAccount')}>
          <Plus size={14} strokeWidth={2.4} aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}
