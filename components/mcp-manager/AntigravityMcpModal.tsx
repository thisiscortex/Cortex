'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { RefreshCw, X } from 'lucide-react';
import { AppOverlay } from '../NativeViewOcclusion';
import UserMcpsPanel from '../user-mcps/UserMcpsPanel';
import McpSourceTabs, { type McpSource } from '../user-mcps/McpSourceTabs';
import styles from './antigravity.module.css';
import AntigravityMcpCatalog from './AntigravityMcpCatalog';
import FeatureErrorBlock from '../error-recovery/FeatureErrorBlock';
import { observedFetch } from '@/lib/observability/observed-fetch';

type Server = { name: string; status: string };

// Antigravity's native config is read-only here: active turns temporarily
// inject/restore MCP entries. My MCPs registration/delete uses agy through the
// host and refuses mutation while the shared configuration lock is held.
export default function AntigravityMcpModal({ open, onClose, onCreateUserMcp }: {
  open: boolean; onClose: () => void; onCreateUserMcp?: () => void;
}) {
  const t = useTranslations('mcpManager');
  const [source, setSource] = useState<McpSource>('provider');
  const [providerView, setProviderView] = useState<'store' | 'configured'>('store');
  const [refreshKey, setRefreshKey] = useState(0);
  const [servers, setServers] = useState<Server[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorOperationId, setErrorOperationId] = useState(() => crypto.randomUUID());
  const card = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    setSource('provider');
    setProviderView('store');
    card.current?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    observedFetch('/api/mcp?provider=antigravity', { signal: controller.signal })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
        if (!controller.signal.aborted) setServers(Array.isArray(data.servers) ? data.servers : []);
      })
      .catch((failure) => {
        if (!controller.signal.aborted) {
          setErrorOperationId(crypto.randomUUID());
          setError(failure instanceof Error ? failure.message : 'Could not load MCP servers');
        }
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [open, refreshKey]);

  if (!open) return null;
  return (
    <AppOverlay className="mcp-overlay" onClick={onClose} role="presentation">
      <div className={`mcp-card ${styles.card}`} role="dialog" aria-modal="true" aria-label="Antigravity MCP" tabIndex={-1} ref={card} onClick={(event) => event.stopPropagation()}>
        <div className="mcp-head">
          <div><div className="mcp-title">MCP</div><div className="mcp-subtitle">Antigravity</div></div>
          <div className="mcp-head-actions">
            <button type="button" className="mcp-icon-btn" title={t('refresh')} aria-label={t('refresh')} onClick={() => setRefreshKey((key) => key + 1)}><RefreshCw size={16} className={loading ? 'mcp-spin' : undefined} /></button>
            <button type="button" className="mcp-icon-btn" title={t('close')} aria-label={t('close')} onClick={onClose}><X size={16} /></button>
          </div>
        </div>
        <McpSourceTabs value={source} onChange={setSource} />
        <div className={styles.content}>
          {source === 'mine' ? <UserMcpsPanel refreshKey={refreshKey} diagnosticProvider="antigravity" onCreate={onCreateUserMcp} onChanged={() => setRefreshKey((key) => key + 1)} registrationProviders={['claude', 'codex', 'antigravity']} /> : <>
            <div className={styles.providerViews} role="group" aria-label={t('antigravityStoreSections')}>
              <button type="button" aria-pressed={providerView === 'store'} onClick={() => setProviderView('store')}>{t('antigravityStore')}</button>
              <button type="button" aria-pressed={providerView === 'configured'} onClick={() => setProviderView('configured')}>{t('antigravityStoreConfigured')}</button>
            </div>
            {providerView === 'store' ? <AntigravityMcpCatalog refreshKey={refreshKey} /> : <>
            <p className={styles.note}>{t('antigravityConfigNote')}</p>
            {error && <FeatureErrorBlock message={error}
              target={{ feature: 'mcp-operation', operationId: errorOperationId, provider: 'antigravity' }}
              operation="Antigravity MCP readback" compact
              onRetry={() => setRefreshKey((key) => key + 1)}
              onSelfFix={async () => { setRefreshKey((key) => key + 1); return 'Antigravity MCP readback restarted.'; }} />}
            {loading ? <div className="mcp-empty">{t('loading')}</div> : servers.length ? <ul className={styles.list}>{servers.map((server) => <li key={server.name}><strong>{server.name}</strong><span>{t(server.status === 'disabled' ? 'antigravityDisabled' : 'antigravityConfigured')}</span></li>)}</ul> : !error && <div className="mcp-empty">{t('noServersInstalled')}</div>}
            </>}
          </>}
        </div>
      </div>
    </AppOverlay>
  );
}
