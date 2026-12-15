'use client';

import { Check, Download, LoaderCircle, RefreshCw, TriangleAlert } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';

type CliProvider = import('@/lib/cli-update-manager').CliUpdateProvider;
type CliUpdateAction = 'install' | 'update';
type CliUpdateOperationState = 'starting' | 'running' | 'success' | 'error' | 'cancelled';

interface CliUpdateProviderStatus {
  provider: CliProvider;
  label?: string;
  installed?: boolean;
  path?: string | null;
  provenance?: 'managed' | 'external' | 'unknown' | string | null;
  currentVersion?: string | null;
  latestVersion?: string | null;
  updateAvailable?: boolean | null;
  updateSupported?: boolean;
  message?: string | null;
  error?: string | null;
  lastChecked?: string | number | null;
}

interface CliUpdateOperation {
  id: string;
  provider: CliProvider;
  action: CliUpdateAction;
  state: CliUpdateOperationState;
  progress?: number | null;
  phase?: string | null;
  output?: string[] | string | null;
  error?: string | null;
  finishedAt?: number | null;
}

interface CliUpdatesResponse {
  providers?: CliUpdateProviderStatus[];
  operation?: CliUpdateOperation | null;
  error?: string;
}

interface PendingAction {
  provider: CliUpdateProviderStatus;
  action: CliUpdateAction;
}

const PROVIDERS: Array<Pick<CliUpdateProviderStatus, 'provider' | 'label'>> = [
  { provider: 'claude', label: 'Claude' },
  { provider: 'codex', label: 'Codex' },
  { provider: 'meta', label: 'Muse Code' },
  { provider: 'antigravity', label: 'Antigravity' },
  { provider: 'grok', label: 'Grok' },
  { provider: 'kimi', label: 'Kimi' },
];

function isCliProvider(value: unknown): value is CliProvider {
  return PROVIDERS.some((entry) => entry.provider === value);
}

function isUpdateAction(value: unknown): value is CliUpdateAction {
  return value === 'install' || value === 'update';
}

function isOperationState(value: unknown): value is CliUpdateOperationState {
  return value === 'starting' || value === 'running' || value === 'success' || value === 'error' || value === 'cancelled';
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined;
}

function normalizeProvider(value: unknown): CliUpdateProviderStatus | null {
  const data = asRecord(value);
  if (!data || !isCliProvider(data.provider)) return null;
  return {
    provider: data.provider,
    label: asString(data.label),
    installed: typeof data.installed === 'boolean' ? data.installed : undefined,
    path: typeof data.path === 'string' ? data.path : null,
    provenance: typeof data.provenance === 'string' ? data.provenance : null,
    currentVersion: typeof data.currentVersion === 'string' ? data.currentVersion : null,
    latestVersion: typeof data.latestVersion === 'string' ? data.latestVersion : null,
    updateAvailable: typeof data.updateAvailable === 'boolean' ? data.updateAvailable : null,
    updateSupported: typeof data.updateSupported === 'boolean' ? data.updateSupported : undefined,
    message: typeof data.message === 'string' ? data.message : null,
    error: typeof data.error === 'string' ? data.error : null,
    lastChecked: typeof data.lastChecked === 'string' || typeof data.lastChecked === 'number' ? data.lastChecked : null,
  };
}

function normalizeOperation(value: unknown): CliUpdateOperation | null {
  const data = asRecord(value);
  if (!data || !isCliProvider(data.provider) || !isUpdateAction(data.action) || !isOperationState(data.state)) return null;
  const id = asString(data.id);
  if (!id) return null;
  const rawOutput = data.output;
  const output = Array.isArray(rawOutput)
    ? rawOutput.filter((line): line is string => typeof line === 'string')
    : typeof rawOutput === 'string'
      ? rawOutput
      : null;
  return {
    id,
    provider: data.provider,
    action: data.action,
    state: data.state,
    progress: typeof data.progress === 'number' ? data.progress : null,
    phase: typeof data.phase === 'string' ? data.phase : null,
    output,
    error: typeof data.error === 'string' ? data.error : null,
    finishedAt: typeof data.finishedAt === 'number' ? data.finishedAt : null,
  };
}

