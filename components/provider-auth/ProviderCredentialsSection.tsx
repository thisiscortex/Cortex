'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { KeyRound, LoaderCircle, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import styles from './provider-auth.module.css';

type Provider = 'claude' | 'codex';
type AuthMode = 'subscription' | 'api_key';

interface ProviderAuthView {
  provider: Provider;
  mode: AuthMode;
  configured: boolean;
  source: 'cortex' | 'environment' | 'provider';
  editable: boolean;
  suffix: string;
  lastSuccessfulUseAt?: string;
}

const PROVIDERS: Provider[] = ['claude', 'codex'];
const INTENT_HEADERS = {
  'Content-Type': 'application/json',
  'x-cortex-provider-auth': '1',
};

function providerLabel(provider: Provider): string {
  return provider === 'claude' ? 'Claude' : 'Codex';
}

function isProviderAuthView(value: unknown, provider: Provider): value is ProviderAuthView {
  if (!value || typeof value !== 'object') return false;
  const row = value as Partial<ProviderAuthView>;
  return row.provider === provider
    && (row.mode === 'subscription' || row.mode === 'api_key')
    && typeof row.configured === 'boolean'
    && (row.source === 'cortex' || row.source === 'environment' || row.source === 'provider')
    && typeof row.editable === 'boolean'
    && typeof row.suffix === 'string';
}

async function responseBody(response: Response): Promise<Record<string, unknown>> {
  return response.json().catch(() => ({}));
}

