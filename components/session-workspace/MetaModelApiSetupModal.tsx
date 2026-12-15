'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { X } from 'lucide-react';
import { AppOverlay } from '../NativeViewOcclusion';
import FixableErrorBlock from '../FixableErrorBlock';
import { ACTIVE_PRODUCT_PROFILE } from '@/lib/product/profile';
import MuseCodeInstallCard from '../provider-onboarding/MuseCodeInstallCard';
import type { MetaModelApiStatus } from './types';

export function MetaModelApiSetupModal({
  status,
  onClose,
  onChanged,
  onSignIn,
  signInBusy,
  signInError,
}: {
  status: MetaModelApiStatus | null;
  onClose: () => void;
  onChanged: () => Promise<void>;
  onSignIn: () => void;
  signInBusy: boolean;
  signInError: string;
}) {
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('sessionWorkspace');
  const appName = ACTIVE_PRODUCT_PROFILE.marketingName;
  const [installBusy, setInstallBusy] = useState(false);
  const locked = signInBusy || installBusy;
  const [apiKey, setApiKey] = useState('');
  const [busy, setBusy] = useState<'save' | 'test' | 'delete' | 'mode' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusFrame = window.requestAnimationFrame(() => closeButtonRef.current?.focus());
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const focusable = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>(
        'button:not(:disabled), input:not(:disabled), summary, [href], [tabindex]:not([tabindex="-1"])',
      ) || []);
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      document.removeEventListener('keydown', onKeyDown);
      previouslyFocused?.focus();
    };
  }, []);

  const save = async () => {
    setBusy('save');
    setError(null);
    setNotice(null);
    try {
      const response = await fetch('/api/meta-model-api/config', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-cortex-meta-model-api': '1',
        },
        body: JSON.stringify({ apiKey }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not save your Meta key.');
      setApiKey('');
      setNotice(`Your Meta key is saved in ${appName} on this device. Check the connection before using it.`);
      await onChanged();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save your Meta key.');
    } finally {
      setBusy(null);
    }
  };

  const test = async () => {
    setBusy('test');
    setError(null);
    setNotice(null);
    try {
      const response = await fetch('/api/meta-model-api/test', {
        method: 'POST',
        headers: { 'x-cortex-meta-model-api': '1' },
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || data.ok !== true) throw new Error(data.error || 'Could not connect to Meta.');
      const count = Array.isArray(data.models) ? data.models.length : 0;
      setNotice(`Meta is connected${count ? ` — ${count} model${count === 1 ? '' : 's'} ready to use` : ''}.`);
      await onChanged();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not connect to Meta.');
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    setBusy('delete');
    setError(null);
    setNotice(null);
    try {
      const response = await fetch('/api/meta-model-api/config', {
        method: 'DELETE',
        headers: { 'x-cortex-meta-model-api': '1' },
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not remove your Meta key.');
      setNotice('Your Meta key has been removed from this device.');
      await onChanged();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not remove your Meta key.');
    } finally {
      setBusy(null);
    }
  };

  const setMode = async (mode: 'api_key' | 'subscription') => {
    if (mode === (status?.mode || 'api_key')) return;
    setBusy('mode');
    setError(null);
    setNotice(null);
    try {
      const response = await fetch('/api/meta-model-api/mode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-cortex-meta-model-api': '1' },
        body: JSON.stringify({ mode }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not change the Meta access mode.');
      setNotice(mode === 'subscription'
        ? 'Sign in with Meta to use Muse Code.'
        : 'API key mode selected. Your saved key is unchanged.');
      await onChanged();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not change the Meta access mode.');
    } finally { setBusy(null); }
  };

  const environmentManaged = status?.source === 'environment';
  const subscription = status?.mode === 'subscription';
  return (
    <AppOverlay className="mcp-overlay" onClick={onClose} role="presentation">
      <div ref={dialogRef} className="mcp-card" onClick={(event) => event.stopPropagation()} role="dialog" aria-modal="true" aria-label={t('connectMeta')}>
        <div className="mcp-head">
          <div>
            <div className="mcp-title">{t('connectMeta')}</div>
            <div className="mcp-subtitle">Use your subscription or a Meta API key.</div>
          </div>
          <button ref={closeButtonRef} type="button" className="mcp-icon-btn" onClick={onClose} aria-label={t('close')}><X size={16} /></button>
        </div>
        <div className="mcp-form">
          {status && !status.enabled && (
            <div className="mcp-notice">
              {t('metaIsNotAvailable', { appName })}
              <details className="meta-model-api-technical-details">
                <summary>{t('setupDetailForAn')}</summary>
                {t('add')} <code>{t('cortexMetaModelApi')}</code> {t('beforeStartingCortex', { appName })}
              </details>
            </div>
          )}
          <div className="mcp-detail-actions" role="group" aria-label={ui('metaAccessMode')}>
            <button type="button" className={`mcp-btn${!subscription ? ' mcp-btn-primary' : ''}`}
              aria-pressed={!subscription} disabled={busy !== null || locked} onClick={() => void setMode('api_key')}>{ui('apiKeyLabel')}</button>
            <button type="button" className={`mcp-btn${subscription ? ' mcp-btn-primary' : ''}`}
              aria-pressed={subscription} disabled={busy !== null || locked} onClick={() => void setMode('subscription')}>{ui('museCodeSubscription')}</button>
          </div>
          {subscription ? (
            <>
              <p className="mcp-detail-desc">Connect your Meta Account to use Muse Code. Sign-in opens in {ACTIVE_PRODUCT_PROFILE.browserName} and updates automatically when finished.</p>
              <div className="mcp-policy-grid"><div className="mcp-policy-card mcp-policy-card-info"><div className="mcp-policy-body">
                <div className="mcp-policy-label">Muse Code</div>
                <div className="mcp-policy-value">{status?.muse?.connected ? 'Ready to send through Muse Code' : status?.muse?.installed ? 'Installed; sign in required' : 'Not installed'}</div>
                {status?.muse?.subscription && <div className="mcp-policy-note">Last observed {new Date(status.muse.subscription.observedAtMs).toLocaleString()}: {status.muse.subscription.tier} · window {status.muse.subscription.window.usedPercent}% used · weekly {status.muse.subscription.weekly.usedPercent}% used</div>}
              </div></div></div>
              {!status?.muse?.installed && <MuseCodeInstallCard onInstalled={onChanged} onBusyChange={setInstallBusy} />}
              <details className="meta-model-api-technical-details">
                <summary>{ui('subscriptionAndSupportedFeatures')}</summary>
                <p className="mcp-detail-desc">Use a Meta Account with an active Muse Code plan. A key saved in Muse Code takes priority over account sign-in; {appName} cannot verify its billing method. Your {appName} API key is kept separately.</p>
                <p className="mcp-detail-desc">Subscription chats use Muse Code's tools. {appName} MCP tools, goals, manual compact, rename, and delete are not available for these chats yet.</p>
              </details>
              {signInError && <div className="mcp-notice" role="alert">{signInError}</div>}
            </>
          ) : (
            <>
              <p className="mcp-detail-desc">{t('toGenerateAReply', { appName })}</p>
              <p className="mcp-detail-desc">{t('cortexStoresTheKey', { appName })}</p>
          <div className="mcp-policy-grid">
            <div className="mcp-policy-card mcp-policy-card-info">
              <div className="mcp-policy-body">
                <div className="mcp-policy-label">{t('metaKey')}</div>
                <div className="mcp-policy-value">{status?.configured ? (environmentManaged ? `Added when ${appName} started` : 'Saved on this device') : 'Not added yet'}</div>
                {status?.lastValidatedAt && <div className="mcp-policy-note">{t('lastChecked')} {new Date(status.lastValidatedAt).toLocaleString()}</div>}
              </div>
            </div>
          </div>
          {!environmentManaged && (
            <label className="mcp-field">
              <span>{t('apiKey')}</span>
              <input
                type="password"
                value={apiKey}
                onChange={(event) => setApiKey(event.target.value)}
                autoComplete="off"
                spellCheck={false}
                placeholder={t('pasteYourMetaApi')}
              />
              <a
                className="mcp-detail-link"
                href="https://dev.meta.ai/docs/overview/"
                target="_blank"
                rel="noreferrer"
              >
                {t('needAKeyOpen')}
              </a>
            </label>
          )}
            </>
          )}
          {error && <FixableErrorBlock message={error} context={{ message: error, operation: 'Connect Meta' }} compact />}
          {notice && <div className="mcp-notice" role="status" aria-live="polite">{notice}</div>}
          <div className="mcp-detail-actions">
            {subscription && <button type="button" className="mcp-btn mcp-btn-primary" onClick={onSignIn}
              disabled={busy !== null || locked || !status?.enabled || !status.muse?.installed}>
              {signInBusy ? ui('waitingForSignIn') : status?.muse?.connected ? ui('signInWithAnotherMetaAccount') : ui('signInWithMeta')}
            </button>}
            {!subscription && !environmentManaged && <button type="button" className="mcp-btn mcp-btn-primary" onClick={() => void save()} disabled={busy !== null || !apiKey.trim()}>{busy === 'save' ? ui('saving') : ui('saveKey')}</button>}
            <button type="button" className="mcp-btn" onClick={() => void test()} disabled={busy !== null || locked || (!subscription && !status?.configured)}>{busy === 'test' ? ui('checking') : ui('checkConnection')}</button>
            {!subscription && !environmentManaged && status?.configured && <button type="button" className="mcp-btn mcp-btn-danger" onClick={() => void remove()} disabled={busy !== null}>{busy === 'delete' ? ui('removing') : ui('removeKey')}</button>}
          </div>
        </div>
      </div>
    </AppOverlay>
  );
}
