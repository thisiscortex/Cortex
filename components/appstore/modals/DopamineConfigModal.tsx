'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { AppOverlay } from '../../NativeViewOcclusion';
import FixableErrorBlock from '../../FixableErrorBlock';
import { Check, ExternalLink, Info, Play, RefreshCw, Square, Trash2, X } from 'lucide-react';

type DopamineReadinessItem = {
  id: string;
  label: string;
  state: 'ok' | 'missing' | 'unknown';
  required: boolean;
  detail: string;
  action?: {
    kind: 'internal-browser';
    label: string;
    target: string;
    download?: 'tradingview-desktop';
  } | {
    kind: 'installer';
    label: string;
  };
};

const DOPAMINE_ACTION_ERROR_KEY: Record<'save' | 'start' | 'stop' | 'open' | 'start-service' | 'stop-service', string> = {
  save: 'dopErrSave',
  start: 'dopErrStart',
  stop: 'dopErrStop',
  open: 'dopErrOpen',
  'start-service': 'dopErrStartSvc',
  'stop-service': 'dopErrStopSvc',
};

type DopamineConfigPayload = {
  config: {
    publicAddress: string;
    apiWalletPrivateKey: {
      configured: boolean;
      storage: 'owner-only-local-file';
    };
  };
  readiness: {
    ok: boolean;
    items: DopamineReadinessItem[];
    monitor: { running: boolean; host: string; port: number; readOnly: true };
    service: {
      desired: 'running' | 'stopped';
      running: boolean;
      supervisorRunning: boolean;
      workerRunning: boolean;
      mode: 'dry-run' | 'live' | 'unknown';
      liveAllowed: boolean;
      signalSource: string;
      webhookEnabled: boolean;
      direction: string;
      allowedPairs: string[];
      allowedResolutions: string[];
      allowedStrategies: string[];
      restartCount: number;
    };
  };
};

