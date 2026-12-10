'use client';

import { CheckCircle2, LogOut } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { AppOverlay } from '../NativeViewOcclusion';
import accountStyles from '../messengers/whatsapp-account.module.css';
import styles from './gmail-auto-reply.module.css';

interface Props {
  /** The connected Google account, or null when Gmail is not connected. */
  account: string | null;
  /** Turns Auto-Reply off before the account goes away. */
  beforeDisconnect: () => Promise<void>;
  /** Re-read Gmail status after the account changed. */
  onChanged: () => void;
}

/**
 * The Google account in the Gmail settings, laid out like WhatsApp's account
 * section: who is connected and a confirmed Disconnect.
 */
export default function GmailAccountSection({ account, beforeDisconnect, onChanged }: Props) {
  const t = useTranslations('gmailAutoReply');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function disconnect() {
    setBusy(true);
    setFailed(false);
    try {
      await beforeDisconnect();
      const response = await fetch('/api/google-account', {
        method: 'POST',
        cache: 'no-store',
        headers: { 'x-cortex-google-account': '1', 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'disconnect' }),
      });
      if (!response.ok) throw new Error('google_revoke_failed');
      // Forget the browser's Google sign-in so the next connect asks for an account.
      const native = (window as Window & { claudeSessions?: { googleAccountSetup?: { clearSession?: () => Promise<unknown> } } }).claudeSessions?.googleAccountSetup;
      await native?.clearSession?.().catch(() => undefined);
      window.dispatchEvent(new Event('cortex:google-account-changed'));
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
      setConfirmOpen(false);
      onChanged();
    }
  }

  return (
    <div className={accountStyles.section}>
      <div className={accountStyles.head}>
        <span className={accountStyles.label}>{t('googleAccount')}</span>
        <button type="button" className={accountStyles.logout} disabled={busy} onClick={() => setConfirmOpen(true)}>
          <LogOut size={13} strokeWidth={2.3} aria-hidden="true" />
          {t('googleDisconnect')}
        </button>
      </div>
      <div className={styles.accountLine} role="status">
        <span className={styles.accountAvatar} aria-hidden="true">{account?.trim().charAt(0).toUpperCase() || 'G'}</span>
        <span className={styles.accountText}>
          <strong>{account ?? t('connected')}</strong>
          <span>{t('accountCanSend')}</span>
        </span>
        <CheckCircle2 className={styles.accountCheck} size={16} aria-hidden="true" />
      </div>
      {failed && <div className={`${accountStyles.status} ${accountStyles.statusError}`} role="alert">{t('googleDisconnectFailed')}</div>}

      {confirmOpen && (
        <AppOverlay className="qr-overlay" onClick={() => { if (!busy) setConfirmOpen(false); }}>
          <div
            className="qr-card"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="gmail-disconnect-title"
            aria-describedby="gmail-disconnect-body"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="qr-title" id="gmail-disconnect-title">{t('googleDisconnectTitle')}</div>
            <div className="qr-subtitle" id="gmail-disconnect-body">{t('googleDisconnectBody')}</div>
            <button className="qr-dismiss" disabled={busy} onClick={() => void disconnect()}>
              {busy ? t('googleDisconnecting') : t('googleDisconnectConfirm')}
            </button>
            <button className="qr-dismiss" disabled={busy} autoFocus onClick={() => setConfirmOpen(false)}>
              {t('googleDisconnectCancel')}
            </button>
          </div>
        </AppOverlay>
      )}
    </div>
  );
}
