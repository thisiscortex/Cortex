'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Image from 'next/image';
import styles from './sweet-wallet-dashboard.module.css';
import { ProfitWalletManager } from './ProfitWalletManager';
import { AdsSettingsManager } from './ads-settings/AdsSettingsManager';
import { SweetSignInCard } from './SweetSignInCard';
import { useSweetAuthSync } from './useSweetAuthSync';
import { useSweetConfigSync } from './useSweetConfigSync';
import type { SweetDashboardConfig as Config } from '@/lib/sweet-wallet-dashboard/config-sync';
import { SWEET_AUTH_PROVIDERS, type SweetAuthProvider, type SweetWalletDashboardAuthStatus as AuthStatus } from '@/lib/sweet-wallet-dashboard/auth-types';
import { InviteFriendDialog } from './invite/InviteFriendDialog';

type Period = 'day' | 'month' | 'year' | 'all';
type Scope = 'active' | 'all';
type Network = 'all' | 'eth' | 'sol' | 'sui';
type App = 'sweet' | 'sweet_donut' | 'sweet_dopamine' | 'sweet_make' | 'sweet_hyper';
type Json = Record<string, any>;
type LoadingProgress = {
  runId: number;
  completed: number;
  total: number;
  label: string;
  mode: 'initial' | 'refresh';
};


const PERIODS: Period[] = ['day', 'month', 'year', 'all'];
const NETWORKS: Network[] = ['all', 'eth', 'sol', 'sui'];
const APPS: Array<{ id: App; label: string; icon: string }> = [
  { id: 'sweet', label: 'Sweet', icon: '/web3-app-icons/sweet-dashboard-sweet.png' },
  { id: 'sweet_donut', label: 'Donut', icon: '/web3-app-icons/sweet-dashboard-donut.png' },
  { id: 'sweet_dopamine', label: 'Dopamine', icon: '/web3-app-icons/sweet-dashboard-dopamine.png' },
  { id: 'sweet_make', label: 'Make', icon: '/web3-app-icons/sweet-dashboard-make.png' },
];

const DASHBOARD_STATE_LABELS = {
  idle: 'Waiting',
  initial_loading: 'Loading',
  ready: 'Live',
  refreshing: 'Updating',
  partial: 'Partial data',
  empty: 'No activity',
  stale: 'Refresh due',
  error: 'Needs attention',
} as const;

function ProgressPanel({
  title,
  detail,
  completed,
  total,
  compact = false,
  indeterminate = false,
}: {
  title: string;
  detail: string;
  completed: number;
  total: number;
  compact?: boolean;
  indeterminate?: boolean;
}) {
  const percentage = total > 0 ? Math.min(100, Math.round((completed / total) * 100)) : 0;
  return (
    <section className={`${styles.progressPanel} ${compact ? styles.progressPanelCompact : ''}`} role="status" aria-live="polite">
      <div className={styles.progressHead}>
        <span className={styles.progressGlyph} aria-hidden="true"><i /><i /><i /></span>
        <div><strong>{title}</strong><small>{detail}</small></div>
        <b>{indeterminate ? 'Working' : `${percentage}%`}</b>
      </div>
      <div
        className={styles.progressTrack}
        role="progressbar"
        aria-label={title}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={indeterminate ? undefined : percentage}
      >
        <span className={indeterminate ? styles.progressIndeterminate : ''} style={indeterminate ? undefined : { width: `${percentage}%` }} />
      </div>
    </section>
  );
}

function SkeletonLine({ width = '100%' }: { width?: string }) {
  return <span className={styles.skeletonLine} style={{ width }} />;
}

function DashboardLoadingSkeleton() {
  return (
    <div className={styles.dashboardSkeleton} aria-hidden="true">
      <section className={`${styles.metrics} ${styles.skeletonMetrics}`}>
        <article className={`${styles.heroMetric} ${styles.skeletonSurface}`}>
          <SkeletonLine width="38%" /><div className={styles.skeletonSpacer} /><SkeletonLine width="68%" /><SkeletonLine width="43%" />
          <div className={styles.skeletonSplit}><SkeletonLine /><SkeletonLine /></div>
        </article>
        {Array.from({ length: 4 }, (_, index) => (
          <article className={`${styles.metricCard} ${styles.skeletonSurface}`} key={index}>
            <SkeletonLine width="56%" /><div className={styles.skeletonSpacer} /><SkeletonLine width="72%" /><SkeletonLine width="45%" />
          </article>
        ))}
      </section>
      <div className={`${styles.twoColumn} ${styles.skeletonColumns}`}>
        <section className={`${styles.panel} ${styles.skeletonSurface}`}>
          <SkeletonLine width="28%" /><SkeletonLine width="48%" />
          <div className={styles.skeletonCardGrid}>
            {Array.from({ length: 4 }, (_, index) => <div key={index}><SkeletonLine width="62%" /><SkeletonLine width="38%" /><SkeletonLine /></div>)}
          </div>
        </section>
        <section className={`${styles.panel} ${styles.skeletonSurface}`}>
          <SkeletonLine width="34%" /><SkeletonLine width="56%" />
          <div className={styles.skeletonStack}>{Array.from({ length: 4 }, (_, index) => <SkeletonLine key={index} width={`${92 - (index * 9)}%`} />)}</div>
        </section>
      </div>
      <section className={`${styles.panel} ${styles.skeletonSurface} ${styles.skeletonTable}`}>
        <SkeletonLine width="24%" /><SkeletonLine width="41%" />
        {Array.from({ length: 5 }, (_, index) => <SkeletonLine key={index} width={`${96 - (index * 3)}%`} />)}
      </section>
    </div>
  );
}

