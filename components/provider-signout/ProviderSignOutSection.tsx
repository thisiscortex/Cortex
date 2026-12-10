'use client';

import { useCallback, useEffect, useState } from 'react';
import { LoaderCircle, LogOut, UserRound } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { PROVIDER_SIGNED_OUT_EVENT } from './events';
import styles from './provider-signout.module.css';

type Provider = 'claude' | 'codex' | 'antigravity' | 'grok' | 'kimi' | 'meta';

interface LoginState {
  provider: Provider;
  loggedIn: boolean | null;
  installed: boolean;
  error?: string;
}

const PROVIDERS: Provider[] = ['claude', 'codex', 'antigravity', 'grok', 'kimi', 'meta'];
const LABELS: Record<Provider, string> = {
  claude: 'Claude',
  codex: 'Codex',
  antigravity: 'Antigravity',
  grok: 'Grok Build',
  kimi: 'Kimi Code',
  meta: 'Muse Code',
};
const INTENT_HEADERS = { 'Content-Type': 'application/json', 'x-cortex-provider-signout': '1' };

function isLoginState(value: unknown, provider: Provider): value is LoginState {
  if (!value || typeof value !== 'object') return false;
  const row = value as Partial<LoginState>;
  return row.provider === provider
    && (row.loggedIn === null || typeof row.loggedIn === 'boolean')
    && typeof row.installed === 'boolean';
}

function ProviderSignOutRow({ provider }: { provider: Provider }) {
  const t = useTranslations('settings');
  const [state, setState] = useState<LoginState | null>(null);
  const [loading, setLoading] = useState(true);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch(`/api/provider-signout/${provider}`, { cache: 'no-store' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !isLoginState(data, provider)) throw new Error(typeof data.error === 'string' ? data.error : t('providerSignOutLoadError'));
      setState(data);
      setError(null);
    } catch (cause) {
      setState(null);
      setError(cause instanceof Error ? cause.message : t('providerSignOutLoadError'));
    } finally {
      setLoading(false);
    }
  }, [provider, t]);

  useEffect(() => { void load(); }, [load]);

  const signOut = async () => {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/provider-signout/${provider}`, { method: 'POST', headers: INTENT_HEADERS, cache: 'no-store' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !isLoginState(data, provider)) throw new Error(typeof data.error === 'string' ? data.error : t('providerSignOutError'));
      setState(data);
      window.dispatchEvent(new CustomEvent(PROVIDER_SIGNED_OUT_EVENT, { detail: { provider } }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('providerSignOutError'));
      void load();
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  };

  const statusText = loading
    ? t('providerSignOutChecking')
    : !state
      ? t('providerSignOutUnknown')
      : !state.installed
        ? t('providerSignOutNotInstalled')
        : state.loggedIn === true
          ? t('providerSignOutSignedIn')
          : state.loggedIn === false
            ? t('providerSignOutSignedOut')
            : t('providerSignOutUnknown');

  const canSignOut = !loading && !busy && state?.installed === true && state.loggedIn !== false;

  return (
    <div className={styles.row} aria-busy={loading || busy}>
      <div className={styles.head}>
        <div className={styles.identity}>
          <span className={styles.icon} aria-hidden="true"><UserRound size={14} /></span>
          <div className={styles.text}>
            <div className={styles.name}>{LABELS[provider]}</div>
            <div className={styles.status} role="status" title={statusText}>{statusText}</div>
          </div>
        </div>
        <div className={styles.actions}>
          {(loading || busy) && <LoaderCircle className={styles.spinner} size={14} aria-hidden="true" />}
          {confirming ? (
            <>
              <button type="button" className={styles.secondary} disabled={busy} onClick={() => setConfirming(false)}>
                {t('providerSignOutCancel')}
              </button>
              <button type="button" className={styles.danger} disabled={busy} onClick={() => void signOut()}>
                {busy ? t('providerSignOutSigningOut') : t('providerSignOutConfirm')}
              </button>
            </>
          ) : (
            <button type="button" className={styles.secondary} disabled={!canSignOut} onClick={() => setConfirming(true)}>
              <LogOut size={13} aria-hidden="true" />
              {t('providerSignOutAction')}
            </button>
          )}
        </div>
      </div>
      {confirming && <div className={styles.note}>{t('providerSignOutConfirmNote', { provider: LABELS[provider] })}</div>}
      {error && <div className={styles.error} role="alert">{error}</div>}
    </div>
  );
}

export default function ProviderSignOutSection() {
  const t = useTranslations('settings');
  return (
    <section className={styles.section} aria-labelledby="provider-signout-title">
      <div>
        <div id="provider-signout-title" className={styles.title}>{t('providerSignOutTitle')}</div>
        <div className={styles.note}>{t('providerSignOutNote')}</div>
      </div>
      <div className={styles.providers}>
        {PROVIDERS.map((provider) => <ProviderSignOutRow key={provider} provider={provider} />)}
      </div>
    </section>
  );
}
