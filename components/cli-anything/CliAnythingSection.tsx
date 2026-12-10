'use client';

import { Check, Download, LoaderCircle, RefreshCw, Square, Trash2, TriangleAlert, Wrench } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import styles from './cli-anything.module.css';

type LifecycleAction = 'install' | 'update' | 'repair' | 'uninstall';

interface CatalogItem {
  id: string;
  displayName: string;
  description: string;
  category: string;
  upstreamVersion: string;
  trustedVersion?: string;
  trust: 'qualified' | 'review-required' | 'unsupported' | 'blocked';
  trustReason?: string;
  requires?: string;
  installed: boolean;
  installedVersion?: string;
  updateAvailable: boolean;
}

interface Plan {
  planId: string;
  toolId: string;
  action: LifecycleAction;
  displayName: string;
  targetVersion: string;
  requires: string;
  warnings: string[];
}

interface Operation {
  id: string;
  toolId: string;
  action: LifecycleAction;
  state: 'queued' | 'running' | 'success' | 'error' | 'cancelled';
  phase: string;
  progress: number;
  message: string;
  output: string[];
  error?: string;
}

function active(operation: Operation | null): boolean {
  return operation?.state === 'queued' || operation?.state === 'running';
}

export default function CliAnythingSection() {
  const t = useTranslations('cliAnything');
  const [items, setItems] = useState<CatalogItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [plan, setPlan] = useState<Plan | null>(null);
  const [operation, setOperation] = useState<Operation | null>(null);

  const load = useCallback(async (refresh = false) => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(`/api/cli-anything/catalog${refresh ? '?refresh=1' : ''}`, {
        cache: 'no-store',
        headers: { 'X-Cortex-CLI-Anything-Check': '1' },
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
      setItems(Array.isArray(data.items) ? data.items : []);
      setWarning(typeof data.warning === 'string' ? data.warning : null);
      setLoaded(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => { void load(false); }, [load]);

  useEffect(() => {
    if (!operation || !active(operation)) return;
    let cancelled = false;
    const poll = async () => {
      try {
        const response = await fetch(`/api/cli-anything/operations?id=${encodeURIComponent(operation.id)}`, {
          cache: 'no-store',
          headers: { 'X-Cortex-CLI-Anything-Check': '1' },
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.operation) throw new Error(data.error || t('progressFailed'));
        if (!cancelled) setOperation(data.operation);
      } catch (cause) {
        if (!cancelled) setError(cause instanceof Error ? cause.message : t('progressFailed'));
      }
    };
    void poll();
    const timer = window.setInterval(() => { void poll(); }, 1_000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [operation?.id, operation?.state, t]);

  useEffect(() => {
    if (!operation || active(operation)) return;
    void load(false);
  }, [operation?.id, operation?.state, load]);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return items.filter((item) => !needle
      || `${item.displayName} ${item.description} ${item.category}`.toLowerCase().includes(needle));
  }, [items, query]);

  const post = useCallback(async (body: Record<string, unknown>) => {
    const response = await fetch('/api/cli-anything/operations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Cortex-CLI-Anything': '1' },
      body: JSON.stringify(body),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
    return data;
  }, []);

  const prepare = useCallback(async (item: CatalogItem, action: LifecycleAction) => {
    setError(null);
    try {
      const data = await post({ command: 'plan', toolId: item.id, action });
      setPlan(data.plan);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('planFailed'));
    }
  }, [post, t]);

  const start = useCallback(async () => {
    if (!plan) return;
    setError(null);
    try {
      const data = await post({ command: 'start', planId: plan.planId });
      setOperation(data.operation);
      setPlan(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('startFailed'));
    }
  }, [plan, post, t]);

  const stop = useCallback(async () => {
    if (!operation) return;
    try {
      const data = await post({ command: 'stop', operationId: operation.id });
      setOperation(data.operation);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('stopFailed'));
    }
  }, [operation, post, t]);

  return (
    <section className={styles.section} aria-label={t('title')}>
      <div className={styles.header}>
        <div>
          <div className={styles.title}>{t('title')}</div>
          <div className={styles.note}>{t('note')}</div>
        </div>
        <button type="button" className={styles.secondary} onClick={() => void load(true)} disabled={loading || active(operation)}>
          {loading ? <LoaderCircle size={13} className={styles.spin} /> : <RefreshCw size={13} />}
          {t('refresh')}
        </button>
      </div>

      {loaded && <input className={styles.search} value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t('search')} />}
      {warning && <div className={styles.warning}>{warning}</div>}
      {error && <div className={styles.error} role="alert">{error}</div>}

      {plan && (
        <div className={styles.confirm} role="alert">
          <strong>{t('confirmTitle', { action: plan.action, name: plan.displayName })}</strong>
          <div>{t('confirmVersion', { version: plan.targetVersion })}</div>
          <div>{plan.requires}</div>
          {plan.warnings.map((item) => <div key={item}>• {item}</div>)}
          <div className={styles.actions}>
            <button type="button" className={styles.primary} onClick={() => void start()}>{t('confirm')}</button>
            <button type="button" className={styles.secondary} onClick={() => setPlan(null)}>{t('cancel')}</button>
          </div>
        </div>
      )}

      {operation && (
        <div className={operation.state === 'success' ? styles.success : operation.state === 'error' ? styles.error : styles.operation}>
          <div className={styles.operationHead}>
            <span>{operation.state === 'success' ? <Check size={14} /> : operation.state === 'error' ? <TriangleAlert size={14} /> : <LoaderCircle size={14} className={styles.spin} />}</span>
            <span>{operation.message}</span>
            {active(operation) && <button type="button" className={styles.secondary} onClick={() => void stop()}><Square size={12} /> {t('stop')}</button>}
          </div>
          {active(operation) && <div className={styles.progress}><span style={{ width: `${Math.max(0, Math.min(100, operation.progress))}%` }} /></div>}
          {operation.error && <div>{operation.error}</div>}
          {!!operation.output?.length && <details><summary>{t('details')}</summary><pre>{operation.output.slice(-12).join('\n')}</pre></details>}
        </div>
      )}

      <div className={styles.list}>
        {visible.map((item) => (
          <article className={styles.row} key={item.id}>
            <div className={styles.rowBody}>
              <div className={styles.rowTitle}>{item.displayName} <span>{item.category}</span></div>
              <div className={styles.description}>{item.description}</div>
              <div className={styles.meta}>
                {item.trust === 'qualified' ? t('qualified') : t('reviewRequired')}
                {' · '}{item.installed ? t('installedVersion', { version: item.installedVersion || '?' }) : t('availableVersion', { version: item.trustedVersion || item.upstreamVersion })}
              </div>
              {item.requires && <div className={styles.requires}>{item.requires}</div>}
            </div>
            <div className={styles.actions}>
              {item.trust !== 'qualified' ? <span className={styles.blocked}>{item.trustReason}</span> : item.installed ? <>
                <button type="button" className={styles.secondary} onClick={() => void prepare(item, item.updateAvailable ? 'update' : 'repair')} disabled={active(operation)}>
                  <Wrench size={13} /> {item.updateAvailable ? t('update') : t('repair')}
                </button>
                <button type="button" className={styles.danger} onClick={() => void prepare(item, 'uninstall')} disabled={active(operation)}>
                  <Trash2 size={13} /> {t('uninstall')}
                </button>
              </> : <button type="button" className={styles.primary} onClick={() => void prepare(item, 'install')} disabled={active(operation)}>
                <Download size={13} /> {t('install')}
              </button>}
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
