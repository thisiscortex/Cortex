'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import type { AntigravityMcpCatalogEntry } from '@/lib/antigravity-mcp-catalog';
import styles from './antigravity.module.css';
import FeatureErrorBlock from '../error-recovery/FeatureErrorBlock';
import { observedFetch } from '@/lib/observability/observed-fetch';

export default function AntigravityMcpCatalog({ refreshKey }: { refreshKey: number }) {
  const t = useTranslations('mcpManager');
  const [query, setQuery] = useState('');
  const [entries, setEntries] = useState<AntigravityMcpCatalogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [errorOperationId, setErrorOperationId] = useState(() => crypto.randomUUID());
  const [retryKey, setRetryKey] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setEntries([]);
    const timer = setTimeout(() => {
      observedFetch(`/api/mcp/antigravity/catalog?q=${encodeURIComponent(query.trim())}`, { signal: controller.signal })
        .then(async (response) => {
          const data = await response.json();
          if (!response.ok) throw new Error(data.code === 'desktop_unavailable' ? t('antigravityStoreDesktopRequired') : t('antigravityStoreError'));
          if (!controller.signal.aborted) setEntries(Array.isArray(data.entries) ? data.entries : []);
        })
        .catch((failure) => {
          if (!controller.signal.aborted) {
            setErrorOperationId(crypto.randomUUID());
            setError(failure instanceof Error ? failure.message : t('antigravityStoreError'));
          }
        })
        .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    }, 300);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, refreshKey, retryKey, t]);

  return <div>
    <input className={styles.search} type="search" maxLength={200} value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t('antigravityStoreSearch')} aria-label={t('antigravityStoreSearch')} />
    <p className={styles.note}>{t('antigravityStoreNote')}</p>
    {error && <FeatureErrorBlock message={error}
      target={{ feature: 'mcp-operation', operationId: errorOperationId, provider: 'antigravity' }}
      operation="Antigravity MCP catalog" compact
      onRetry={() => setRetryKey((key) => key + 1)}
      onSelfFix={async () => { setRetryKey((key) => key + 1); return 'Antigravity MCP catalog refresh restarted.'; }} />}
    <div aria-live="polite" aria-busy={loading}>
      {loading ? <div className="mcp-empty">{t('loading')}</div> : entries.length ? <ul className={styles.catalog}>{entries.map((entry) => <li key={entry.id}>
        <div className={styles.catalogText}><strong>{entry.title}</strong><p>{entry.description}</p></div>
        {entry.installed ? <span className={styles.installed}>{t('antigravityStoreInstalled')}</span> : entry.link && <a className={styles.setupLink} href={entry.link} target="_blank" rel="noopener noreferrer">{t('antigravityStoreSetup')}</a>}
      </li>)}</ul> : !error && <div className="mcp-empty">{t('antigravityStoreEmpty')}</div>}
    </div>
  </div>;
}
