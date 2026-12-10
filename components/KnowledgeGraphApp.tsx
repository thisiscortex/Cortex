'use client';

import { useCallback, useEffect, useState, type CSSProperties } from 'react';
import Link from 'next/link';
import { ArrowLeft, Info } from 'lucide-react';
import type { GraphView } from '@/lib/knowledge-graph';
import { ENTITY_TYPE_COLOR } from '@/lib/knowledge-graph/colors';
import type {
  EntityContext,
  EntityReference,
  GraphStats,
  SearchResult,
} from '@/lib/knowledge-graph/types';
import KnowledgeGraphView2D from './KnowledgeGraphView2D';
import ObsidianVaultButton from './ObsidianVaultButton';
import FixableErrorBlock from './FixableErrorBlock';
import { useTranslations } from 'next-intl';

const MAX_RECENT_SEARCHES = 5;

interface GraphStatus {
  builtAt: number;
  vaultDir: string;
  stats: GraphStats;
}

const KIND_LABEL: Record<string, string> = {
  conversation: 'Conversations',
  source_code: 'Code files',
  document: 'Documents',
  commit: 'Commits & PRs',
  pull_request: 'Pull requests',
};

export default function KnowledgeGraphApp({ onClose }: { onClose?: () => void }) {
  const t = useTranslations('knowledgeGraph');
  const [status, setStatus] = useState<GraphStatus | null>(null);
  const [query, setQuery] = useState('');
  const [result, setResult] = useState<SearchResult | null>(null);
  const [searching, setSearching] = useState(false);
  const [bootstrapping, setBootstrapping] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [graph, setGraph] = useState<GraphView | null>(null);
  const [recentSearches, setRecentSearches] = useState<string[]>([]);

  const loadStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/knowledge-graph');
      if (res.ok) setStatus(await res.json());
    } catch {
      /* status is best-effort */
    }
  }, []);

  // Top-mentioned entities overall, used as the idle "browse" grid.
  const loadGraph = useCallback(async () => {
    try {
      const res = await fetch('/api/knowledge-graph/graph');
      if (res.ok) setGraph(await res.json());
    } catch {
      /* graph view is best-effort */
    }
  }, []);

  useEffect(() => {
    loadStatus();
    loadGraph();
  }, [loadStatus, loadGraph]);

  // Deep link support: `/knowledge?q=<term>` (e.g. from the main page's global
  // search palette) pre-fills and runs the search on mount.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get('q');
    if (q) {
      setQuery(q);
      runSearch(q);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    let cancelled = false;
    const bootstrap = async () => {
      setBootstrapping(true);
      try {
        const res = await fetch('/api/knowledge-graph/bootstrap', { method: 'POST' });
        if (res.status === 202 || res.status === 409) return;
        const data = await res.json();
        if (!res.ok) throw new Error(data?.error || 'Initial graph build failed');
        if (!cancelled && data?.status) {
          setStatus(data.status);
          loadGraph();
        }
      } catch (e: any) {
        if (!cancelled) setError(e?.message || 'Initial graph build failed');
      } finally {
        if (!cancelled) setBootstrapping(false);
      }
    };
    bootstrap();
    return () => { cancelled = true; };
  }, [loadGraph]);

  const runSearch = useCallback(async (q: string) => {
    if (!q.trim()) {
      setResult(null);
      return;
    }
    setSearching(true);
    setError(null);
    try {
      const res = await fetch(`/api/knowledge-graph/search?q=${encodeURIComponent(q)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Search failed');
      setResult(data);
      setRecentSearches((prev) => [q, ...prev.filter((s) => s !== q)].slice(0, MAX_RECENT_SEARCHES));
    } catch (e: any) {
      setError(e?.message || 'Search failed');
    } finally {
      setSearching(false);
    }
  }, []);

  const pick = useCallback((name: string) => {
    setQuery(name);
    runSearch(name);
  }, [runSearch]);

  // Back clears an active search and returns to the graph overview first; only
  // when nothing is being searched does it leave the Knowledge Graph view.
  const searchActive = !!result || !!query.trim();
  const clearSearch = useCallback(() => {
    setResult(null);
    setQuery('');
    setError(null);
  }, []);

  const empty = status && status.stats.entities === 0;

  return (
    <div style={styles.page}>
      <header style={styles.header}>
        <div style={styles.titleRow}>
          {searchActive ? (
            <button type="button" style={styles.backBtn} onClick={clearSearch} title={t('backToGraph')} aria-label={t('backToGraph')}>
              <ArrowLeft size={18} strokeWidth={2.3} aria-hidden="true" />
            </button>
          ) : onClose ? (
            <button type="button" style={styles.backBtn} onClick={onClose} title={t('backToSessions')} aria-label={t('backToSessions')}>
              <ArrowLeft size={18} strokeWidth={2.3} aria-hidden="true" />
            </button>
          ) : (
            <Link style={styles.backBtn} href="/" prefetch title={t('backToSessions')} aria-label={t('backToSessions')}>
              <ArrowLeft size={18} strokeWidth={2.3} aria-hidden="true" />
            </Link>
          )}
          <div>
            <h1 style={styles.title}>{t('title')}</h1>
            <p style={styles.subtitle}>
              {t('subtitle')}
            </p>
          </div>
        </div>
      </header>

      {status && <StatsBar status={status} />}

      <form
        style={styles.searchRow}
        onSubmit={(e) => {
          e.preventDefault();
          runSearch(query);
        }}
      >
        <input
          style={styles.search}
          placeholder={t('searchPlaceholder')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <button style={styles.secondaryBtn} type="submit" disabled={searching}>
          {searching ? t('btnSearching') : t('btnSearch')}
        </button>
      </form>

      {recentSearches.length > 0 && !result && (
        <div style={styles.recentRow}>
          <span style={styles.recentLabel}>{t('recentLabel')}</span>
          {recentSearches.map((q) => (
            <button key={q} style={styles.chip} onClick={() => pick(q)}>{q}</button>
          ))}
        </div>
      )}

      {error && (
        <FixableErrorBlock
          message={error}
          context={{ message: error, operation: 'Knowledge graph' }}
          compact
        />
      )}

      {bootstrapping && (
        <div style={styles.hint}>{t('bootstrapping')}</div>
      )}

      {empty && !bootstrapping && (
        <div style={styles.hint}>
          {t('hintEmpty')}
        </div>
      )}

      {result && !result.primary && !searching && (
        <div style={styles.hint}>{t('hintNoMatch', { query: result.query })}</div>
      )}

      {result?.primary && (
        <KnowledgeGraphEntityContext context={result.primary} matches={result.matches} onPick={pick} />
      )}

      {!result && !empty && graph && graph.nodes.length > 0 && (
        <div style={styles.graphPanel}>
          <div style={styles.groupTitle}>{t('overviewTitle', { count: graph.nodes.length })}</div>
          <KnowledgeGraphView2D data={graph} onSelect={(node) => pick(node.name)} />
        </div>
      )}
    </div>
  );
}

function StatsBar({ status }: { status: GraphStatus }) {
  const t = useTranslations('knowledgeGraph');
  const { stats } = status;
  const [showVaultPath, setShowVaultPath] = useState(false);

  return (
    <div style={styles.statsBar}>
      <Stat label={t('statEntities')} value={stats.entities} />
      <Stat label={t('statDocuments')} value={stats.docs} />
      <Stat label={t('statLinks')} value={stats.edges} />
      <div style={styles.vaultInfo}>
        <div style={styles.vaultActions}>
          <ObsidianVaultButton vaultDir={status.vaultDir} />
          <button
            type="button"
            style={styles.vaultInfoBtn}
            onClick={() => setShowVaultPath((value) => !value)}
            title={t('showVaultPath')}
            aria-label={t('showVaultPath')}
            aria-expanded={showVaultPath}
          >
            <Info size={13} aria-hidden="true" />
          </button>
        </div>
        {showVaultPath && <code style={styles.vaultPath}>{status.vaultDir}</code>}
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div style={styles.stat}>
      <div style={styles.statValue}>{value.toLocaleString()}</div>
      <div style={styles.statLabel}>{label}</div>
    </div>
  );
}

export function KnowledgeGraphEntityContext({
  context,
  matches,
  onPick,
}: {
  context: EntityContext;
  matches: SearchResult['matches'];
  onPick: (name: string) => void;
}) {
  const t = useTranslations('knowledgeGraph');
  return (
    <div style={styles.card}>
      <div style={styles.cardHead}>
        <span style={{ ...styles.typeTag, color: ENTITY_TYPE_COLOR[context.type] || 'var(--cortex-text-2)' }}>
          {context.type}
        </span>
        <h2 style={styles.entityName}>{context.name}</h2>
        <span style={styles.mentions}>{t('mentionsCount', { count: context.mentions })}</span>
      </div>
      <p style={styles.summary}>{context.summary}</p>

      <div style={styles.cardGroups}>
        {context.people.length > 0 && <ChipRow label={t('groupPeople')} items={context.people} onPick={onPick} />}
        {context.bugs.length > 0 && <ChipRow label={t('groupBugs')} items={context.bugs} onPick={onPick} />}
        {context.decisions.length > 0 && <ChipRow label={t('groupDecisions')} items={context.decisions} onPick={onPick} />}

        <RefGroup title={t('kindConversation')} refs={context.conversations} />
        <RefGroup title={t('kindSourceCode')} refs={context.files} />
        <RefGroup title={t('kindCommit')} refs={context.commits} />
        <RefGroup title={t('kindDocument')} refs={context.documents} />

        {context.relatedEntities.length > 0 && (
          <div style={styles.group}>
            <div style={styles.groupTitle}>{t('groupRelated')}</div>
            <div style={styles.chips}>
              {context.relatedEntities.map((r) => (
                <button key={r.id} style={styles.chip} onClick={() => onPick(r.name)}>
                  {r.name}
                  <span style={styles.chipMeta}>{r.type}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {matches.length > 1 && (
          <div style={styles.group}>
            <div style={styles.groupTitle}>{t('groupOtherMatches')}</div>
            <div style={styles.chips}>
              {matches.slice(1).map((m) => (
                <button key={m.id} style={styles.chip} onClick={() => onPick(m.name)}>
                  {m.name}
                  <span style={styles.chipMeta}>{m.type}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function ChipRow({ label, items, onPick }: { label: string; items: string[]; onPick: (name: string) => void }) {
  return (
    <div style={styles.group}>
      <div style={styles.groupTitle}>{label}</div>
      <div style={styles.chips}>
        {items.map((item) => (
          <button key={item} style={styles.chip} onClick={() => onPick(item)}>
            {item}
          </button>
        ))}
      </div>
    </div>
  );
}

function RefGroup({ title, refs }: { title: string; refs: EntityReference[] }) {
  const t = useTranslations('knowledgeGraph');
  if (!refs.length) return null;
  return (
    <div style={styles.group}>
      <div style={styles.groupTitle}>
        {title} <span style={styles.count}>{refs.length}</span>
      </div>
      <ul style={styles.refList}>
        {refs.map((ref) => (
          <li key={ref.docId} style={styles.refItem}>
            <div style={styles.refTitleRow}>
              {ref.url ? (
                <a href={ref.url} target="_blank" rel="noreferrer" style={styles.refLink}>
                  {ref.title}
                </a>
              ) : (
                <span style={styles.refTitle}>{ref.title}</span>
              )}
              {ref.author && <span style={styles.refMeta}>{ref.author}</span>}
            </div>
            {ref.snippet && <div style={styles.refSnippet}>{ref.snippet}</div>}
            {ref.path && <code style={styles.refPath}>{ref.path}</code>}
          </li>
        ))}
      </ul>
    </div>
  );
}

const styles: Record<string, CSSProperties> = {
  page: {
    // `body` is a flex container (app shell), which makes this its flex item —
    // without an explicit width it shrink-wraps to whichever child currently
    // has the largest intrinsic size (e.g. the graph canvas, which starts
    // at a fixed 800px) instead of filling the space maxWidth allows. `width:
    // 100%` forces it to always claim its full allotted width first.
    width: '100%', maxWidth: 1100, margin: '0 auto', padding: '32px 24px 80px', color: 'var(--cortex-text)',
    // The app shell disables body scroll (every panel scrolls internally) —
    // this page needs its own scroll region rather than relying on the document.
    height: '100vh', overflowY: 'auto',
  },
  header: { display: 'flex', flexDirection: 'column', gap: 14 },
  titleRow: { display: 'flex', alignItems: 'flex-start', gap: 12 },
  backBtn: {
    display: 'flex', alignItems: 'center', justifyContent: 'center', width: 32, height: 32, marginTop: 2,
    background: 'var(--cortex-surface-3)', border: '1px solid var(--cortex-surface-5)', borderRadius: 8,
    color: 'var(--cortex-text)', cursor: 'pointer', flexShrink: 0,
  },
  title: { margin: 0, fontSize: 26, fontWeight: 700 },
  subtitle: { margin: '6px 0 0', color: 'var(--cortex-text-muted)', fontSize: 14, maxWidth: 520 },
  secondaryBtn: {
    background: 'var(--cortex-surface-3)', color: 'var(--cortex-text)', border: '1px solid var(--cortex-surface-5)',
    borderRadius: 8, padding: '10px 16px', cursor: 'pointer', fontSize: 14,
  },
  statsBar: {
    display: 'flex', gap: 24, alignItems: 'center', marginTop: 24, padding: '16px 20px',
    background: 'var(--cortex-surface-2)', borderRadius: 12, flexWrap: 'wrap',
  },
  stat: { display: 'flex', flexDirection: 'column' },
  statValue: { fontSize: 22, fontWeight: 700, color: 'var(--cortex-accent-soft)' },
  statLabel: { fontSize: 12, color: 'var(--cortex-text-muted)', textTransform: 'uppercase', letterSpacing: 0.5 },
  vaultInfo: { marginLeft: 'auto', display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 6, minWidth: 0 },
  vaultActions: { display: 'flex', alignItems: 'center', gap: 6 },
  vaultInfoBtn: {
    display: 'flex', alignItems: 'center', justifyContent: 'center', width: 18, height: 18,
    background: 'none', border: 'none', color: 'var(--cortex-text-faint)', cursor: 'pointer', padding: 0,
  },
  vaultPath: {
    maxWidth: 'min(520px, 72vw)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
    background: 'var(--cortex-surface-3)', borderRadius: 6, color: 'var(--cortex-text-muted)',
    fontSize: 11, padding: '3px 6px',
  },
  openError: { fontSize: 11, color: 'var(--cortex-danger)', maxWidth: 320, textAlign: 'right' },
  // Reuses the app-store install progress styling; override the card-specific
  // top margin/border so it sits cleanly inside the stats bar.
  installProgress: { width: 260, marginTop: 0, paddingTop: 0, borderTop: 'none', textAlign: 'left' },
  installHint: { fontSize: 11, color: 'var(--cortex-text-faint)', maxWidth: 320, textAlign: 'right' },
  searchRow: { display: 'flex', gap: 10, marginTop: 24 },
  search: {
    flex: 1, background: 'var(--cortex-surface-3)', border: '1px solid var(--cortex-surface-5)',
    borderRadius: 8, padding: '12px 14px', color: 'var(--cortex-text)', fontSize: 15,
  },
  recentRow: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginTop: 12 },
  recentLabel: { fontSize: 12, color: 'var(--cortex-text-faint)', marginRight: 2 },
  error: { marginTop: 16, padding: '10px 14px', background: 'var(--cortex-danger-bg)', color: 'var(--cortex-danger)', borderRadius: 8, fontSize: 14 },
  hint: { marginTop: 24, padding: '16px 18px', background: 'var(--cortex-surface-2)', borderRadius: 10, color: 'var(--cortex-text-muted)', fontSize: 14 },
  graphPanel: { marginTop: 24, background: 'var(--cortex-surface-2)', borderRadius: 14, padding: 16 },
  card: { marginTop: 24, background: 'var(--cortex-surface-2)', borderRadius: 14, padding: 24 },
  cardGroups: {
    marginTop: 20, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 20,
  },
  cardHead: { display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' },
  typeTag: { fontSize: 12, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.6 },
  entityName: { margin: 0, fontSize: 24, fontWeight: 700 },
  mentions: { marginLeft: 'auto', fontSize: 13, color: 'var(--cortex-text-muted)' },
  summary: { color: 'var(--cortex-text-2)', fontSize: 15, lineHeight: 1.5, margin: '12px 0 8px' },
  group: {},
  groupTitle: { fontSize: 13, fontWeight: 600, color: 'var(--cortex-text-muted)', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 10 },
  count: { color: 'var(--cortex-text-faint)', fontWeight: 400 },
  chips: { display: 'flex', flexWrap: 'wrap', gap: 8 },
  chip: {
    display: 'inline-flex', alignItems: 'center', gap: 6, background: 'var(--cortex-surface-3)',
    border: '1px solid var(--cortex-surface-5)', borderRadius: 999, padding: '5px 12px',
    color: 'var(--cortex-text)', cursor: 'pointer', fontSize: 13,
  },
  chipMeta: { color: 'var(--cortex-text-faint)', fontSize: 11 },
  refList: { listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 12 },
  refItem: { background: 'var(--cortex-surface-3)', borderRadius: 8, padding: '10px 14px' },
  refTitleRow: { display: 'flex', alignItems: 'baseline', gap: 10 },
  refTitle: { fontWeight: 600, fontSize: 14 },
  refLink: { fontWeight: 600, fontSize: 14, color: 'var(--cortex-accent)', textDecoration: 'none' },
  refMeta: { marginLeft: 'auto', fontSize: 12, color: 'var(--cortex-text-faint)' },
  // Clamped to 3 lines with an ellipsis rather than a hard maxHeight cutoff —
  // the latter could crop mid-line and leave the path chip below looking like
  // it sat on top of the truncated text instead of after it.
  refSnippet: {
    marginTop: 6, fontSize: 13, color: 'var(--cortex-text-muted)', lineHeight: 1.45,
    display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden',
  },
  refPath: { display: 'block', marginTop: 10, fontSize: 11, color: 'var(--cortex-text-faint)', overflowWrap: 'anywhere' },
};
