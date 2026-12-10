'use client';

import { useState } from 'react';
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
  const [copiedCode, setCopiedCode] = useState('');
  return <>
    {open && <MetaModelApiSetupModal status={status} onClose={onClose} onChanged={onChanged}
      onSignIn={() => void login.start()} signInBusy={login.busy} signInError={login.error} />}
    {!open && (login.busy || login.error) && <section className={styles.card} aria-label="Meta sign-in" role="status">
      <strong>{login.busy ? 'Finish signing in with Meta' : 'Meta sign-in needs attention'}</strong>
      {login.snapshot?.deviceCode && <>
        <p>Confirm this code on the Meta page:</p>
        <button type="button" className={styles.code} onClick={() => {
          const code = login.snapshot?.deviceCode;
          if (code) void copyTextToClipboard(code).then(() => setCopiedCode(code)).catch(() => undefined);
        }} aria-label="Copy Meta sign-in code">{login.snapshot.deviceCode}<small>{copiedCode === login.snapshot.deviceCode ? 'Copied' : 'Copy'}</small></button>
      </>}
      {login.error && <p role="alert">{login.error}</p>}
      <div className={styles.actions}>
        {login.snapshot?.loginUrl && <button type="button" onClick={() => void login.reopen()}>Open sign-in page</button>}
        {!login.busy && <button type="button" onClick={() => void login.start()}>Try again</button>}
        <button type="button" onClick={() => void login.cancel()}>{login.busy ? 'Cancel sign-in' : 'Dismiss'}</button>
      </div>
    </section>}
  </>;
}
