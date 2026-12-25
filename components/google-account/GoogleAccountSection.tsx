'use client';

import { AlertTriangle, Calendar, CheckCircle2, FileSpreadsheet, FileText, HardDrive, KeyRound, Lock, Mail } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, type ReactNode } from 'react';
import GoogleProjectPicker from './GoogleProjectPicker';
import GoogleSetupProgress from './GoogleSetupProgress';
import { useGoogleAccount, type GoogleService } from './useGoogleAccount';
import styles from './google-account.module.css';

const SERVICES: { key: GoogleService; icon: ReactNode }[] = [
  { key: 'gmail', icon: <Mail size={13} aria-hidden="true" /> },
  { key: 'drive', icon: <HardDrive size={13} aria-hidden="true" /> },
  { key: 'sheets', icon: <FileSpreadsheet size={13} aria-hidden="true" /> },
  { key: 'docs', icon: <FileText size={13} aria-hidden="true" /> },
  { key: 'calendar', icon: <Calendar size={13} aria-hidden="true" /> },
];

/** Says which step the wizard handed to the user (a scanner step label). */
function assistKey(step = '') {
  if (step.includes('support-email')) return 'assistSupportEmail';
  if (step.includes('project')) return 'assistProject';
  return 'assistStep';
}

async function requestInternalBrowser(url: string) {
  window.dispatchEvent(new CustomEvent('cortex:google-consent-open', { detail: { url } }));
}

export default function GoogleAccountSection({ onOpenInternalBrowser = requestInternalBrowser, autoConnect = false }: {
  onOpenInternalBrowser?: (url: string) => Promise<void>;
  /** Starts Connect on its own once, when the caller already asked for it (e.g. from a chooser). */
  autoConnect?: boolean;
}) {
  const t = useTranslations('googleAccount');
  const account = useGoogleAccount(onOpenInternalBrowser);
  const { status, setup, busy, copied, connect, disconnect, showGoogle, chooseProject, copyError } = account;
  const connected = status?.state === 'connected';
  const autoStarted = useRef(false);
  useEffect(() => {
    if (!autoConnect || autoStarted.current || !status || status.state === 'connected') return;
    autoStarted.current = true;
    void connect();
  }, [autoConnect, status, connect]);
  const preparing = setup?.phase === 'preparing' || setup?.phase === 'ready' && busy;
  const required = setup?.phase === 'sign-in' || setup?.phase === 'terms' || setup?.phase === 'assist' ? setup.phase
    : status?.state === 'action-required' ? 'consent' : null;
  const projects = setup?.phase === 'choose-project' ? setup.projects ?? [] : [];
  const error = account.error ?? (status?.state === 'error' ? status.error : undefined);
  const accountInitial = status?.account?.trim().charAt(0).toUpperCase() || 'G';
  const missing = new Set(status?.missing ?? []);

  function accessLabel(list: GoogleService[]) {
    if (list.length !== 1) return t('allowMore');
    return t('allowService', { service: t(list[0]) });
  }

  function errorText(code: string) {
    if (code === 'google_revoke_failed') return t('disconnectFailed');
    if (code === 'google_setup_failed_project_limit') return t('projectLimitNone');
    return t('failed');
  }

  const services = (showGranted: boolean) => (
    <ul className={styles.services} aria-label={t('servicesLabel')}>
      {SERVICES.map(({ key, icon }) => {
        const granted = showGranted && !missing.has(key);
        return (
          <li key={key} className={styles.service} data-granted={granted || undefined}>
            {granted ? <CheckCircle2 size={13} aria-hidden="true" /> : icon}
            {t(key)}
          </li>
        );
      })}
    </ul>
  );

  let body: ReactNode;
  if (error) {
    body = <>
      <div className={styles.callout} data-tone="danger" role="alert">
        <AlertTriangle size={18} aria-hidden="true" />
        <p>{errorText(error)}</p>
      </div>
      <div className={styles.actions}>
        <button type="button" className={styles.primary} disabled={busy}
          onClick={() => void (error === 'google_revoke_failed' ? disconnect() : connect())}>{t('retry')}</button>
        <button type="button" className={styles.secondary} onClick={() => void copyError(error)}>{copied ? t('copied') : t('copyError')}</button>
      </div>
    </>;
  } else if (projects.length > 0) {
    body = <GoogleProjectPicker projects={projects} onChoose={(projectId) => void chooseProject(projectId)} />;
  } else if (required) {
    body = <>
      {required === 'sign-in' && <GoogleSetupProgress progress={setup?.progress ?? 0} signingIn />}
      {required === 'assist' && <GoogleSetupProgress progress={setup?.progress ?? 0} />}
      <div className={styles.callout} data-tone="info" role="status">
        <KeyRound size={18} aria-hidden="true" />
        <div>
          <p>{t(required === 'sign-in' ? 'signIn' : required === 'terms' ? 'terms' : required === 'assist' ? assistKey(setup?.reason) : 'consent')}</p>
          {required === 'consent' && <p className={styles.caption}>{t('consentUnverified')}</p>}
        </div>
      </div>
      <button type="button" className={styles.primary} disabled={busy} onClick={() => void showGoogle(required)}>{t('openGoogle')}</button>
    </>;
  } else if (preparing) {
    body = <>
      <p className={styles.lead} role="status">{t('preparing')}</p>
      <GoogleSetupProgress progress={setup?.progress ?? 0} />
      <p className={styles.caption}>{t('preparingHint')}</p>
    </>;
  } else if (!status) {
    body = <p className={styles.lead} role="status">{t('checking')}</p>;
  } else if (connected) {
    body = <>
      <div className={styles.account} role="status">
        <span className={styles.avatar} aria-hidden="true">{accountInitial}</span>
        <span className={styles.accountText}>
          <strong>{status.account}</strong>
          <span>{t('connected')}</span>
        </span>
        <CheckCircle2 className={styles.accountCheck} size={18} aria-hidden="true" />
      </div>
      {services(true)}
      <div className={styles.actions}>
        {status.missing.length > 0 && (
          <button type="button" className={styles.primary} disabled={busy} onClick={() => void connect()}>{accessLabel(status.missing)}</button>
        )}
        <button type="button" disabled={busy} className={styles.secondary} onClick={() => void disconnect()}>{t('disconnect')}</button>
      </div>
    </>;
  } else {
    body = <>
      <div className={styles.hero}>
        <span className={styles.heroMark} aria-hidden="true"><Mail size={20} /></span>
        <div>
          <strong className={styles.heroTitle}>{t('heroTitle')}</strong>
          <p className={styles.heroText}>{t('description')}</p>
        </div>
      </div>
      {services(false)}
      <button type="button" className={styles.primary} disabled={busy} onClick={() => void connect()}>{t('connect')}</button>
      <p className={styles.caption}>
        {t.rich('dataPolicy', {
          policy: (chunks) => <a href="https://developers.google.com/terms/api-services-user-data-policy" target="_blank" rel="noopener noreferrer">{chunks}</a>,
        })}
      </p>
    </>;
  }

  return (
    <section className={styles.panel} aria-label={t('title')} aria-busy={!status || busy || preparing}>
      {body}
      <p className={styles.privacy}><Lock size={12} aria-hidden="true" />{t('localOnly')}</p>
    </section>
  );
}
