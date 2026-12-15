'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { copyTextToClipboard } from '@/lib/browser-actions';
import { MetaModelApiSetupModal } from '../session-workspace/MetaModelApiSetupModal';
import type { MetaModelApiStatus } from '../session-workspace/types';
import { useMuseCodeLogin } from './useMuseCodeLogin';
import styles from './muse-code-login.module.css';

export default function MuseCodeLoginFlow({ open, status, onClose, onChanged, onOpenInternalBrowser, onCloseInternalBrowser }: {
  open: boolean;
  status: MetaModelApiStatus | null;
  onClose: () => void;
  onChanged: () => Promise<void>;
  onOpenInternalBrowser: (url: string) => Promise<void>;
  onCloseInternalBrowser: () => Promise<void>;
}) {
  const login = useMuseCodeLogin({ onDismissSetup: onClose, onConnected: onChanged,
    onOpenBrowser: onOpenInternalBrowser, onCloseBrowser: onCloseInternalBrowser });
  const t = useTranslations('providerOnboarding');
  const [copiedCode, setCopiedCode] = useState('');
  return <>
    {open && <MetaModelApiSetupModal status={status} onClose={onClose} onChanged={onChanged}
      onSignIn={() => void login.start()} signInBusy={login.busy} signInError={login.error} />}
    {!open && (login.busy || login.error) && <section className={styles.card} aria-label={t('metaSignInAria')} role="status">
      <strong>{login.busy ? t('metaFinishSignIn') : t('metaNeedsAttention')}</strong>
      {login.snapshot?.deviceCode && <>
        <p>{t('metaConfirmCode')}</p>
        <button type="button" className={styles.code} onClick={() => {
          const code = login.snapshot?.deviceCode;
          if (code) void copyTextToClipboard(code).then(() => setCopiedCode(code)).catch(() => undefined);
        }} aria-label={t('metaCopyCodeAria')}>{login.snapshot.deviceCode}<small>{copiedCode === login.snapshot.deviceCode ? t('copied') : t('copy')}</small></button>
      </>}
      {login.error && <p role="alert">{login.error}</p>}
      <div className={styles.actions}>
        {login.snapshot?.loginUrl && <button type="button" onClick={() => void login.reopen()}>{t('metaOpenPage')}</button>}
        {!login.busy && <button type="button" onClick={() => void login.start()}>{t('tryAgain')}</button>}
        <button type="button" onClick={() => void login.cancel()}>{login.busy ? t('metaCancel') : t('dismiss')}</button>
      </div>
    </section>}
  </>;
}
