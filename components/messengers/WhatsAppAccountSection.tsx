'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { LogOut, Trash2 } from 'lucide-react';
import { AppOverlay } from '../NativeViewOcclusion';
import styles from './whatsapp-account.module.css';

interface Props {
  accountId: string;
  label: string;
  linkedNumber: string | null;
  linked: boolean;
  onChanged: () => void;
  onRename: (label: string) => Promise<void>;
  onRemove: () => Promise<void>;
}
export default function WhatsAppAccountSection({
  accountId,
  label,
  linkedNumber,
  linked,
  onChanged,
  onRename,
  onRemove,
}: Props) {
  const t = useTranslations('botControl');
  const [confirm, setConfirm] = useState<'logout' | 'remove' | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);
  const [draft, setDraft] = useState(label);
  useEffect(() => setDraft(label), [label]);

  const saveLabel = async () => {
    const value = draft.trim();
    if (!value || value === label || busy) { setDraft(label); return; }
    setBusy(true);
    try { await onRename(value); setFailed(false); setMessage(''); }
    catch (error) { setFailed(true); setMessage(error instanceof Error ? error.message : t('accountRenameFailed')); setDraft(label); }
    finally { setBusy(false); }
  };

  const runConfirmed = async () => {
    if (!confirm) return;
    setBusy(true);
    setMessage('');
    try {
      if (confirm === 'remove') {
        await onRemove();
        setFailed(false);
        setMessage(t('accountRemoved'));
      } else {
        const response = await fetch('/api/bot', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'logout', accountId, confirm: true }),
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || data?.ok === false) throw new Error(data?.error || t('whatsappLogoutFailed'));
        setFailed(false);
        setMessage(data?.unlinkedFromPhone ? t('whatsappLoggedOut') : t('whatsappLoggedOutLocal'));
      }
    } catch (error) {
      setFailed(true);
      setMessage(error instanceof Error ? error.message : t('whatsappLogoutFailed'));
    } finally {
      setBusy(false);
      setConfirm(null);
      onChanged();
    }
  };

  const removing = confirm === 'remove';
  return (
    <div className={styles.section}>
      <div className={styles.head}>
        <label className={styles.label}>
          {t('accountName')}
          <input
            className={styles.nameInput}
            value={draft}
            maxLength={48}
            disabled={busy}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={() => void saveLabel()}
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.currentTarget.blur();
              if (event.key === 'Escape') { event.preventDefault(); setDraft(label); }
            }}
          />
        </label>
        <div className={styles.actions}>
          <button type="button" className={styles.logout} disabled={busy || !linked} onClick={() => setConfirm('logout')}>
            <LogOut size={13} strokeWidth={2.3} aria-hidden="true" />
            {t('whatsappLogout')}
          </button>
          {accountId !== 'legacy-default' ? (
            <button type="button" className={styles.logout} disabled={busy} onClick={() => setConfirm('remove')}>
              <Trash2 size={13} strokeWidth={2.3} aria-hidden="true" />
              {t('removeAccount')}
            </button>
          ) : null}
        </div>
      </div>
      <div className={`${styles.status}${failed ? ` ${styles.statusError}` : ''}`} role="status">
        {message || (linked ? linkedNumber ? t('linkedAs', { number: linkedNumber }) : t('whatsappAccountLinked') : t('whatsappAccountNone'))}
      </div>

      {confirm && (
        <AppOverlay className="qr-overlay" onClick={() => { if (!busy) setConfirm(null); }}>
          <div className="qr-card" role="alertdialog" aria-modal="true" aria-labelledby="whatsapp-account-confirm-title" aria-describedby="whatsapp-account-confirm-body" onClick={(event) => event.stopPropagation()}>
            <div className="qr-title" id="whatsapp-account-confirm-title">
              {removing ? t('removeAccountTitle', { name: label }) : t('whatsappLogoutTitle')}
            </div>
            <div className="qr-subtitle" id="whatsapp-account-confirm-body">
              {removing ? t('removeAccountBody', { name: label }) : t('whatsappLogoutBody')}
            </div>
            <button className="qr-dismiss" disabled={busy} onClick={() => void runConfirmed()}>
              {busy ? t('working') : removing ? t('removeAccountConfirm', { name: label }) : t('whatsappLogoutConfirm')}
            </button>
            <button className="qr-dismiss" disabled={busy} autoFocus onClick={() => setConfirm(null)}>
              {t('whatsappLogoutCancel')}
            </button>
          </div>
        </AppOverlay>
      )}
    </div>
  );
}
