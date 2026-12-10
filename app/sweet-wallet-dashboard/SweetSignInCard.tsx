'use client';

import type { ReactNode } from 'react';
import { SWEET_AUTH_PROVIDERS, sweetAuthLaunchIsFresh, type SweetAuthProvider, type SweetWalletDashboardAuthStatus } from '@/lib/sweet-wallet-dashboard/auth-types';
import styles from './sweet-wallet-dashboard.module.css';

export function SweetSignInCard({ auth, appLabel, notice, onBegin, onUnavailable, showProgress, onCancel, cancelling, children }: {
  auth: SweetWalletDashboardAuthStatus | null;
  appLabel: string;
  notice: string | null;
  onBegin: (provider: SweetAuthProvider) => void;
  onUnavailable: (provider: SweetAuthProvider) => void;
  showProgress: boolean;
  onCancel: () => void;
  cancelling: boolean;
  children?: ReactNode;
}) {
  const waiting = auth?.state === 'waiting_for_browser';
  return (
    <div className={styles.authCard}>
      <div className={styles.authCardHead}>
        <div><span>Continue to</span><strong>Web3Intelligence Earning Dashboard · {appLabel}</strong></div>
        <small className={styles.authState}>{waiting && !showProgress ? 'Not completed' : (auth?.state || 'signed_out').replaceAll('_', ' ')}</small>
      </div>
      <div className={styles.authButtons}>
        {(Object.keys(SWEET_AUTH_PROVIDERS) as SweetAuthProvider[]).map((provider) => {
          const definition = SWEET_AUTH_PROVIDERS[provider];
          const status = auth?.providers[provider];
          const className = `${styles.signInButton} ${provider === 'apple' ? styles.appleButton : styles.googleButton}`;
          const content = <><b>{provider === 'apple' ? '●' : 'G'}</b><span>{waiting && auth.pendingProvider === provider ? `Finish ${definition.label} sign-in in your browser…` : definition.button}</span><i aria-hidden="true">↗</i></>;
          return status?.available && status.startPath && !waiting ? (
            <a key={provider} className={className} href={status.startPath} target="_blank" rel="noreferrer" onClick={(event) => {
              if (!auth || !sweetAuthLaunchIsFresh(auth)) {
                event.preventDefault();
                onUnavailable(provider);
                return;
              }
              onBegin(provider);
            }}>{content}</a>
          ) : (
            <button key={provider} type="button" className={className} onClick={() => onUnavailable(provider)} title={status?.reason || ''}>{content}</button>
          );
        })}
      </div>
      {waiting && showProgress ? children : null}
      {waiting && !showProgress ? <p className={styles.authHelp} role="status">Sign-in has not finished. Continue in your browser, or cancel this attempt to try again.</p> : null}
      {waiting ? <div className={styles.authActions}>
        <button type="button" className={styles.tertiary} disabled={cancelling || !auth.attemptId} onClick={onCancel}>
          {cancelling ? 'Cancelling…' : 'Cancel sign-in'}
        </button>
      </div> : null}
      {auth?.message || notice ? <div className={styles.authMessage} role="status">{auth?.message || notice}</div> : null}
      {(Object.keys(SWEET_AUTH_PROVIDERS) as SweetAuthProvider[]).map((provider) => auth?.providers[provider].reason ? (
        <small key={provider} className={styles.authHelp}>{auth.providers[provider].reason}</small>
      ) : null)}
    </div>
  );
}
