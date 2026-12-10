'use client';

import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, ArrowRightLeft, LoaderCircle, LogIn, X } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import type { EngineKind } from '@/lib/engines/types';
import { composerQuotaProvider, lowComposerQuota, selectComposerQuota } from './quota-model';
import { useComposerQuota } from './useComposerQuota';
import { useQuotaAlternatives } from './useQuotaAlternatives';
import { QUOTA_ALTERNATIVE_PROVIDERS } from './alternative-providers';
import QuotaProviderLoginCard from './QuotaProviderLoginCard';
import styles from './composer-quota.module.css';

export default function QuotaSwitchBanner({ provider: engine, model, responding = false, conversationKey, onSwitch, switchDisabled = false,
  onOpenInternalBrowser, onCloseInternalBrowser }: {
  provider?: EngineKind; model?: string; responding?: boolean;
  conversationKey?: string | null;
  onSwitch?: (provider: EngineKind, signal: AbortSignal) => Promise<void>;
  switchDisabled?: boolean;
  onOpenInternalBrowser?: (url: string) => Promise<void>;
  onCloseInternalBrowser?: () => Promise<void>;
}) {
  const t = useTranslations('composerQuota');
  const format = useFormatter();
  const host = useRef<HTMLDivElement>(null);
  const provider = composerQuotaProvider(engine, model);
  const state = useComposerQuota(provider, host, responding);
  // Freshness is judged against the real clock, not the snapshot's last publish.
  const remaining = lowComposerQuota({ ...state, model: model || '', now: Math.max(state.now || 0, Date.now()) });
  const { windows } = selectComposerQuota(state.quota, model || '');
  const identity = `${engine}:${model}:${windows.map((window) => `${window.windowMinutes}:${window.resetsAt}`).join(',')}`;
  const [dismissed, setDismissed] = useState<string | null>(null);
  const enabled = !!provider && remaining !== null && dismissed !== identity;
  const [alternativesRefresh, setAlternativesRefresh] = useState(0);
  const options = useQuotaAlternatives(engine, enabled, state.quota?.asOf, alternativesRefresh);
  const alternatives = options.alternatives;
  const loginOptions = onOpenInternalBrowser && onCloseInternalBrowser ? options.login : [];
  const candidates = alternatives.length ? alternatives : loginOptions;
  const loginMode = alternatives.length === 0 && loginOptions.length > 0;
  const [selection, setSelection] = useState<{ key?: string | null; provider: EngineKind } | null>(null);
  const target = selection && selection.key === conversationKey && candidates.includes(selection.provider) ? selection.provider : candidates[0];
  const [loginProvider, setLoginProvider] = useState<EngineKind | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const operation = useRef<AbortController | null>(null);
  useEffect(() => {
    setBusy(false); setError(null); setLoginProvider(null);
    return () => { operation.current?.abort(); operation.current = null; };
  }, [conversationKey, switchDisabled]);
  useEffect(() => {
    if (!enabled) setLoginProvider(null);
  }, [enabled]);
  const switchProvider = async () => {
    if (!onSwitch || !target || busy || operation.current || switchDisabled) return;
    const controller = new AbortController(); operation.current = controller;
    setBusy(true); setError(null);
    try { await onSwitch(target, controller.signal); }
    catch (reason) {
      if (!controller.signal.aborted) {
        const code = (reason as { code?: unknown })?.code;
        setError(['switchTargetUnavailable', 'switchSourceBusy', 'switchSourceUnavailable'].includes(String(code)) ? String(code) : 'switchFailed');
      }
    } finally {
      if (operation.current === controller) { operation.current = null; setBusy(false); }
    }
  };
  const act = () => {
    if (loginMode) {
      if (target && !busy && !switchDisabled) setLoginProvider(target);
      return;
    }
    void switchProvider();
  };
  return (
    <div ref={host} data-quota-notice-host={provider ?? undefined}>
      {enabled && candidates.length > 0 && <div className={styles.switchBanner} role="status" aria-busy={busy} data-quota-switch-banner={provider} data-mode={loginMode ? 'login' : 'switch'}>
        <AlertTriangle className={styles.switchIcon} size={15} aria-hidden="true" />
        <div className={styles.switchCopy}><span>{loginMode ? t('connectAdvice', {
          provider: QUOTA_ALTERNATIVE_PROVIDERS[engine!].label,
        }) : t('switchAdvice', {
          provider: QUOTA_ALTERNATIVE_PROVIDERS[engine!].label,
          percent: format.number(remaining! / 100, { style: 'percent', maximumFractionDigits: 0 }),
          alternatives: QUOTA_ALTERNATIVE_PROVIDERS[target].label,
        })}</span>
          {error && <span className={styles.switchError} role="alert">{t(error)}</span>}
        </div>
        <div className={styles.switchControls}>
          <select value={target} onChange={(event) => { setSelection({ key: conversationKey, provider: event.target.value as EngineKind }); setLoginProvider(null); setError(null); }} disabled={busy || switchDisabled || !!loginProvider} aria-label={t(loginMode ? 'connectTarget' : 'switchTarget')}>
            {candidates.map((candidate) => <option key={candidate} value={candidate}>{QUOTA_ALTERNATIVE_PROVIDERS[candidate].label}</option>)}
          </select>
          <button type="button" data-quota-switch-action className={styles.switchAction} onClick={act} disabled={busy || switchDisabled || !!loginProvider || (!loginMode && !onSwitch)}
            title={loginMode ? t('connectDetails') : !onSwitch ? t('switchUnavailable') : switchDisabled ? t('switchRequiresIdle') : t('switchDetails')}>
            {busy ? <LoaderCircle size={13} aria-hidden="true" /> : loginMode ? <LogIn size={13} aria-hidden="true" /> : <ArrowRightLeft size={13} aria-hidden="true" />}{t(busy ? 'switchPreparing' : loginMode ? 'connectAction' : 'switchAction')}
          </button>
        </div>
        <button type="button" className={styles.switchDismiss} disabled={busy || !!loginProvider} onClick={() => setDismissed(identity)} aria-label={t('dismissSwitchAdvice')}><X size={14} aria-hidden="true" /></button>
      </div>}
      {loginProvider && onOpenInternalBrowser && onCloseInternalBrowser && <div className={styles.loginCard} data-quota-login-card={loginProvider}>
        <QuotaProviderLoginCard provider={loginProvider} onOpenInternalBrowser={onOpenInternalBrowser} onCloseInternalBrowser={onCloseInternalBrowser}
          onLoggedIn={() => { setLoginProvider(null); setAlternativesRefresh((value) => value + 1); }} />
      </div>}
    </div>
  );
}
