'use client';

import { useCallback, useEffect, useState } from 'react';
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
      if (!res.ok) throw new Error(data.error || 'Could not load Hyperliquid configuration');
      setPayload(data);
      setAddress(data.config?.publicAddress || '');
      setApiWalletPrivateKey('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load Hyperliquid configuration');
    } finally {
      setLoading(false);
    }
  }, []);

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
    if (!res.ok) throw new Error(data.error || 'Could not save the trading configuration');
    setPayload(data);
    setApiWalletPrivateKey('');
    return data;
  }, [address, apiWalletPrivateKey]);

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
      if (!res.ok) throw new Error(data.error || `Could not complete ${action}`);
      if ((action === 'start' || action === 'open') && typeof data.openUrl === 'string') {
        await onOpenInternalBrowser(data.openUrl);
      }
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : `Could not complete ${action}`);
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
      setError(cause instanceof Error ? cause.message : 'Could not remove the API wallet private key');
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
          throw new Error(data.error || 'Could not open the TradingView installer');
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
          throw new Error(data.error || 'Could not start the TradingView download');
        }
      }
      await onOpenInternalBrowser(item.action.target);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not complete the setup action');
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
        aria-label="Configure Dopamine Trading"
      >
        <div className="webhook-modal-head">
          <div>
            <div className="webhook-modal-title">Configure</div>
            <div className="webhook-modal-subtitle">Dopamine Trading · managed background service</div>
          </div>
          <button className="webhook-modal-close" onClick={onClose} type="button" aria-label="Close">
            <X size={15} strokeWidth={2.4} aria-hidden="true" />
          </button>
        </div>

        <div className="callbot-config-body">
          {loading && !payload ? (
            <div className="webhook-modal-loading">Checking installation…</div>
          ) : (
            <>
              <div className="callbot-readiness">
                <div className="callbot-readiness-head">
                  <span className="callbot-config-group-title">Readiness</span>
                  <span className={`callbot-readiness-summary ${missingRequired ? 'warn' : 'ok'}`}>
                    {missingRequired ? `${missingRequired} to fix` : <><Check size={12} strokeWidth={2.8} />Ready</>}
                  </span>
                  <button type="button" className="callbot-config-inline-action" disabled={loading} onClick={load}>
                    <RefreshCw size={12} strokeWidth={2.4} />
                    {loading ? 'Checking…' : 'Recheck'}
                  </button>
                </div>
                <ul className="callbot-readiness-list">
                  {(payload?.readiness.items || []).map((item) => (
                    <li className={`callbot-readiness-item ${item.state}`} key={item.id}>
                      <span className="callbot-readiness-dot" aria-hidden="true" />
                      <span className="callbot-readiness-label">
                        {item.label}
                        {!item.required && <span className="callbot-readiness-optional"> · optional</span>}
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
                              ? 'Opening…'
                              : item.action.download ? 'Starting download…' : 'Opening…')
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
                    <span className="callbot-config-group-title">Public account</span>
                    <span className="callbot-config-group-blurb">Monitoring uses public Info/WebSocket APIs and never loads a private key.</span>
                  </span>
                </div>
                <div className="callbot-config-group-fields">
                  {notice && !address && (
                    <div className="callbot-config-help" role="status">
                      <Info size={12} strokeWidth={2.4} aria-hidden="true" /> {notice}
                    </div>
                  )}
                  <label className="callbot-config-field">
                    <span>Master or subaccount address</span>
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
                    Enter the 42-character master or subaccount address used for account queries. This field is never used as a signing secret.
                  </div>
                </div>
              </div>

              <div className="callbot-config-group open">
                <div className="callbot-config-group-header dopamine-config-static-head">
                  <span className="callbot-config-group-titletext">
                    <span className="callbot-config-group-title">Trading execution credential</span>
                    <span className="callbot-config-group-blurb">Order signing uses a separately approved Hyperliquid API wallet, also called an agent wallet.</span>
                  </span>
                </div>
                <div className="callbot-config-group-fields">
                  <label className="callbot-config-field">
                    <span>API wallet private key</span>
                    <input
                      type="password"
                      className="callbot-config-mono"
                      value={apiWalletPrivateKey}
                      onChange={(event) => setApiWalletPrivateKey(event.target.value)}
                      placeholder={payload?.config.apiWalletPrivateKey.configured ? 'Saved locally · enter a replacement' : '0x…'}
                      autoComplete="new-password"
                      spellCheck={false}
                    />
                  </label>
                  <div className="callbot-config-field">
                    <span>Credential status</span>
                    <div className="callbot-config-help">
                      {payload?.config.apiWalletPrivateKey.configured
                        ? 'Saved in Cortex’s owner-only local data file.'
                        : 'Not configured. Read-only monitoring still works without it.'}
                    </div>
                    {payload?.config.apiWalletPrivateKey.configured && (
                      <button
                        type="button"
                        className="callbot-readiness-fix"
                        disabled={busyAction !== null}
                        onClick={() => void removeApiWalletPrivateKey()}
                      >
                        <Trash2 size={12} strokeWidth={2.2} />
                        {busyAction === 'remove-key' ? 'Removing…' : 'Remove saved key'}
                      </button>
                    )}
                  </div>
                  <div className="callbot-config-help">
                    Use an API/agent-wallet key approved for this account—never your master wallet private key or seed phrase. Cortex never returns this value to the UI or passes it to the monitor or TradingView MCP. Live execution remains disabled until separately enabled.
                  </div>
                </div>
              </div>

              <div className="callbot-readiness">
                <div className="callbot-readiness-head">
                  <span className="callbot-config-group-title">Trading service</span>
                  <span className={`callbot-readiness-summary ${serviceRunning ? 'ok' : 'warn'}`}>
                    {serviceRunning
                      ? <><Check size={12} strokeWidth={2.8} />{service?.mode === 'dry-run' ? 'Dry run' : 'Live'}</>
                      : service?.desired === 'running' ? 'Restarting' : 'Stopped'}
                  </span>
                  {!serviceRunning ? (
                    <button
                      type="button"
                      className="callbot-config-inline-action"
                      disabled={busyAction !== null}
                      onClick={() => void run('start-service')}
                    >
                      <Play size={12} strokeWidth={2.3} />
                      {busyAction === 'start-service' ? 'Starting…' : 'Start service'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="callbot-config-inline-action"
                      disabled={busyAction !== null}
                      onClick={() => void run('stop-service')}
                    >
                      <Square size={11} strokeWidth={2.3} />
                      {busyAction === 'stop-service' ? 'Stopping…' : 'Stop service'}
                    </button>
                  )}
                </div>
                <div className="callbot-config-help">
                  A detached supervisor owns the signal listener and position/risk loop, so it keeps running after the agent task or Cortex closes and restarts the worker after a crash. The agent only changes policy or strategy and issues explicit lifecycle commands.
                  {service ? ` Source: ${service.signalSource}; direction: ${service.direction}; strategies: ${service.allowedStrategies.length ? service.allowedStrategies.join(', ') : 'all'}; coins: ${service.allowedPairs.length ? service.allowedPairs.join(', ') : 'all'}; timeframes: ${service.allowedResolutions.length ? service.allowedResolutions.join(', ') : 'all'}.` : ''}
                </div>
              </div>

              <div className="callbot-readiness">
                <div className="callbot-readiness-head">
                  <span className="callbot-config-group-title">Monitor page</span>
                  <span className={`callbot-readiness-summary ${monitorRunning ? 'ok' : 'warn'}`}>
                    {monitorRunning ? <><Check size={12} strokeWidth={2.8} />Running</> : 'Stopped'}
                  </span>
                </div>
                <div className="callbot-config-help">
                  The authenticated dashboard binds to 127.0.0.1 and opens inside Cortex’s internal browser.
                </div>
              </div>

              {error && (
                <FixableErrorBlock
                  message={error}
                  context={{ message: error, operation: 'Configure Dopamine Trading' }}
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
                {busyAction === 'save' ? 'Saving…' : 'Save configuration'}
              </button>
              {!monitorRunning ? (
                <button type="button" className="appstore-btn ghost" disabled={!!busyAction} onClick={() => run('start')}>
                  <Play size={13} strokeWidth={2.3} />
                  {busyAction === 'start' ? 'Starting…' : 'Start and open monitor'}
                </button>
              ) : (
                <>
                  <button type="button" className="appstore-btn ghost" disabled={!!busyAction} onClick={() => run('open')}>
                    <ExternalLink size={13} strokeWidth={2.3} />
                    {busyAction === 'open' ? 'Opening…' : 'Open in internal browser'}
                  </button>
                  <button type="button" className="appstore-btn ghost" disabled={!!busyAction} onClick={() => run('stop')}>
                    <Square size={12} strokeWidth={2.3} />
                    {busyAction === 'stop' ? 'Stopping…' : 'Stop monitor'}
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
