'use client';

import { useState } from 'react';
import { AppOverlay } from '../NativeViewOcclusion';
import styles from './telegram.module.css';
import { useTranslations } from 'next-intl';

interface Props {
  hint?: string;
  error?: string;
  onSubmit: (password: string) => Promise<boolean>;
  onCancel: () => void;
}

/**
 * Telegram two-step verification. The value is posted straight through to the
 * waiting sidecar and is never persisted, echoed, or logged — so this component
 * deliberately keeps no draft beyond the open dialog and clears it on submit.
 */
export default function TelegramPasswordPrompt({ hint, error, onSubmit, onCancel }: Props) {
  const t = useTranslations('telegram');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const submit = async () => {
    if (!password || submitting) return;
    setSubmitting(true);
    const ok = await onSubmit(password);
    setPassword('');
    setSubmitting(false);
    if (ok) onCancel();
  };

  return (
    <AppOverlay className="webhook-modal-overlay" onClick={onCancel} role="presentation">
      <div
        className="webhook-modal"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={t('promptAria')}
      >
        <div className="webhook-modal-head">
          <div>
            <div className="webhook-modal-title">{t('promptTitle')}</div>
            <div className="webhook-modal-subtitle">{t('promptSubtitle')}</div>
          </div>
        </div>

        <div className="control-row stacked">
          <span className="control-label">
            {t('promptCloudPwd')}{hint ? t('promptHint', { hint }) : ''}
          </span>
          <input
            className={styles.input}
            type="password"
            autoFocus
            autoComplete="off"
            value={password}
            placeholder={t('promptPlaceholder')}
            onChange={(e) => setPassword(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') void submit(); }}
          />
          <div className={styles.hint}>
            {t('promptDesc')}
          </div>
          {error ? <div className={styles.error}>{error}</div> : null}
        </div>

        <div className={styles.row}>
          <button type="button" className={styles.button} onClick={onCancel}>{t('btnCancel')}</button>
          <button
            type="button"
            className={`${styles.button} ${styles.buttonPrimary}`}
            disabled={!password || submitting}
            onClick={() => void submit()}
          >
            {submitting ? t('btnChecking') : t('btnSubmit')}
          </button>
        </div>
      </div>
    </AppOverlay>
  );
}
