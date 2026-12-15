'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ArrowLeft, LoaderCircle, Network, RefreshCw, Search, X } from 'lucide-react';
import { AppOverlay } from '../NativeViewOcclusion';
import KnowledgeGraphView2D from '../KnowledgeGraphView2D';
import { KnowledgeGraphEntityContext } from '../KnowledgeGraphApp';
import ObsidianVaultButton from '../ObsidianVaultButton';
import type { GraphView } from '@/lib/knowledge-graph';
import type { SearchResult } from '@/lib/knowledge-graph/types';
import type { Provider } from './types';

export function KnowledgeGraphSyncButton({
  target,
}: {
  target: { providerKind: Provider; slug: string; sessionId: string };
}) {
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('sessionWorkspace');

  const [state, setState] = useState<'idle' | 'building' | 'error'>('idle');
  // True while a fresher graph is being extracted behind an already-shown
  // cached one — the popup stays interactive throughout.
  const [syncing, setSyncing] = useState(false);
  // Last failure, shown where the user can act on it rather than swallowed.
  const [error, setError] = useState<string | null>(null);
  // The conversation graph + its vault, shown in an in-app popup (from which
  // the user can rebuild it, or open it in Obsidian).
  const [result, setResult] = useState<{ graph: GraphView; vaultDir: string } | null>(null);
  // Guards the async swap-in: a popup closed (or re-opened) mid-sync must not
  // have a late response overwrite what the user is looking at now.
  const requestRef = useRef(0);

  const request = useCallback(async (body: Record<string, unknown>) => {
    const res = await fetch('/api/knowledge-graph/build-conversation-vault', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...target, ...body }),
    });
    const data = await res.json().catch(() => null);
    // The server explains WHY a build failed (an LLM extraction that timed out
    // is fixable — retry, or switch extractor), so carry that message through
    // instead of collapsing every failure into a bare error state.
    if (!res.ok) throw new Error(data?.error || 'Could not build the graph');
    if (!data?.graph) throw new Error('The build returned no graph');
    return data as { graph: GraphView; vaultDir?: string; stale?: boolean; syncing?: boolean };
  }, [target]);

  const open = useCallback(async () => {
    const id = ++requestRef.current;
    setState('building');
    setError(null);
    try {
      // Serve the cached graph first, however stale — this is the click the
      // user is waiting on.
      const cached = await request({ allowStale: true });
      if (id !== requestRef.current) return;
      setResult({ graph: cached.graph, vaultDir: cached.vaultDir || '' });
      setState('idle');
      // Only follow up when the server actually started a refresh. A stale
      // graph on a conversation whose turn is still running is left alone on
      // purpose — asking for it now would force the extraction the server just
      // decided to defer until the turn completes.
      if (!cached.syncing) return;

      // A refresh is already running server-side; this request joins it instead
      // of starting a second extraction.
      setSyncing(true);
      try {
        const fresh = await request({});
        if (id !== requestRef.current) return;
        setResult({ graph: fresh.graph, vaultDir: fresh.vaultDir || '' });
      } catch (e) {
        // Keep showing the cached graph — it is still useful — but say why it
        // did not get any newer.
        if (id === requestRef.current) setError(e instanceof Error ? e.message : 'Sync failed');
      } finally {
        if (id === requestRef.current) setSyncing(false);
      }
    } catch (e) {
      if (id !== requestRef.current) return;
      setError(e instanceof Error ? e.message : 'Could not build the graph');
      setState('error');
      setTimeout(() => setState('idle'), 6000);
    }
  }, [request]);

  const rebuild = useCallback(async () => {
    const id = ++requestRef.current;
    setSyncing(true);
    setError(null);
    try {
      const fresh = await request({ force: true });
      if (id !== requestRef.current) return;
      setResult({ graph: fresh.graph, vaultDir: fresh.vaultDir || '' });
    } catch (e) {
      // Keep showing the current graph, with the reason the rebuild failed.
      if (id === requestRef.current) setError(e instanceof Error ? e.message : 'Rebuild failed');
    } finally {
      if (id === requestRef.current) setSyncing(false);
    }
  }, [request]);

  const title = state === 'building' ? ui('graphOpening')
    : state === 'error' ? (error || ui('graphFailed'))
      : ui('graphTitle');

  return (
    <>
      <button
        type="button"
        className="browser-quick-btn kg-sync-quick-btn"
        onClick={open}
        disabled={state === 'building'}
        aria-label={title}
        title={title}
      >
        {state === 'building' ? (
          <LoaderCircle className="quick-icon" size={17} strokeWidth={2.2} aria-hidden="true" style={{ animation: 'spin 0.8s linear infinite' }} />
        ) : (
          <Network className="quick-icon" size={17} strokeWidth={2.2} aria-hidden="true" />
        )}
      </button>
      {result && (
        <ConversationGraphPopup
          graph={result.graph}
          vaultDir={result.vaultDir}
          syncing={syncing}
          error={error}
          onRebuild={rebuild}
          onClose={() => { requestRef.current++; setSyncing(false); setResult(null); }}
        />
      )}
    </>
  );
}
// Shows the per-conversation knowledge graph in-app (the same 3D view as the
// /knowledge page). `syncing` means a fresher graph is being extracted behind
// the one on screen; the view stays usable and swaps when it lands. Also offers
// a forced rebuild and the hand-off to the Obsidian desktop app.
function ConversationGraphPopup({
  graph,
  vaultDir,
  syncing,
  error,
  onRebuild,
  onClose,
}: {
  graph: GraphView;
  vaultDir: string;
  syncing: boolean;
  error: string | null;
  onRebuild: () => void;
  onClose: () => void;
}) {
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('sessionWorkspace');
  const [entityQuery, setEntityQuery] = useState('');
  const [entityResult, setEntityResult] = useState<SearchResult | null>(null);
  const [entitySearching, setEntitySearching] = useState(false);
  const [entityError, setEntityError] = useState<string | null>(null);
  const entityRequestRef = useRef(0);

  const clearEntitySearch = useCallback(() => {
    entityRequestRef.current++;
    setEntityQuery('');
    setEntityResult(null);
    setEntitySearching(false);
    setEntityError(null);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (entityResult || entitySearching || entityError) clearEntitySearch();
      else onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [clearEntitySearch, entityError, entityResult, entitySearching, onClose]);

  const openEntitySearch = useCallback(async (name: string) => {
    const query = name.trim();
    if (!query) return;
    const requestId = ++entityRequestRef.current;
    setEntityQuery(query);
    setEntitySearching(true);
    setEntityError(null);
    setEntityResult(null);
    try {
      const res = await fetch(`/api/knowledge-graph/search?q=${encodeURIComponent(query)}`);
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error || 'Search failed');
      if (requestId !== entityRequestRef.current) return;
      const nextResult = data as SearchResult;
      if (!nextResult.primary) throw new Error(`No entity matched “${query}”.`);
      setEntityResult(nextResult);
    } catch (searchError) {
      if (requestId !== entityRequestRef.current) return;
      setEntityError(searchError instanceof Error ? searchError.message : 'Search failed');
    } finally {
      if (requestId === entityRequestRef.current) setEntitySearching(false);
    }
  }, []);

  return (
    <AppOverlay className="conv-graph-overlay" onClick={onClose} role="presentation">
      <div
        className="conv-graph-card"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={t('conversationKnowledgeGraph')}
      >
        <div className="conv-graph-head">
          <div className="conv-graph-title">
            {(entityResult || entitySearching || entityError) && (
              <button
                type="button"
                className="conv-graph-close"
                onClick={clearEntitySearch}
                aria-label={t('backToConversationGraph')}
                title={t('backToConversationGraph')}
              >
                <ArrowLeft size={16} strokeWidth={2.3} aria-hidden="true" />
              </button>
            )}
            <Network size={16} strokeWidth={2.3} aria-hidden="true" />
            <span>{entityResult?.primary ? entityResult.primary.name : 'Conversation graph'}</span>
            <span className="conv-graph-count">
              {entitySearching
                ? ui('searching')
                : entityResult?.primary
                  ? `${entityResult.primary.mentions} mentions`
                  : syncing
                    ? ui('syncing')
                    : `${graph.nodes.length} entities · ${graph.edges.length} links`}
            </span>
          </div>
          <div className="conv-graph-actions">
            <button
              type="button"
              className="appstore-btn ghost"
              onClick={onRebuild}
              disabled={syncing}
              title={t('reExtractThisConversation')}
            >
              <RefreshCw
                size={13}
                strokeWidth={2.2}
                aria-hidden="true"
                style={syncing ? { animation: 'spin 0.8s linear infinite' } : undefined}
              />
              {syncing ? ui('syncing') : ui('rebuild')}
            </button>
            {vaultDir && <ObsidianVaultButton vaultDir={vaultDir} />}
            <button type="button" className="conv-graph-close" onClick={onClose} aria-label={t('close')}>
              <X size={16} strokeWidth={2.3} aria-hidden="true" />
            </button>
          </div>
        </div>
        <form
          className="conv-graph-search-row"
          onSubmit={(event) => {
            event.preventDefault();
            openEntitySearch(entityQuery);
          }}
        >
          <Search size={16} strokeWidth={2.1} aria-hidden="true" />
          <input
            type="search"
            value={entityQuery}
            onChange={(event) => setEntityQuery(event.target.value)}
            placeholder={t('searchEntitiesInThe')}
            aria-label={t('searchKnowledgeGraphEntities')}
          />
          <button
            type="submit"
            className="appstore-btn ghost"
            disabled={entitySearching || !entityQuery.trim()}
          >
            {entitySearching ? ui('searching') : ui('search')}
          </button>
        </form>
        {(entityError || error) && (
          <div className="conv-graph-error" role="status">{entityError || error}</div>
        )}
        <div className="conv-graph-body">
          {entitySearching ? (
            <div className="conv-graph-empty">{t('searchingEntityContext')}</div>
          ) : entityResult?.primary ? (
            <KnowledgeGraphEntityContext
              context={entityResult.primary}
              matches={entityResult.matches}
              onPick={openEntitySearch}
            />
          ) : graph.nodes.length ? (
            <KnowledgeGraphView2D
              data={graph}
              onSelect={(node) => openEntitySearch(node.name)}
              height={520}
            />
          ) : (
            <div className="conv-graph-empty">{t('noEntitiesWereExtracted')}</div>
          )}
        </div>
      </div>
    </AppOverlay>
  );
}
