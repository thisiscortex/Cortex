'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import type { WhatsAppAccountView } from './hooks/useWhatsAppAccounts';
import styles from './whatsapp-account-roles.module.css';

type Job = 'autoReply' | 'accountant';

async function postBot(body: Record<string, unknown>, fallback: string) {
  const response = await fetch('/api/bot', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data?.ok === false) throw new Error(data?.error || fallback);
}

/** True unless the account's saved provider is known to be signed out. */
async function providerSignedIn(accountId: string) {
  try {
    const [account, providers] = await Promise.all([
      fetch(`/api/bot?accountId=${encodeURIComponent(accountId)}`, { cache: 'no-store' }).then((res) => res.json()),
      fetch('/api/bot/auto-reply-default').then((res) => res.json()),
    ]);
    return !Array.isArray(providers?.active) || providers.active.includes(account?.settings?.defaultProvider);
  } catch {
    return true;
  }
}

/**
 * Which number does which job, switchable per account. With `onSelect` the rows
 * are also the account picker, so no separate tab strip is needed.
 */
export default function WhatsAppAccountRoles({
  accounts,
  selectedId,
  onChanged,
  onSelect,
}: {
  accounts: WhatsAppAccountView[];
  selectedId: string;
  onChanged: () => unknown;
  onSelect?: (accountId: string) => void;
}) {
  const t = useTranslations('whatsappRoles');
  const status = useTranslations('botControl');
  const [busy, setBusy] = useState<{ accountId: string; job: Job } | null>(null);
  const [failure, setFailure] = useState('');
  if (!accounts.length) return null;

  const toggle = async (account: WhatsAppAccountView, job: Job) => {
    const enabled = !account[job];
    setBusy({ accountId: account.id, job });
    setFailure('');
    try {
      if (job === 'autoReply' && enabled && !(await providerSignedIn(account.id))) {
        throw new Error(t('signInFirst'));
      }
      const action = job === 'autoReply' ? 'update_settings' : 'set_accountant';
      await postBot({ action, accountId: account.id, enabled }, t('failed'));
    } catch (error) {
      setFailure(`${account.label}: ${error instanceof Error ? error.message : t('failed')}`);
    } finally {
      await onChanged();
      setBusy(null);
    }
  };

  const jobSwitch = (account: WhatsAppAccountView, job: Job) => (
    <button
      type="button"
      role="switch"
      className={styles.switch}
      aria-checked={account[job]}
      aria-label={`${t(job)}: ${account.label}`}
      aria-busy={(busy?.accountId === account.id && busy.job === job) || undefined}
      disabled={busy !== null}
      onClick={() => void toggle(account, job)}
    />
  );

  const statusLabel = (state: WhatsAppAccountView['state']) => {
    if (state === 'ready') return status('accountStatusConnected');
    if (state === 'qr') return status('accountStatusScanQr');
    if (state === 'syncing') return status('accountStatusSyncing');
    if (state === 'loading' || state === 'authenticated') return status('accountStatusConnecting');
    if (state === 'stopping') return status('accountStatusStopping');
    if (state === 'disconnected' || state === 'auth_failure') return status('accountStatusError');
    return status('accountStatusStopped');
  };

  const identity = (account: WhatsAppAccountView) => (
    <>
      <span className={styles.dot} data-state={account.state} aria-hidden="true" />
      <span>
        <strong>{account.label}</strong>
        <small>
          {account.linkedNumber ? `+${account.linkedNumber} · ` : ''}
          {statusLabel(account.state)}
        </small>
      </span>
    </>
  );

  return (
    <section className={styles.roles} aria-label={t('title')}>
      <div className={styles.head}>
        <h3 className={styles.title}>{t('title')}</h3>
        <span>{t('autoReply')}</span>
        <span>{t('accountant')}</span>
      </div>
      <ul className={styles.list}>
        {accounts.map((account) => (
          <li key={account.id} className={styles.row} aria-current={account.id === selectedId || undefined}>
            {onSelect ? (
              <button
                type="button"
                className={styles.name}
                aria-pressed={account.id === selectedId}
                onClick={() => onSelect(account.id)}
              >
                {identity(account)}
              </button>
            ) : (
              <span className={styles.name}>{identity(account)}</span>
            )}
            {jobSwitch(account, 'autoReply')}
            {jobSwitch(account, 'accountant')}
          </li>
        ))}
      </ul>
      {failure ? <p className={styles.error} role="alert">{failure}</p> : null}
    </section>
  );
}