export default function DopamineConfigModal({
  onClose,
  onOpenInternalBrowser,
  notice = null,
}: {
  onClose: () => void;
  onOpenInternalBrowser: (url: string) => Promise<void>;
  /** Why the form opened (e.g. Open monitor needs an address first). */
  notice?: string | null;
}) {
  const t = useTranslations('appstore');
  const [payload, setPayload] = useState<DopamineConfigPayload | null>(null);
  const [address, setAddress] = useState('');
  const [apiWalletPrivateKey, setApiWalletPrivateKey] = useState('');
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<
    'save' | 'remove-key' | 'start' | 'stop' | 'open' | 'start-service' | 'stop-service' | 'readiness' | null
  >(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/appstore/dopamine-config');
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || t('errDopLoad'));
      setPayload(data);
      setAddress(data.config?.publicAddress || '');
      setApiWalletPrivateKey('');
    } catch (e) {
      setError(e instanceof Error ? e.message : t('errDopLoad'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => { void load(); }, [load]);

  const save = useCallback(async (clearApiWalletPrivateKey = false): Promise<DopamineConfigPayload> => {
    const submittedPrivateKey = apiWalletPrivateKey.trim();
    const res = await fetch('/api/appstore/dopamine-config', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        publicAddress: address,
        ...(!clearApiWalletPrivateKey && submittedPrivateKey ? { apiWalletPrivateKey: submittedPrivateKey } : {}),
        ...(clearApiWalletPrivateKey ? { clearApiWalletPrivateKey: true } : {}),
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || t('errDopSave'));
    setPayload(data);
    setApiWalletPrivateKey('');
    return data;
  }, [address, apiWalletPrivateKey, t]);

  const run = async (action: 'save' | 'start' | 'stop' | 'open' | 'start-service' | 'stop-service') => {
    setBusyAction(action);
    setError(null);
    try {
      if (action === 'save') {
        await save();
        return;
      }
      if (action === 'start' || action === 'start-service') await save();
      const res = await fetch('/api/appstore/dopamine-config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || t(DOPAMINE_ACTION_ERROR_KEY[action]));
      if ((action === 'start' || action === 'open') && typeof data.openUrl === 'string') {
        await onOpenInternalBrowser(data.openUrl);
      }
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : t(DOPAMINE_ACTION_ERROR_KEY[action]));
    } finally {
      setBusyAction(null);
    }
  };

  const removeApiWalletPrivateKey = async () => {
    setBusyAction('remove-key');
    setError(null);
    try {
      await save(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('errDopRemoveKey'));
    } finally {
      setBusyAction(null);
    }
  };

  const runReadinessAction = async (item: DopamineReadinessItem) => {
    if (!item.action) return;
    setBusyAction('readiness');
    setError(null);
    try {
      if (item.action.kind === 'installer') {
        const res = await fetch('/api/appstore/dopamine-config', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'open-tradingview-installer' }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || data.error || typeof data.installer?.openedAt !== 'string') {
          throw new Error(data.error || t('errDopTvInstaller'));
        }
        await load();
        return;
      }
      if (item.action.download === 'tradingview-desktop') {
        const res = await fetch('/api/appstore/dopamine-config', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'download-tradingview' }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || data.error || !['running', 'success'].includes(data.download?.state)) {
          throw new Error(data.error || t('errDopTvDownload'));
        }
      }
      await onOpenInternalBrowser(item.action.target);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('errDopSetupAction'));
    } finally {
      setBusyAction(null);
    }
  };

  const missingRequired = payload?.readiness.items.filter((item) => item.required && item.state !== 'ok').length || 0;
  const monitorRunning = payload?.readiness.monitor.running === true;
  const service = payload?.readiness.service;
  const serviceRunning = service?.running === true;

  return (
    <AppOverlay className="webhook-modal-overlay" onClick={onClose} role="presentation">
      <div
        className="webhook-modal callbot-config-modal"
        onClick={(event) => event.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={t('dopConfigureAria')}
      >
        <div className="webhook-modal-head">
          <div>
            <div className="webhook-modal-title">{t('configure')}</div>
            <div className="webhook-modal-subtitle">{t('dopSubtitle')}</div>
          </div>
          <button className="webhook-modal-close" onClick={onClose} type="button" aria-label={t('close')}>
            <X size={15} strokeWidth={2.4} aria-hidden="true" />
          </button>
        </div>

        <div className="callbot-config-body">
          {loading && !payload ? (
            <div className="webhook-modal-loading">{t('dopCheckingInstall')}</div>
          ) : (
            <>
              <div className="callbot-readiness">
                <div className="callbot-readiness-head">
                  <span className="callbot-config-group-title">{t('readiness')}</span>
                  <span className={`callbot-readiness-summary ${missingRequired ? 'warn' : 'ok'}`}>
                    {missingRequired ? t('toFix', { count: missingRequired }) : <><Check size={12} strokeWidth={2.8} />{t('ready')}</>}
                  </span>
                  <button type="button" className="callbot-config-inline-action" disabled={loading} onClick={load}>
                    <RefreshCw size={12} strokeWidth={2.4} />
                    {loading ? t('dopChecking') : t('recheck')}
                  </button>
                </div>
                <ul className="callbot-readiness-list">
                  {(payload?.readiness.items || []).map((item) => (
                    <li className={`callbot-readiness-item ${item.state}`} key={item.id}>
                      <span className="callbot-readiness-dot" aria-hidden="true" />
                      <span className="callbot-readiness-label">
                        {item.label}
                        {!item.required && <span className="callbot-readiness-optional"> · {t('optional')}</span>}
                      </span>
                      <span className="callbot-readiness-detail" title={item.detail}>{item.detail}</span>
                      {item.action && (
                        <button
                          type="button"
                          className="callbot-readiness-fix"
                          disabled={busyAction !== null}
                          onClick={() => void runReadinessAction(item)}
                        >
                          {busyAction === 'readiness'
                            ? (item.action.kind === 'installer'
                              ? t('opening')
                              : item.action.download ? t('dopStartingDownload') : t('opening'))
                            : item.action.label}
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </div>

              <div className="callbot-config-group open">
                <div className="callbot-config-group-header dopamine-config-static-head">
                  <span className="callbot-config-group-titletext">
                    <span className="callbot-config-group-title">{t('dopPublicAccount')}</span>
                    <span className="callbot-config-group-blurb">{t('dopPublicBlurb')}</span>
                  </span>
                </div>
                <div className="callbot-config-group-fields">
                  {notice && !address && (
                    <div className="callbot-config-help" role="status">
                      <Info size={12} strokeWidth={2.4} aria-hidden="true" /> {notice}
                    </div>
                  )}
                  <label className="callbot-config-field">
                    <span>{t('dopAddressLabel')}</span>
                    <input
                      className="callbot-config-mono"
                      autoFocus={Boolean(notice) && !address}
                      value={address}
                      onChange={(event) => setAddress(event.target.value)}
                      placeholder="0x…"
                      autoComplete="off"
                      spellCheck={false}
                    />
                  </label>
                  <div className="callbot-config-help">
                    {t('dopAddressHelp')}
                  </div>
                </div>
              </div>

              <div className="callbot-config-group open">
                <div className="callbot-config-group-header dopamine-config-static-head">
                  <span className="callbot-config-group-titletext">
                    <span className="callbot-config-group-title">{t('dopCredTitle')}</span>
                    <span className="callbot-config-group-blurb">{t('dopCredBlurb')}</span>
                  </span>
                </div>
                <div className="callbot-config-group-fields">
                  <label className="callbot-config-field">
                    <span>{t('dopKeyLabel')}</span>
                    <input
                      type="password"
                      className="callbot-config-mono"
                      value={apiWalletPrivateKey}
                      onChange={(event) => setApiWalletPrivateKey(event.target.value)}
                      placeholder={payload?.config.apiWalletPrivateKey.configured ? t('dopKeyPlaceholder') : '0x…'}
                      autoComplete="new-password"
                      spellCheck={false}
                    />
                  </label>
                  <div className="callbot-config-field">
                    <span>{t('dopCredStatus')}</span>
                    <div className="callbot-config-help">
                      {payload?.config.apiWalletPrivateKey.configured
                        ? t('dopCredSaved')
                        : t('dopCredMissing')}
                    </div>
                    {payload?.config.apiWalletPrivateKey.configured && (
                      <button
                        type="button"
                        className="callbot-readiness-fix"
                        disabled={busyAction !== null}
                        onClick={() => void removeApiWalletPrivateKey()}
                      >
                        <Trash2 size={12} strokeWidth={2.2} />
                        {busyAction === 'remove-key' ? t('dopRemoving') : t('dopRemoveKey')}
                      </button>
                    )}
                  </div>
                  <div className="callbot-config-help">
                    {t('dopKeyHelp')}
                  </div>
                </div>
              </div>

              <div className="callbot-readiness">
                <div className="callbot-readiness-head">
                  <span className="callbot-config-group-title">{t('dopServiceTitle')}</span>
                  <span className={`callbot-readiness-summary ${serviceRunning ? 'ok' : 'warn'}`}>
                    {serviceRunning
                      ? <><Check size={12} strokeWidth={2.8} />{service?.mode === 'dry-run' ? t('dopDryRun') : t('dopLive')}</>
                      : service?.desired === 'running' ? t('dopRestarting') : t('dopStopped')}
                  </span>
                  {!serviceRunning ? (
                    <button
                      type="button"
                      className="callbot-config-inline-action"
                      disabled={busyAction !== null}
                      onClick={() => void run('start-service')}
                    >
                      <Play size={12} strokeWidth={2.3} />
                      {busyAction === 'start-service' ? t('starting') : t('dopStartService')}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="callbot-config-inline-action"
                      disabled={busyAction !== null}
                      onClick={() => void run('stop-service')}
                    >
                      <Square size={11} strokeWidth={2.3} />
                      {busyAction === 'stop-service' ? t('dopStopping') : t('dopStopService')}
                    </button>
                  )}
                </div>
                <div className="callbot-config-help">
                  {t('dopServiceHelp')}
                  {service ? ` ${t('dopSvcSource')}: ${service.signalSource}; ${t('dopSvcDirection')}: ${service.direction}; ${t('dopSvcStrategies')}: ${service.allowedStrategies.length ? service.allowedStrategies.join(', ') : t('dopSvcAll')}; ${t('dopSvcCoins')}: ${service.allowedPairs.length ? service.allowedPairs.join(', ') : t('dopSvcAll')}; ${t('dopSvcTimeframes')}: ${service.allowedResolutions.length ? service.allowedResolutions.join(', ') : t('dopSvcAll')}.` : ''}
                </div>
              </div>

              <div className="callbot-readiness">
                <div className="callbot-readiness-head">
                  <span className="callbot-config-group-title">{t('dopMonitorTitle')}</span>
                  <span className={`callbot-readiness-summary ${monitorRunning ? 'ok' : 'warn'}`}>
                    {monitorRunning ? <><Check size={12} strokeWidth={2.8} />{t('dopRunning')}</> : t('dopStopped')}
                  </span>
                </div>
                <div className="callbot-config-help">
                  {t('dopMonitorHelp')}
                </div>
              </div>

              {error && (
                <FixableErrorBlock
                  message={error}
                  context={{ message: error, operation: t('dopConfigureAria') }}
                  compact
                />
              )}
            </>
          )}
        </div>

        {!loading || payload ? (
          <div className="callbot-config-footer">
            <div className="webhook-modal-actions">
              <button type="button" className="appstore-btn install" disabled={!!busyAction} onClick={() => run('save')}>
                {busyAction === 'save' ? t('saving') : t('dopSaveConfig')}
              </button>
              {!monitorRunning ? (
                <button type="button" className="appstore-btn ghost" disabled={!!busyAction} onClick={() => run('start')}>
                  <Play size={13} strokeWidth={2.3} />
                  {busyAction === 'start' ? t('starting') : t('dopStartOpenMonitor')}
                </button>
              ) : (
                <>
                  <button type="button" className="appstore-btn ghost" disabled={!!busyAction} onClick={() => run('open')}>
                    <ExternalLink size={13} strokeWidth={2.3} />
                    {busyAction === 'open' ? t('opening') : t('dopOpenInternal')}
                  </button>
                  <button type="button" className="appstore-btn ghost" disabled={!!busyAction} onClick={() => run('stop')}>
                    <Square size={12} strokeWidth={2.3} />
                    {busyAction === 'stop' ? t('dopStopping') : t('dopStopMonitor')}
                  </button>
                </>
              )}
            </div>
          </div>
        ) : null}
      </div>
    </AppOverlay>
  );
}