function TransactionSkeletonRows() {
  return (
    <>
      {Array.from({ length: 5 }, (_, row) => (
        <tr className={styles.skeletonRow} key={row}>
          {Array.from({ length: 6 }, (_, column) => <td key={column}><SkeletonLine width={`${68 + ((row + column) % 3) * 10}%`} /></td>)}
        </tr>
      ))}
    </>
  );
}

function money(value: unknown): string {
  const number = Number(value || 0);
  return new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: number < 1 ? 4 : 2 }).format(Number.isFinite(number) ? number : 0);
}

function compact(value: unknown): string {
  const number = Number(value || 0);
  return new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 2 }).format(Number.isFinite(number) ? number : 0);
}

function stateLabel(value: unknown): string {
  return String(value || 'idle').replaceAll('_', ' ');
}

async function api(view: string, query: Record<string, string | number>) {
  const params = new URLSearchParams({ view });
  Object.entries(query).forEach(([key, value]) => params.set(key, String(value)));
  const response = await fetch(`/api/appstore/sweet-wallet-dashboard/data?${params}`, { cache: 'no-store' });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload.ok) throw Object.assign(new Error(payload.error || 'Dashboard request failed.'), { code: payload.code });
  return payload.result as Json;
}

export default function SweetWalletDashboardClient() {
  const [auth, setAuth] = useState<AuthStatus | null>(null);
  const [authAction, setAuthAction] = useState(false);
  const [configOpen, setConfigOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [providerNotice, setProviderNotice] = useState<string | null>(null);
  const configPanelRef = useRef<HTMLElement | null>(null);
  const activeAppRef = useRef<App>('sweet');
  const authGenerationRef = useRef(0);
  const loadRunRef = useRef(0);
  const [selectedApp, setSelectedApp] = useState<App>('sweet');
  const [appAction, setAppAction] = useState<App | null>(null);
  const [draft, setDraft] = useState<Partial<Config>>({});
  const [rpcJson, setRpcJson] = useState('{}');
  const [saving, setSaving] = useState(false);
  const [period, setPeriod] = useState<Period>('all');
  const [scope, setScope] = useState<Scope>('active');
  const [network, setNetwork] = useState<Network>('all');
  const [summary, setSummary] = useState<Json | null>(null);
  const [providers, setProviders] = useState<Json | null>(null);
  const [leverage, setLeverage] = useState<Json | null>(null);
  const [allocations, setAllocations] = useState<Json | null>(null);
  const [transactions, setTransactions] = useState<Json | null>(null);
  const [skip, setSkip] = useState(0);
  const [state, setState] = useState<'idle' | 'initial_loading' | 'ready' | 'refreshing' | 'partial' | 'empty' | 'stale' | 'error'>('idle');
  const [transactionState, setTransactionState] = useState<'idle' | 'initial_loading' | 'ready' | 'empty' | 'loading_page' | 'exhausted' | 'page_error'>('idle');
  const [error, setError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [loadingProgress, setLoadingProgress] = useState<LoadingProgress | null>(null);

  const applyConfig = useCallback((next: Config) => {
    setDraft(next);
    setRpcJson(JSON.stringify(next.evmRpcUrls, null, 2));
  }, []);
  const configSync = useSweetConfigSync({ auth, paused: !!appAction || authAction, onConfig: applyConfig });
  const { config, setConfig } = configSync;

  const applyAuthStatus = useCallback((next: AuthStatus) => {
    authGenerationRef.current += 1;
    activeAppRef.current = next.app;
    setSelectedApp(next.app);
    setAuth(next);
  }, []);

  const loadAuth = useCallback(async (app: App = activeAppRef.current) => {
    const generation = authGenerationRef.current;
    const params = new URLSearchParams({ app });
    const response = await fetch(`/api/appstore/sweet-wallet-dashboard/auth/status?${params}`, { cache: 'no-store' });
    const next = await response.json() as AuthStatus & { error?: string };
    if (!response.ok) throw new Error(next.error || 'Could not inspect Sweet sign-in.');
    if (generation === authGenerationRef.current) applyAuthStatus(next);
    return next;
  }, [applyAuthStatus]);

  const authSync = useSweetAuthSync({ auth, selectedApp, paused: !!appAction, generationRef: authGenerationRef, onStatus: applyAuthStatus });

  const refresh = useCallback(async (initial = false) => {
    if (!config?.configured) return;
    const appAtStart = selectedApp;
    const runId = ++loadRunRef.current;
    const totalSources = 5;
    setState(initial ? 'initial_loading' : 'refreshing');
    setLoadingProgress({
      runId,
      completed: 0,
      total: totalSources,
      label: initial ? 'Starting secure read-only requests' : 'Refreshing data sources',
      mode: initial ? 'initial' : 'refresh',
    });
    setError(null);
    try {
      const query = { period, scope };
      setTransactionState('initial_loading');
      const tracked = async <T,>(request: Promise<T>, label: string): Promise<T> => {
        const result = await request;
        if (activeAppRef.current === appAtStart && loadRunRef.current === runId) {
          setLoadingProgress((current) => current?.runId === runId ? {
            ...current,
            completed: Math.min(current.total, current.completed + 1),
            label,
          } : current);
        }
        return result;
      };
      const [nextSummary, nextProviders, nextLeverage, nextAllocations] = await Promise.all([
        tracked(api('summary', query), 'Earnings overview ready'),
        tracked(api('providers', { scope }), 'Provider balances ready'),
        tracked(api('leverage', { scope }), 'Hyperliquid rewards ready'),
        tracked(api('allocations', { period }), 'Network allocation ready'),
      ]);
      const nextTransactions = await tracked(
        api('transactions', { period, network, skip: 0, take: 10 }),
        'Recent activity ready',
      );
      if (activeAppRef.current !== appAtStart) return;
      setSummary(nextSummary);
      setProviders(nextProviders);
      setLeverage(nextLeverage);
      setAllocations(nextAllocations);
      setTransactions(nextTransactions);
      setTransactionState(nextTransactions.rows?.length ? (nextTransactions.hasMore ? 'ready' : 'exhausted') : 'empty');
      setSkip(0);
      const providerRows = (nextProviders.accounts || []).flatMap((account: Json) => account.providers || []);
      const partial = providerRows.some((provider: Json) => provider.state === 'partial' || provider.state === 'error');
      const empty = !providerRows.some((provider: Json) => (provider.items || []).length > 0)
        && Number(nextSummary.dashboard?.totalEarningUsd || 0) === 0;
      setState(partial ? 'partial' : empty ? 'empty' : 'ready');
      setLastUpdated(new Date());
      setLoadingProgress((current) => current?.runId === runId ? {
        ...current,
        completed: current.total,
        label: 'Dashboard ready',
      } : current);
      window.setTimeout(() => {
        if (loadRunRef.current === runId) setLoadingProgress(null);
      }, 420);
    } catch (loadError) {
      if (activeAppRef.current !== appAtStart) return;
      const message = loadError instanceof Error ? loadError.message : 'Could not load the dashboard.';
      setError(message);
      setState('error');
      setTransactionState('page_error');
      setLoadingProgress((current) => current?.runId === runId ? null : current);
    }
  }, [config?.configured, period, scope, network, selectedApp]);

  useEffect(() => {
    let cancelled = false;
    void loadAuth('sweet').catch((loadError) => {
      if (!cancelled) setError(loadError instanceof Error ? loadError.message : 'Could not initialize the dashboard.');
    });
    return () => { cancelled = true; };
  }, [loadAuth]);
  useEffect(() => {
    if (config?.configured) void refresh(summary === null);
  }, [config?.configured, period, scope, refresh]);
  useEffect(() => {
    if (!lastUpdated) return;
    const timer = window.setTimeout(() => {
      setState((current) => current === 'ready' || current === 'partial' || current === 'empty' ? 'stale' : current);
    }, 30_000);
    return () => window.clearTimeout(timer);
  }, [lastUpdated]);

  useEffect(() => {
    if (!configOpen) return;
    const frame = window.requestAnimationFrame(() => {
      configPanelRef.current?.scrollIntoView({ block: 'start' });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [configOpen]);

  const changeNetwork = (next: Network) => {
    setNetwork(next);
    setSkip(0);
    setError(null);
    setTransactionState('initial_loading');
  };

  const changePage = async (nextSkip: number) => {
    const appAtStart = selectedApp;
    setError(null);
    setTransactionState('loading_page');
    try {
      const next = await api('transactions', { period, network, skip: nextSkip, take: 10 });
      if (activeAppRef.current !== appAtStart) return;
      setTransactions(next);
      setSkip(nextSkip);
      setTransactionState(next.rows?.length ? (next.hasMore ? 'ready' : 'exhausted') : 'empty');
    } catch (loadError) {
      if (activeAppRef.current !== appAtStart) return;
      setTransactionState('page_error');
      setError(loadError instanceof Error ? loadError.message : 'Could not load transactions.');
    }
  };

  const switchApp = async (nextApp: App) => {
    if (nextApp === selectedApp || appAction) return;
    authGenerationRef.current += 1;
    const previousApp = selectedApp;
    activeAppRef.current = nextApp;
    setAppAction(nextApp);
    setError(null);
    setProviderNotice(null);
    setInviteOpen(false);
    try {
      if (config?.configured) {
        const response = await fetch('/api/appstore/sweet-wallet-dashboard/app', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ app: nextApp }),
        });
        const payload = await response.json().catch(() => ({})) as {
          app?: App;
          auth?: AuthStatus;
          config?: Config;
          error?: string;
        };
        if (!response.ok || !payload.app || !payload.auth || !payload.config) {
          throw new Error(payload.error || 'Could not switch the Sweet Wallet app.');
        }
        applyAuthStatus(payload.auth);
        setConfig(payload.config);
      } else {
        await loadAuth(nextApp);
      }
      setSummary(null);
      setProviders(null);
      setLeverage(null);
      setAllocations(null);
      setTransactions(null);
      setSkip(0);
      setState('idle');
      setTransactionState('idle');
      setLastUpdated(null);
    } catch (switchError) {
      activeAppRef.current = previousApp;
      setSelectedApp(previousApp);
      setError(switchError instanceof Error ? switchError.message : 'Could not switch the Sweet Wallet app.');
    } finally {
      setAppAction(null);
    }
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const response = await fetch('/api/appstore/sweet-wallet-dashboard/config', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          solanaRpcUrl: draft.solanaRpcUrl,
          evmRpcUrls: JSON.parse(rpcJson),
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || 'Could not save configuration.');
      setConfig(payload.config);
      setDraft(payload.config);
      setConfigOpen(false);
      setState('idle');
      setTimeout(() => void refresh(true), 0);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Could not save configuration.');
    } finally {
      setSaving(false);
    }
  };

  const beginSignIn = (provider: SweetAuthProvider) => {
    authGenerationRef.current += 1;
    setError(null);
    setProviderNotice(null);
    setAuth((current) => current ? { ...current, state: 'waiting_for_browser', pendingProvider: provider, pendingPhase: 'browser', message: null } : current);
  };

  const toggleConfig = () => {
    setProviderNotice(null);
    setConfigOpen((open) => !open);
  };

  const explainUnavailableProvider = async (provider: SweetAuthProvider) => {
    const label = SWEET_AUTH_PROVIDERS[provider].label;
    let latestAuth: AuthStatus;
    // A timed-out browser attempt can outlive the renderer's last status.
    // Refresh before deciding whether either provider can start a new attempt.
    try {
      latestAuth = await loadAuth();
    } catch (loadError) {
      setProviderNotice(loadError instanceof Error ? loadError.message : `Could not inspect ${label} sign-in.`);
      return;
    }
    if (latestAuth.state === 'waiting_for_browser') {
      const activeLabel = SWEET_AUTH_PROVIDERS[latestAuth.pendingProvider || 'google'].label;
      setProviderNotice(`Finish ${activeLabel} sign-in in your system browser. This page will update automatically.`);
      return;
    }
    if (latestAuth.providers[provider].available) {
      setProviderNotice(`${label} sign-in is ready. Press Continue with ${label} again to open your system browser.`);
      return;
    }
    const reason = latestAuth.providers[provider].reason || `${label} sign-in is unavailable.`;
    setProviderNotice(reason);
  };

  const signOut = async () => {
    authGenerationRef.current += 1;
    setAuthAction(true);
    setError(null);
    setInviteOpen(false);
    try {
      const response = await fetch('/api/appstore/sweet-wallet-dashboard/auth/logout', { method: 'POST' });
      const payload = await response.json().catch(() => ({})) as { config?: Config; error?: string };
      if (!response.ok || !payload.config) throw new Error(payload.error || 'Could not sign out of Sweet.');
      setConfig(payload.config);
      setSummary(null);
      setProviders(null);
      setLeverage(null);
      setAllocations(null);
      setTransactions(null);
      setState('idle');
      setTransactionState('idle');
      setConfigOpen(false);
      await loadAuth();
    } catch (signOutError) {
      setError(signOutError instanceof Error ? signOutError.message : 'Could not sign out of Sweet.');
    } finally {
      setAuthAction(false);
    }
  };

  const providerTotal = useMemo(() => Number(providers?.totalUnclaimedUsd || 0), [providers]);
  const initializationPending = config === null || auth === null || (auth.signedIn && !config.configured);
  const initializationCompleted = Number(auth !== null) + Number(config !== null && !initializationPending);
  const selectedAppLabel = APPS.find((app) => app.id === selectedApp)?.label || 'Previous app';
  const referralCode = typeof summary?.identity?.user?.referralCode === 'string'
    ? summary.identity.user.referralCode.trim() : '';
  const hasDashboardData = summary !== null;
  const transactionLoading = transactionState === 'initial_loading' || transactionState === 'loading_page';
  const loadingDetail = loadingProgress
    ? `${loadingProgress.completed} of ${loadingProgress.total} read-only sources ready`
    : '';
  const providerRows = (providers?.accounts || []).flatMap((account: Json) =>
    (account.providers || []).map((provider: Json) => ({ account: account.account, provider })),
  );
  const transactionRows = transactions?.rows || [];

  return (
    <main className={styles.shell} aria-busy={initializationPending || state === 'initial_loading' || state === 'refreshing'}>
      <div className={styles.ambientGlow} aria-hidden="true" />
      <div className={styles.page}>
        <header className={styles.header}>
          <div className={styles.brandBlock}>
            <div className={styles.brandMark} aria-hidden="true"><span>S</span></div>
            <div>
              <div className={styles.eyebrow}>W3I · managed dashboard</div>
              <h1>Web3Intelligence Earning Dashboard</h1>
              <p>One calm view of referral revenue, fee balances, and Hyperliquid rewards.</p>
            </div>
          </div>
          <div className={styles.headerActions}>
            <button type="button" className={styles.secondary} disabled={!config?.configured || !referralCode || !!appAction || authAction} onClick={() => setInviteOpen(true)}>
              Invite Friend
            </button>
            <button type="button" className={styles.tertiary} disabled={config === null} onClick={toggleConfig} aria-expanded={configOpen}>
              {configOpen ? 'Close settings' : 'Settings'}
            </button>
            {config?.configured ? (
              <button type="button" className={styles.tertiary} disabled={authAction} onClick={() => void signOut()}>
                {authAction ? 'Signing out…' : 'Sign out'}
              </button>
            ) : null}
            <button
              type="button"
              className={styles.primary}
              disabled={!config?.configured || state === 'initial_loading' || state === 'refreshing'}
              onClick={() => void refresh(false)}
            >
              <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M16.8 7.1A7 7 0 1 0 17 12h-2a5 5 0 1 1-.2-3.3L12.5 11H18V5.5l-1.2 1.6Z" /></svg>
              {state === 'refreshing' ? 'Updating…' : 'Refresh data'}
            </button>
          </div>
        </header>
        {inviteOpen && referralCode && config?.configured ? (
          <InviteFriendDialog referralCode={referralCode} app={selectedApp} onClose={() => setInviteOpen(false)} />
        ) : null}

        <section className={styles.appSwitcher} aria-labelledby="app-switcher-title">
          <div className={styles.switcherIntro}>
            <span>Workspace</span>
            <strong id="app-switcher-title">Choose an app view</strong>
          </div>
          <nav className={styles.appTabs} aria-label="Sweet application">
            {APPS.map((app) => (
              <button
                type="button"
                key={app.id}
                data-app={app.id}
                className={selectedApp === app.id ? styles.selectedApp : ''}
                aria-current={selectedApp === app.id ? 'page' : undefined}
                aria-busy={appAction === app.id}
                disabled={appAction !== null}
                onClick={() => void switchApp(app.id)}
              >
                <span className={styles.appIcon} aria-hidden="true"><Image src={app.icon} alt="" width={34} height={34} unoptimized /></span>
                <span className={styles.appName}><strong>{app.label}</strong><small>{appAction === app.id ? 'Switching…' : 'Dashboard'}</small></span>
                <span className={styles.appIndicator} aria-hidden="true" />
              </button>
            ))}
          </nav>
        </section>

        {appAction ? (
          <ProgressPanel
            compact
            indeterminate
            title={`Opening ${APPS.find((app) => app.id === appAction)?.label || 'Sweet'}`}
            detail="Switching the active Sweet session and preparing its dashboard"
            completed={0}
            total={1}
          />
        ) : null}

        <div className={styles.statusBar}>
          <div className={styles.liveStatus} role="status" aria-live="polite">
            <span className={`${styles.statusDot} ${styles[state]}`} aria-hidden="true" />
            <strong>{DASHBOARD_STATE_LABELS[state]}</strong>
            <span>{selectedAppLabel}{lastUpdated ? ` · updated ${lastUpdated.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}</span>
          </div>
          <div className={styles.safety}>
            <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 2 4 4.5v4.2c0 4 2.4 7.5 6 9.3 3.6-1.8 6-5.3 6-9.3V4.5L10 2Zm0 3 3 1.2v2.5c0 2.5-1.2 4.8-3 6.2-1.8-1.4-3-3.7-3-6.2V6.2L10 5Z" /></svg>
            <span><strong>Funds stay read-only.</strong> Profit-wallet settings are editable; no keys, signatures, claims, or transactions.</span>
          </div>
        </div>

        {error ? <div className={styles.error} role="alert"><strong>Something needs attention</strong><span>{error}</span></div> : null}

        {configSync.error ? <div className={styles.error} role="alert"><span>{configSync.error}</span><button type="button" className={styles.secondary} onClick={configSync.retry}>Retry loading dashboard</button></div> : null}

        {initializationPending && !error && !configSync.error ? (
          <>
            <ProgressPanel
              title={auth?.signedIn ? "Loading your dashboard" : "Preparing Web3Intelligence Earning Dashboard"}
              detail={initializationCompleted === 0 ? 'Checking local configuration and Sweet account access' : 'Account access ready · finishing workspace setup'}
              completed={initializationCompleted}
              total={2}
            />
            <DashboardLoadingSkeleton />
          </>
        ) : null}

        {!initializationPending && !auth?.signedIn && !config?.configured ? (
          <section className={styles.signInPanel}>
            <div className={styles.signInCopy}>
              <span className={styles.sectionKicker}>Sweet account</span>
              <h2>Bring your earnings into focus.</h2>
              <p>Sign in with the same identity you use for Sweet Wallet. W3I receives the resulting Sweet session, never your Google or Apple password.</p>
              <div className={styles.trustList}>
                <span><b>01</b> Opens in your system browser</span>
                <span><b>02</b> Returns an encrypted Sweet session</span>
                <span><b>03</b> Keeps financial actions read-only</span>
              </div>
            </div>
            <SweetSignInCard
              auth={auth}
              appLabel={selectedAppLabel}
              notice={authSync.syncError || (configOpen ? null : providerNotice)}
              onBegin={beginSignIn}
              onUnavailable={(provider) => void explainUnavailableProvider(provider)}
              showProgress={authSync.showProgress}
              cancelling={authSync.cancelling}
              onCancel={() => void authSync.cancelSignIn()}
            >
              <ProgressPanel
                compact
                indeterminate
                title={auth?.pendingPhase === 'verifying' ? 'Finishing sign-in' : 'Waiting for browser sign-in'}
                detail={auth?.pendingPhase === 'verifying' ? 'Checking your Sweet account' : `Finish with ${SWEET_AUTH_PROVIDERS[auth?.pendingProvider || 'google'].label}; this page will update automatically`}
                completed={0}
                total={1}
              />
            </SweetSignInCard>
          </section>
        ) : null}

        {configOpen ? (
          <section ref={configPanelRef} className={styles.configPanel}>
            <div className={styles.sectionHead}>
              <div><span className={styles.sectionKicker}>Network settings</span><h2>RPC overrides</h2><p>Optional endpoints for teams that manage their own infrastructure.</p></div>
              <small>Blank fields use Sweet Wallet's managed Alchemy defaults.</small>
            </div>
            {providerNotice ? <div className={styles.configNotice} role="status">{providerNotice}</div> : null}
            <div className={styles.formGrid}>
              <label className={styles.wide}><span>Solana RPC override</span><input value={draft.solanaRpcUrl || ''} placeholder="Managed Alchemy default" onChange={(event) => setDraft({ ...draft, solanaRpcUrl: event.target.value })} /></label>
              <label className={styles.wide}><span>EVM RPC overrides by chain id</span><textarea rows={6} value={rpcJson} placeholder="{}" onChange={(event) => setRpcJson(event.target.value)} /></label>
            </div>
            <div className={styles.configActions}>
              <span>Managed chain ids: {config?.managedRpc.evmChainIds.join(', ') || '1, 10, 56, 137, 8453, 42161, 43114'}. Credentials stay host-only.</span>
              <div><button type="button" className={styles.secondary} onClick={toggleConfig}>Cancel</button><button type="button" className={styles.primary} disabled={saving} onClick={() => void save()}>{saving ? 'Saving…' : 'Save RPC overrides'}</button></div>
            </div>
          </section>
        ) : null}

        {!initializationPending && config?.configured ? (
          <ProfitWalletManager
            app={selectedApp}
            appLabel={selectedAppLabel}
            onSaved={() => void refresh(true)}
          />
        ) : null}

        {!initializationPending && config?.configured ? (
          <AdsSettingsManager app={selectedApp} appLabel={selectedAppLabel} />
        ) : null}

        {!initializationPending && config?.configured ? (
          <>
            <section className={styles.commandBar} aria-label="Dashboard filters">
              <div className={styles.commandSummary}><span>Viewing</span><strong>{selectedAppLabel} performance</strong></div>
              <div className={styles.filterSet}>
                <span>Period</span>
                <div>{PERIODS.map((item) => <button type="button" key={item} aria-pressed={period === item} className={period === item ? styles.selected : ''} onClick={() => setPeriod(item)}>{item}</button>)}</div>
              </div>
              <div className={styles.filterSet}>
                <span>Accounts</span>
                <div><button type="button" aria-pressed={scope === 'active'} className={scope === 'active' ? styles.selected : ''} onClick={() => setScope('active')}>Active</button><button type="button" aria-pressed={scope === 'all'} className={scope === 'all' ? styles.selected : ''} onClick={() => setScope('all')}>All</button></div>
              </div>
            </section>

            {loadingProgress ? (
              <ProgressPanel
                compact={hasDashboardData}
                title={loadingProgress.label}
                detail={loadingDetail}
                completed={loadingProgress.completed}
                total={loadingProgress.total}
              />
            ) : null}

            {!hasDashboardData && state === 'initial_loading' ? (
              <DashboardLoadingSkeleton />
            ) : (
              <>
                <section className={styles.metrics} aria-label="Earnings overview">
                  <article className={styles.heroMetric}>
                    <div className={styles.metricTop}><span>Available balance</span><small>Unclaimed</small></div>
                    <strong>{money(summary?.totalUnclaimedUsd)}</strong>
                    <p>Across provider fees and Hyperliquid rewards</p>
                    <div className={styles.heroBreakdown}>
                      <div><span>Provider fees</span><b>{money(providerTotal)}</b></div>
                      <div><span>Hyperliquid</span><b>{money(leverage?.totalUnclaimedRewardsUsd)}</b></div>
                    </div>
                  </article>
                  <article className={styles.metricCard}><div className={styles.metricTop}><span>Total earning</span><i aria-hidden="true">$</i></div><strong>{money(summary?.dashboard?.totalEarningUsd)}</strong><small>{period === 'all' ? 'All-time performance' : `Current ${period}`}</small></article>
                  <article className={styles.metricCard}><div className={styles.metricTop}><span>Referrals</span><i aria-hidden="true">↗</i></div><strong>{compact(summary?.dashboard?.totalReferrals)}</strong><small>Code · {summary?.identity?.user?.referralCode || 'Not available'}</small></article>
                  <article className={styles.metricCard}><div className={styles.metricTop}><span>Fee events</span><i aria-hidden="true">≋</i></div><strong>{compact(summary?.dashboard?.feeTransactions)}</strong><small>Received transactions</small></article>
                  <article className={styles.metricCard}><div className={styles.metricTop}><span>Ad engagement</span><i aria-hidden="true">◎</i></div><strong>{compact(summary?.dashboard?.adViews)}</strong><small>{compact(summary?.dashboard?.adClicks)} clicks</small></article>
                </section>

                <div className={styles.twoColumn}>
              <section className={styles.panel}>
                <div className={styles.sectionHead}><div><span className={styles.sectionKicker}>Claimable reads</span><h2>Fee providers</h2><p>Balances grouped by referral account and source.</p></div><small>Relay · ParaSwap · Jupiter · deBridge</small></div>
                {providerRows.length ? (
                  <div className={styles.providerGrid}>
                    {providerRows.map(({ account, provider }: Json) => (
                      <article className={styles.provider} key={`${account.id}-${provider.provider}`}>
                        <div className={styles.providerHead}><div><strong>{provider.provider}</strong><small>{account.name}</small></div><span className={`${styles.pill} ${styles[String(provider.state)] || ''}`}>{stateLabel(provider.state)}</span></div>
                        <b>{money((provider.items || []).reduce((sum: number, item: Json) => sum + Number(item.amountUsd || 0), 0))}</b>
                        <div className={styles.balanceList}>
                          {(provider.items || []).slice(0, 4).map((item: Json) => <p key={item.key}><span>{item.symbol}<small>{item.network}</small></span><span>{item.amount}<small>{money(item.amountUsd)}</small></span></p>)}
                        </div>
                        {(provider.items || []).length > 4 ? <em>+{provider.items.length - 4} more balances</em> : null}
                        {provider.notice ? <em>{provider.notice}</em> : null}
                      </article>
                    ))}
                  </div>
                ) : <div className={styles.dataEmpty}><span aria-hidden="true">◇</span><strong>No provider balances yet</strong><p>Try another account scope or refresh when activity is available.</p></div>}
              </section>

              <section className={styles.panel}>
                <div className={styles.sectionHead}><div><span className={styles.sectionKicker}>Leverage rewards</span><h2>Hyperliquid</h2><p>Referral rewards and volume at a glance.</p></div><small>Claims disabled</small></div>
                {(leverage?.accounts || []).length ? (
                  <div className={styles.leverageList}>
                    {(leverage?.accounts || []).map((row: Json) => (
                      <article key={row.account?.id || 'active'}>
                        <div><strong>{row.account?.name || 'Account'}</strong><span className={styles.pill}>{stateLabel(row.stage)}</span></div>
                        {row.state === 'ready' ? <><b>{money(row.unclaimedRewardsUsd)}</b><small>Unclaimed rewards</small><p>{money(row.claimedRewardsUsd)} claimed <span>·</span> {compact(row.cumulativeVolume)} volume</p></> : <p>{row.stage === 'setup_fee_collection' ? 'Add an EVM fee address to load this account.' : 'Hyperliquid status is unavailable.'}</p>}
                      </article>
                    ))}
                  </div>
                ) : <div className={styles.dataEmpty}><span aria-hidden="true">◇</span><strong>No reward account found</strong><p>Hyperliquid referral status will appear here when available.</p></div>}
                <div className={styles.allocation}>
                  <div className={styles.allocationTitle}><h3>Fees by network</h3><span>{period}</span></div>
                  {(allocations?.allocations || []).map((row: Json) => <div key={row.network}><span><i aria-hidden="true" />{String(row.network || 'unknown').toUpperCase()}</span><strong>{money(row.totalUsd)}</strong></div>)}
                  {!allocations?.allocations?.length ? <p>No fee allocation rows for this period.</p> : null}
                </div>
              </section>
            </div>

            <section className={`${styles.panel} ${styles.transactionsPanel}`}>
              <div className={styles.transactionHead}>
                <div className={styles.sectionHead}><div><span className={styles.sectionKicker}>Activity</span><h2>Latest referral swaps</h2><p>Recent fee events across supported networks.</p></div><small className={styles.pill}>{stateLabel(transactionState)}</small></div>
                <div className={styles.networkFilter}><span>Network</span><div className={styles.networks}>{NETWORKS.map((item) => <button type="button" key={item} aria-pressed={network === item} className={network === item ? styles.selected : ''} onClick={() => changeNetwork(item)}>{item}</button>)}</div></div>
              </div>
              <div className={styles.tableWrap}>
                {transactionLoading ? <div className={styles.tableLoadingIndicator} role="status"><span /><strong>{transactionState === 'loading_page' ? 'Loading page…' : 'Loading activity…'}</strong></div> : null}
                <table className={transactionLoading && transactionRows.length ? styles.tableRefreshing : ''}><thead><tr><th>Time</th><th>Provider</th><th>Route</th><th>Received fee</th><th>Network</th><th>Transaction</th></tr></thead><tbody>
                  {transactionLoading && !transactionRows.length ? <TransactionSkeletonRows /> : transactionRows.map((row: Json) => (
                    <tr key={row.id || row.txHash}>
                      <td data-label="Time">{row.createdAt ? new Date(row.createdAt).toLocaleString() : '—'}</td>
                      <td data-label="Provider"><strong>{row.provider || '—'}</strong></td>
                      <td data-label="Route"><span className={styles.route}>{row.amountInSymbol || '—'} <i>→</i> {row.amountOutSymbol || '—'}</span></td>
                      <td data-label="Received fee"><strong>{row.feeReceive || '0'} {row.receiveFeeSymbol || ''}</strong><small>{money(row.receiveFeeUsd)}</small></td>
                      <td data-label="Network"><span className={styles.networkBadge}>{String(row.feeNetworkType || row.network || '—').toUpperCase()}</span></td>
                      <td data-label="Transaction" title={row.txHash}><span className={styles.hash}>{row.txHash ? `${row.txHash.slice(0, 8)}…${row.txHash.slice(-6)}` : '—'}</span></td>
                    </tr>
                  ))}
                </tbody></table>
                {!transactionRows.length && !transactionLoading ? <div className={styles.tableEmpty}><span aria-hidden="true">↗</span><strong>No matching swaps</strong><p>Try a different period or network.</p></div> : null}
              </div>
              <div className={styles.pagination}>
                <span>{transactionRows.length ? `${skip + 1}–${skip + transactionRows.length}` : 'No results'}</span>
                <div><button type="button" className={styles.secondary} disabled={skip === 0 || transactionState === 'loading_page'} onClick={() => void changePage(Math.max(0, skip - 10))}>Previous</button><button type="button" className={styles.secondary} disabled={!transactions?.hasMore || transactionState === 'loading_page'} onClick={() => void changePage(skip + 10)}>Next</button></div>
              </div>
            </section>

            <footer className={styles.footer}><span>Six read-only views are also available to every local provider through MCP.</span><strong>{lastUpdated ? `Last refresh ${lastUpdated.toLocaleTimeString()}` : 'Waiting for first refresh'}</strong></footer>
              </>
            )}
          </>
        ) : null}
      </div>
    </main>
  );
}