function normalizeResponse(value: unknown): CliUpdatesResponse {
  const data = asRecord(value);
  if (!data) return {};
  const providers = Array.isArray(data.providers)
    ? data.providers.map(normalizeProvider).filter((provider): provider is CliUpdateProviderStatus => provider !== null)
    : undefined;
  return {
    providers,
    operation: normalizeOperation(data.operation),
    error: asString(data.error),
  };
}

function operationIsActive(operation: CliUpdateOperation | null): boolean {
  return operation?.state === 'starting'
    || operation?.state === 'running'
    || (operation?.state === 'cancelled' && !operation.finishedAt);
}

function operationOutputTail(output: CliUpdateOperation['output']): string | null {
  const lines = (Array.isArray(output) ? output : output?.split(/\r?\n/) || [])
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(-3);
  return lines.length ? lines.join('\n') : null;
}

function operationOutputText(output: CliUpdateOperation['output']): string | null {
  const text = (Array.isArray(output) ? output : output?.split(/\r?\n/) || [])
    .filter((line) => typeof line === 'string')
    .join('\n')
    .trim();
  return text ? text.slice(-20_000) : null;
}

function providerLabel(provider: CliUpdateProviderStatus): string {
  return provider.label || PROVIDERS.find((entry) => entry.provider === provider.provider)?.label || provider.provider;
}

function providerSummary(
  provider: CliUpdateProviderStatus,
  t: (key: 'statusNotInstalled' | 'statusExternallyManaged' | 'statusUpdateAvailable' | 'statusUpToDate' | 'statusNotCheckedYet') => string,
): string {
  if (provider.error) return provider.error;
  if (provider.updateSupported === false && provider.message) return provider.message;
  if (provider.installed === false) return t('statusNotInstalled');
  if (provider.provenance === 'external') return t('statusExternallyManaged');
  if (provider.updateAvailable === true) return t('statusUpdateAvailable');
  if (provider.updateAvailable === false) return t('statusUpToDate');
  return provider.message || t('statusNotCheckedYet');
}

function actionForProvider(provider: CliUpdateProviderStatus): CliUpdateAction | null {
  if (provider.installed === false) return provider.updateSupported === false ? null : 'install';
  if (provider.installed === true && provider.updateSupported !== false && provider.provenance !== 'external') return 'update';
  return null;
}

function actionLabel(provider: CliUpdateProviderStatus, action: CliUpdateAction, t: (key: string) => string): string {
  if (action === 'install') return t('actionInstall');
  return provider.updateAvailable === true ? t('actionUpdate') : t('actionUpdateAnyway');
}

/**
 * Manual, user-confirmed update controls for the supported provider CLIs.
 *
 * The endpoint deliberately is not called on mount: checking can involve
 * vendor network requests, so the user has to choose "Check for CLI updates".
 */