function ProviderCredentialRow({
  provider,
  value,
  loading,
  onChange,
}: {
  provider: Provider;
  value: ProviderAuthView | null;
  loading: boolean;
  onChange: (provider: Provider, next: ProviderAuthView) => void;
}) {
  const t = useTranslations('settings');
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [selectedMode, setSelectedMode] = useState<AuthMode>('subscription');
  const [apiKey, setApiKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (value) setSelectedMode(value.mode);
  }, [value]);

  const mutate = useCallback(async (method: 'PUT' | 'DELETE', body?: Record<string, unknown>) => {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/provider-auth/${provider}`, {
        method,
        headers: INTENT_HEADERS,
        cache: 'no-store',
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      const data = await responseBody(response);
      if (!response.ok) throw new Error(typeof data.error === 'string' ? data.error : t('providerAuthSaveError'));
      if (!isProviderAuthView(data, provider)) throw new Error(t('providerAuthInvalidResponse'));
      setApiKey('');
      setSelectedMode(data.mode);
      onChange(provider, data);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('providerAuthSaveError'));
      if (value) setSelectedMode(value.mode);
    } finally {
      setBusy(false);
    }
  }, [onChange, provider, t, value]);

  const chooseMode = (mode: AuthMode) => {
    if (!value?.editable || busy || mode === selectedMode) return;
    setSelectedMode(mode);
    setError(null);
    if (mode === 'subscription' || value.configured) {
      void mutate('PUT', { mode });
      return;
    }
    window.requestAnimationFrame(() => inputRef.current?.focus());
  };

  const statusText = !value
    ? t('providerAuthUnavailable')
    : value.source === 'environment'
      ? t('providerAuthManagedOutside', { suffix: value.suffix ? ` · ${value.suffix}` : '' })
      : value.mode === 'api_key'
        ? value.configured
          ? t('providerAuthUsingKey', { suffix: value.suffix ? ` · ${value.suffix}` : '' })
          : t('providerAuthKeyRequired')
        : value.configured
          ? t('providerAuthSubscriptionWithSavedKey', { suffix: value.suffix ? ` · ${value.suffix}` : '' })
          : t('providerAuthUsingSubscription');

  return (
    <div className={styles.providerRow} aria-busy={loading || busy}>
      <div className={styles.providerHead}>
        <div className={styles.providerIdentity}>
          <span className={styles.providerIcon} aria-hidden="true"><KeyRound size={14} /></span>
          <div>
            <div className={styles.providerName}>{providerLabel(provider)}</div>
            <div className={styles.status} role="status">{loading ? t('providerAuthChecking') : statusText}</div>
          </div>
        </div>
        {(loading || busy) && <LoaderCircle className={styles.spinner} size={14} aria-hidden="true" />}
      </div>

      <div className={styles.modeControl} role="group" aria-label={t('providerAuthModeLabel', { provider: providerLabel(provider) })}>
        <button
          type="button"
          className={selectedMode === 'subscription' ? styles.modeActive : styles.modeButton}
          aria-pressed={selectedMode === 'subscription'}
          disabled={!value?.editable || loading || busy}
          onClick={() => chooseMode('subscription')}
        >
          {t('providerAuthSubscription')}
        </button>
        <button
          type="button"
          className={selectedMode === 'api_key' ? styles.modeActive : styles.modeButton}
          aria-pressed={selectedMode === 'api_key'}
          disabled={!value?.editable || loading || busy}
          onClick={() => chooseMode('api_key')}
        >
          {t('providerAuthApiKey')}
        </button>
      </div>

      {selectedMode === 'api_key' && value?.editable && (
        <div className={styles.keyEditor}>
          <label htmlFor={inputId}>{t('providerAuthKeyLabel', { provider: providerLabel(provider) })}</label>
          <div className={styles.keyActions}>
            <input
              ref={inputRef}
              id={inputId}
              type="password"
              value={apiKey}
              autoComplete="new-password"
              spellCheck={false}
              disabled={busy}
              placeholder={value.configured ? t('providerAuthReplacePlaceholder') : t('providerAuthPastePlaceholder')}
              onChange={(event) => setApiKey(event.target.value)}
            />
            <button
              type="button"
              className={styles.primaryAction}
              disabled={busy || !apiKey.trim()}
              onClick={() => void mutate('PUT', { apiKey })}
            >
              {busy ? t('providerAuthSaving') : value.configured ? t('providerAuthReplaceAndUse') : t('providerAuthSaveAndUse')}
            </button>
          </div>
          <div className={styles.disclosure}>{t('providerAuthBillingDisclosure')}</div>
        </div>
      )}

      {value?.configured && value.source === 'cortex' && (
        <div className={styles.savedKeyRow}>
          <span>
            {value.lastSuccessfulUseAt
              ? t('providerAuthLastUsed', { date: new Date(value.lastSuccessfulUseAt).toLocaleString() })
              : t('providerAuthSavedNotTested')}
          </span>
          <button
            type="button"
            className={styles.removeAction}
            disabled={busy}
            onClick={() => void mutate('DELETE')}
          >
            <Trash2 size={13} aria-hidden="true" />
            {t('providerAuthRemove')}
          </button>
        </div>
      )}

      {value?.source === 'environment' && (
        <div className={styles.externalNote}>{t('providerAuthExternalNote')}</div>
      )}
      {error && <div className={styles.error} role="alert">{error}</div>}
    </div>
  );
}

export default function ProviderCredentialsSection() {
  const t = useTranslations('settings');
  const [values, setValues] = useState<Partial<Record<Provider, ProviderAuthView>>>({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const pairs = await Promise.all(PROVIDERS.map(async (provider) => {
        const response = await fetch(`/api/provider-auth/${provider}`, { cache: 'no-store' });
        const data = await responseBody(response);
        if (!response.ok) throw new Error(typeof data.error === 'string' ? data.error : t('providerAuthLoadError'));
        if (!isProviderAuthView(data, provider)) throw new Error(t('providerAuthInvalidResponse'));
        return [provider, data] as const;
      }));
      setValues(Object.fromEntries(pairs));
    } catch (cause) {
      setLoadError(cause instanceof Error ? cause.message : t('providerAuthLoadError'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => { void load(); }, [load]);

  const update = useCallback((provider: Provider, next: ProviderAuthView) => {
    setValues((current) => ({ ...current, [provider]: next }));
  }, []);

  return (
    <section className={styles.section} aria-labelledby="provider-auth-title">
      <div className={styles.sectionHead}>
        <div>
          <div id="provider-auth-title" className={styles.title}>{t('providerAuthTitle')}</div>
          <div className={styles.note}>{t('providerAuthNote')}</div>
        </div>
        {loadError && (
          <button type="button" className={styles.retry} onClick={() => void load()} disabled={loading}>
            {t('providerAuthRetry')}
          </button>
        )}
      </div>
      {loadError && <div className={styles.error} role="alert">{loadError}</div>}
      <div className={styles.providers}>
        {PROVIDERS.map((provider) => (
          <ProviderCredentialRow
            key={provider}
            provider={provider}
            value={values[provider] ?? null}
            loading={loading}
            onChange={update}
          />
        ))}
      </div>
      <div className={styles.nextTurnNote}>{t('providerAuthNextTurn')}</div>
    </section>
  );
}