export default function CliUpdatesSection() {
  const t = useTranslations('cliUpdates');
  const [providers, setProviders] = useState<CliUpdateProviderStatus[]>([]);
  const [checked, setChecked] = useState(false);
  const [checking, setChecking] = useState(false);
  const [requestError, setRequestError] = useState<string | null>(null);
  const [operation, setOperation] = useState<CliUpdateOperation | null>(null);
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null);
  const [starting, setStarting] = useState(false);
  const refreshedOperationsRef = useRef(new Set<string>());

  const visibleProviders = useMemo(() => {
    const byProvider = new Map(providers.map((provider) => [provider.provider, provider]));
    return PROVIDERS.map((fallback) => ({
      ...fallback,
      ...(byProvider.get(fallback.provider) || {}),
    }));
  }, [providers]);

  const applyResponse = useCallback((response: CliUpdatesResponse, includeOperation = true) => {
    if (response.providers) setProviders(response.providers);
    if (includeOperation && response.operation) setOperation(response.operation);
  }, []);

  const checkForUpdates = useCallback(async (quiet = false) => {
    if (!quiet) {
      setChecking(true);
      setRequestError(null);
    }
    try {
      const response = await fetch('/api/cli-updates?refresh=1', {
        cache: 'no-store',
        headers: { 'X-Cortex-CLI-Check': '1' },
      });
      const data = normalizeResponse(await response.json().catch(() => ({})));
      if (!response.ok || data.error) throw new Error(data.error || t('errorCheckUpdates'));
      applyResponse(data);
      setChecked(true);
    } catch (error) {
      if (!quiet) setRequestError(error instanceof Error ? error.message : t('errorCheckUpdates'));
    } finally {
      if (!quiet) setChecking(false);
    }
  }, [applyResponse, t]);

  const startPendingAction = useCallback(async () => {
    if (!pendingAction) return;
    const { provider, action } = pendingAction;
    setStarting(true);
    setRequestError(null);
    try {
      const response = await fetch('/api/cli-updates', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Cortex-CLI-Update': '1',
        },
        body: JSON.stringify({ action, provider: provider.provider }),
      });
      const data = normalizeResponse(await response.json().catch(() => ({})));
      if (!response.ok || data.error || !data.operation) {
        throw new Error(data.error || t('errorStartAction', { provider: providerLabel(provider), action }));
      }
      applyResponse(data);
      setOperation(data.operation);
      setPendingAction(null);
    } catch (error) {
      // Do not leave a confirmation for a request that the server rejected.
      // The provider row becomes available again so the user can resolve the
      // error and start a fresh, explicit update request.
      setPendingAction(null);
      setRequestError(error instanceof Error ? error.message : t('errorStartAction', { provider: providerLabel(provider), action }));
    } finally {
      setStarting(false);
    }
  }, [applyResponse, pendingAction, t]);

  useEffect(() => {
    if (!operation || !operationIsActive(operation)) return;
    let cancelled = false;
    const poll = async () => {
      try {
        const response = await fetch(`/api/cli-updates?operation=${encodeURIComponent(operation.id)}`, {
          cache: 'no-store',
          headers: { 'X-Cortex-CLI-Check': '1' },
        });
        const data = normalizeResponse(await response.json().catch(() => ({})));
        if (!response.ok || data.error) throw new Error(data.error || t('errorReadProgress'));
        if (!cancelled) applyResponse(data);
      } catch (error) {
        if (!cancelled) setRequestError(error instanceof Error ? error.message : t('errorReadProgress'));
      }
    };
    void poll();
    const id = window.setInterval(() => { void poll(); }, 1000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [applyResponse, operation]);

  // A successful (or failed) operation changes local state. Refresh the
  // versions once it settles so the row reflects the binary actually selected
  // for the next session. This follows an explicit user action, not startup.
  useEffect(() => {
    if (!operation || operationIsActive(operation) || refreshedOperationsRef.current.has(operation.id)) return;
    refreshedOperationsRef.current.add(operation.id);
    void checkForUpdates(true);
  }, [checkForUpdates, operation]);

  const activeProvider = operationIsActive(operation) ? operation?.provider : null;
  const activeOutput = operation ? operationOutputTail(operation.output) : null;
  const operationOutput = operation ? operationOutputText(operation.output) : null;
  const operationLabel = operation
    ? providerLabel(visibleProviders.find((provider) => provider.provider === operation.provider) || { provider: operation.provider })
    : null;
  const activeProgress = operation?.progress == null ? null : Math.max(0, Math.min(100, Math.round(operation.progress)));

  return (
    <section className="cli-updates-section" aria-label={t('cliUpdatesLabel')}>
      <div className="cli-updates-head">
        <div>
          <div className="cli-updates-title">{t('cliUpdatesTitle')}</div>
          <div className="cli-updates-note">{t('cliUpdatesNote')}</div>
        </div>
        <button
          type="button"
          className="cli-updates-check"
          onClick={() => { void checkForUpdates(); }}
          disabled={checking || starting || !!activeProvider || !!pendingAction}
        >
          {checking ? <LoaderCircle size={13} className="cli-login-spin" /> : <RefreshCw size={13} />}
          {checked ? t('checkAgain') : t('checkForUpdates')}
        </button>
      </div>

      {requestError && <div className="cli-updates-error" role="alert">{requestError}</div>}

      {pendingAction && (
        <div className="cli-updates-confirm" role="alert">
          <div>
            {pendingAction.action === 'install'
              ? t('confirmInstall', { provider: providerLabel(pendingAction.provider) })
              : pendingAction.provider.latestVersion
                ? t('confirmUpdate', { provider: providerLabel(pendingAction.provider), version: pendingAction.provider.latestVersion })
                : t('confirmUpdateUnknown', { provider: providerLabel(pendingAction.provider) })}
          </div>
          <div className="cli-updates-confirm-note">{t('confirmNote')}</div>
          <div className="cli-updates-actions">
            <button type="button" className="cli-updates-action primary" onClick={() => { void startPendingAction(); }} disabled={starting}>
              {starting ? <LoaderCircle size={13} className="cli-login-spin" /> : pendingAction.action === 'install' ? <Download size={13} /> : <RefreshCw size={13} />}
              {starting ? t('starting') : actionLabel(pendingAction.provider, pendingAction.action, t)}
            </button>
            <button type="button" className="cli-updates-action" onClick={() => setPendingAction(null)} disabled={starting}>{t('cancel')}</button>
          </div>
        </div>
      )}

      {operation && !operationIsActive(operation) && (
        <div className={`cli-updates-result ${operation.state === 'success' ? 'success' : 'error'}`} role={operation.state === 'success' ? 'status' : 'alert'}>
          {operation.state === 'success' ? <Check size={14} /> : <TriangleAlert size={14} />}
          <span>
            {operation.state === 'success'
              ? t('operationSuccess', { label: operationLabel || 'CLI', action: operation.action })
              : operation.error || t('operationFailed', { label: operationLabel || 'CLI', action: operation.action })}
          </span>
        </div>
      )}

      {checked && (
        <div className="cli-updates-list">
          {visibleProviders.map((provider) => {
            const action = actionForProvider(provider);
            const isActive = activeProvider === provider.provider;
            const isDisabled = !!activeProvider || starting || !!pendingAction;
            return (
              <div className="cli-updates-row" key={provider.provider}>
                <div className="cli-updates-provider">
                  <div className="cli-updates-provider-line">
                    <span className="cli-updates-provider-name">{providerLabel(provider)}</span>
                    <span className={`cli-updates-status${provider.error ? ' error' : provider.updateAvailable === true ? ' available' : provider.updateAvailable === false ? ' current' : ''}`}>
                      {isActive ? (operation?.phase || t('operationInProgress', { action: operation?.action || '' })) : providerSummary(provider, t)}
                    </span>
                  </div>
                  <div className="cli-updates-version">
                    {provider.currentVersion ? t('installedVersion', { version: provider.currentVersion }) : provider.installed === false ? t('statusNotInstalled') : 'Installed version unavailable'}
                    {provider.latestVersion ? t('latestVersion', { version: provider.latestVersion }) : ''}
                  </div>
                  {provider.path && <div className="cli-updates-path" title={provider.path}>{provider.path}</div>}
                  {provider.provenance === 'external' && (
                    <div className="cli-updates-managed-note">{t('managedOutsideNote')}</div>
                  )}
                  {isActive && activeProgress !== null && (
                    <div className="cli-updates-progress" role="progressbar" aria-label={t('updateProgressLabel', { provider: providerLabel(provider) })} aria-valuenow={activeProgress} aria-valuemin={0} aria-valuemax={100}>
                      <div className="cli-updates-progress-fill" style={{ width: `${activeProgress}%` }} />
                    </div>
                  )}
                </div>
                {action && (
                  <button
                    type="button"
                    className="cli-updates-row-action"
                    onClick={() => setPendingAction({ provider, action })}
                    disabled={isDisabled}
                  >
                    {action === 'install' ? <Download size={13} /> : <RefreshCw size={13} />}
                    {actionLabel(provider, action, t)}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {operation && (operationOutput || operationIsActive(operation)) && (
        <div className="cli-updates-output" aria-live="polite">
          <pre>{operationIsActive(operation) ? activeOutput || t('preparingUpdate') : operationOutput}</pre>
        </div>
      )}
    </section>
  );
}
