'use client';

import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react';
import Link from 'next/link';
import { ArrowLeft, AlertTriangle, History } from 'lucide-react';
import type { MemoryKind, MemoryRecord, MemoryStatus } from '@/lib/memory/types';
import { useTranslations } from 'next-intl';

/**
 * Review surface for long-term memory.
 *
 * The point of this screen is auditability. A memory system the user cannot
 * inspect or correct is one they have to take on faith, and beliefs get
 * injected into every future turn — so the panel deliberately shows retired and
 * superseded rows too, and offers "retire" rather than "delete".
 */

interface ScoredRecord extends MemoryRecord {
  retention: number;
  staleness: number;
  recallable: boolean;
}

interface ConflictEntry {
  at: number;
  subject: string;
  previousId: string;
  previousClaim: string;
  nextId: string;
  nextClaim: string;
}

interface MemoryPayload {
  enabled: boolean;
  projectSlug: string | null;
  records: ScoredRecord[];
  conflicts: ConflictEntry[];
}

const KIND_COLOR: Record<MemoryKind, string> = {
  constraint: 'var(--cortex-danger)',
  decision: 'var(--cortex-accent-soft)',
  preference: 'var(--cortex-text)',
  fact: 'var(--cortex-text-muted)',
  reference: 'var(--cortex-text-muted)',
};

const STATUS_LABEL: Record<MemoryStatus, string> = {
  active: 'Active',
  needs_recheck: 'Needs recheck',
  superseded: 'Superseded',
  retired: 'Retired',
};

type Filter = 'live' | 'history' | 'all';

export default function MemoryApp({ onClose }: { onClose?: () => void }) {
  const t = useTranslations('memory');
  const [data, setData] = useState<MemoryPayload | null>(null);
  const [projectSlug, setProjectSlug] = useState('');
  const [filter, setFilter] = useState<Filter>('live');
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async (slug: string) => {
    try {
      const query = slug ? `?project=${encodeURIComponent(slug)}` : '';
      const res = await fetch(`/api/memory${query}`);
      const body = await res.json();
      if (!res.ok) throw new Error(body?.error || 'Could not read memory');
      setData(body);
      setError(null);
    } catch (e: any) {
      setError(e?.message || 'Could not read memory');
    }
  }, []);

  // `/memory?project=<slug>` deep-links from a conversation, so the panel opens
  // showing exactly what that session would recall.
  useEffect(() => {
    const slug = new URLSearchParams(window.location.search).get('project') || '';
    setProjectSlug(slug);
    load(slug);
  }, [load]);

  const retire = useCallback(async (id: string) => {
    setBusyId(id);
    try {
      const res = await fetch(`/api/memory/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ forget: true, projectSlug: projectSlug || undefined }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body?.error || 'Could not retire that memory');
      await load(projectSlug);
    } catch (e: any) {
      setError(e?.message || 'Could not retire that memory');
    } finally {
      setBusyId(null);
    }
  }, [load, projectSlug]);

  const records = useMemo(() => {
    const all = data?.records || [];
    const live = (record: ScoredRecord) => record.status === 'active' || record.status === 'needs_recheck';
    const filtered = filter === 'all' ? all : filter === 'live' ? all.filter(live) : all.filter((r) => !live(r));
    return [...filtered].sort((a, b) => b.retention - a.retention);
  }, [data, filter]);

  const counts = useMemo(() => {
    const all = data?.records || [];
    return {
      live: all.filter((r) => r.status === 'active' || r.status === 'needs_recheck').length,
      recheck: all.filter((r) => r.status === 'needs_recheck').length,
      history: all.filter((r) => r.status === 'superseded' || r.status === 'retired').length,
    };
  }, [data]);

  return (
    <div style={styles.page}>
      <header style={styles.header}>
        <div style={styles.titleRow}>
          {onClose ? (
            <button style={styles.backBtn} onClick={onClose} aria-label={t('backLabel')}>
              <ArrowLeft size={16} aria-hidden="true" />
            </button>
          ) : (
            <Link href="/" style={styles.backBtn} aria-label={t('backLabel')}>
              <ArrowLeft size={16} aria-hidden="true" />
            </Link>
          )}
          <div>
            <h1 style={styles.title}>{t('title')}</h1>
            <p style={styles.subtitle}>
              {t('subtitle')} {/*
              */}
            </p>
          </div>
        </div>
      </header>

      {data && !data.enabled && (
        <div style={styles.hint}>{t('disabledHint')}</div>
      )}

      <div style={styles.statsBar}>
        <Stat label={t('statInUse')} value={counts.live} />
        <Stat label={t('statNeedRecheck')} value={counts.recheck} />
        <Stat label={t('statHistory')} value={counts.history} />
        <form
          style={styles.projectForm}
          onSubmit={(e) => {
            e.preventDefault();
            load(projectSlug);
          }}
        >
          <input
            style={styles.projectInput}
            placeholder={t('projectPlaceholder')}
            value={projectSlug}
            onChange={(e) => setProjectSlug(e.target.value)}
          />
          <button style={styles.secondaryBtn} type="submit">{t('btnLoad')}</button>
        </form>
      </div>

      <div style={styles.filterRow}>
        {(['live', 'history', 'all'] as const).map((value) => (
          <button
            key={value}
            style={{ ...styles.chip, ...(filter === value ? styles.chipActive : null) }}
            onClick={() => setFilter(value)}
          >
            {value === 'live' ? t('filterInUse') : value === 'history' ? t('filterHistory') : t('filterAll')}
          </button>
        ))}
      </div>

      {error && <div style={styles.error}>{error}</div>}

      {data && !records.length && (
        <div style={styles.hint}>
          {filter === 'live'
            ? t('emptyLive')
            : t('emptyHistory')}
        </div>
      )}

      <div style={styles.list}>
        {records.map((record) => (
          <RecordCard
            key={record.id}
            record={record}
            busy={busyId === record.id}
            onRetire={() => retire(record.id)}
          />
        ))}
      </div>

      {!!data?.conflicts?.length && (
        <div style={styles.card}>
          <div style={styles.groupTitle}>
            <History size={13} aria-hidden="true" /> {t('changesOfMind')}
          </div>
          <p style={styles.cardNote}>
            {t('conflictsNote')}
          </p>
          {data.conflicts.slice(0, 12).map((conflict) => (
            <div key={`${conflict.previousId}-${conflict.nextId}`} style={styles.conflict}>
              <div style={styles.conflictSubject}>{conflict.subject}</div>
              <div style={styles.conflictOld}>{conflict.previousClaim}</div>
              <div style={styles.conflictNew}>→ {conflict.nextClaim}</div>
              <div style={styles.conflictDate}>{formatDate(conflict.at)}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function RecordCard({
  record,
  busy,
  onRetire,
}: {
  record: ScoredRecord;
  busy: boolean;
  onRetire: () => void;
}) {
  const t = useTranslations('memory');
  const live = record.status === 'active' || record.status === 'needs_recheck';
  return (
    <div style={{ ...styles.recordCard, ...(live ? null : styles.recordCardMuted) }}>
      <div style={styles.recordHead}>
        <span style={{ ...styles.kindTag, color: KIND_COLOR[record.kind] }}>{record.kind}</span>
        <span style={styles.scopeTag}>{record.scope === 'global' ? t('scopeGlobal') : t('scopeProject')}</span>
        {record.status === 'needs_recheck' && (
          <span style={styles.recheckTag}>
            <AlertTriangle size={11} aria-hidden="true" /> {t('statusNeedsRecheck')}
          </span>
        )}
        {!live && <span style={styles.historyTag}>{STATUS_LABEL[record.status]}</span>}
        {live && (
          <button style={styles.retireBtn} onClick={onRetire} disabled={busy}>
            {busy ? t('btnRetiring') : t('btnRetire')}
          </button>
        )}
      </div>

      <div style={styles.claim}>{record.claim}</div>
      {record.why && <div style={styles.why}>{record.why}</div>}

      <div style={styles.meta}>
        <span style={styles.subject}>{record.subject}</span>
        <RetentionBar value={record.retention} />
        <span style={styles.metaDate}>
          {record.recallCount > 0 ? t('recalledCount', { count: record.recallCount }) : t('recalledZero')} · {t('updatedDate', { date: formatDate(record.updatedAt) })}
        </span>
      </div>
    </div>
  );
}

function RetentionBar({ value }: { value: number }) {
  const ui = useTranslations('interfaceLabels');
  return (
    <span style={styles.bar} title={ui('retentionValue', { value: (value * 100).toFixed(0) })}>
      <span style={{ ...styles.barFill, width: `${Math.round(Math.min(1, Math.max(0, value)) * 100)}%` }} />
    </span>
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

function formatDate(timestamp: number): string {
  try {
    return new Date(timestamp).toLocaleDateString();
  } catch {
    return '—';
  }
}

const styles: Record<string, CSSProperties> = {
  page: {
    width: '100%', maxWidth: 1100, margin: '0 auto', padding: '32px 24px 80px', color: 'var(--cortex-text)',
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
  subtitle: { margin: '6px 0 0', color: 'var(--cortex-text-muted)', fontSize: 14, maxWidth: 560 },
  secondaryBtn: {
    background: 'var(--cortex-surface-3)', color: 'var(--cortex-text)', border: '1px solid var(--cortex-surface-5)',
    borderRadius: 8, padding: '8px 14px', cursor: 'pointer', fontSize: 13,
  },
  statsBar: {
    display: 'flex', gap: 24, alignItems: 'center', marginTop: 24, padding: '16px 20px',
    background: 'var(--cortex-surface-2)', borderRadius: 12, flexWrap: 'wrap',
  },
  stat: { display: 'flex', flexDirection: 'column' },
  statValue: { fontSize: 22, fontWeight: 700, color: 'var(--cortex-accent-soft)' },
  statLabel: { fontSize: 12, color: 'var(--cortex-text-muted)', textTransform: 'uppercase', letterSpacing: 0.5 },
  projectForm: { marginLeft: 'auto', display: 'flex', gap: 8, alignItems: 'center', minWidth: 0 },
  projectInput: {
    background: 'var(--cortex-surface-3)', border: '1px solid var(--cortex-surface-5)', borderRadius: 8,
    padding: '8px 12px', color: 'var(--cortex-text)', fontSize: 13, width: 280, maxWidth: '50vw',
  },
  filterRow: { display: 'flex', gap: 8, marginTop: 20 },
  chip: {
    background: 'var(--cortex-surface-3)', border: '1px solid var(--cortex-surface-5)', borderRadius: 999,
    padding: '6px 14px', color: 'var(--cortex-text-muted)', cursor: 'pointer', fontSize: 13,
  },
  // Repeats the `border` shorthand rather than overriding `borderColor`: React
  // warns when a rerender mixes shorthand and longhand for the same property.
  chipActive: { color: 'var(--cortex-text)', border: '1px solid var(--cortex-accent-soft)' },
  error: {
    marginTop: 16, padding: '10px 14px', background: 'var(--cortex-danger-bg)', color: 'var(--cortex-danger)',
    borderRadius: 8, fontSize: 14,
  },
  hint: {
    marginTop: 24, padding: '16px 18px', background: 'var(--cortex-surface-2)', borderRadius: 10,
    color: 'var(--cortex-text-muted)', fontSize: 14,
  },
  list: { display: 'flex', flexDirection: 'column', gap: 12, marginTop: 20 },
  recordCard: { background: 'var(--cortex-surface-2)', borderRadius: 12, padding: '16px 18px' },
  recordCardMuted: { opacity: 0.55 },
  recordHead: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' },
  kindTag: { fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.6, fontWeight: 700 },
  scopeTag: { fontSize: 11, color: 'var(--cortex-text-faint)' },
  recheckTag: {
    display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11, color: 'var(--cortex-danger)',
  },
  historyTag: { fontSize: 11, color: 'var(--cortex-text-faint)', textTransform: 'uppercase', letterSpacing: 0.5 },
  retireBtn: {
    marginLeft: 'auto', background: 'none', border: '1px solid var(--cortex-surface-5)', borderRadius: 6,
    padding: '4px 10px', color: 'var(--cortex-text-muted)', cursor: 'pointer', fontSize: 12,
  },
  claim: { marginTop: 10, fontSize: 15, lineHeight: 1.5 },
  why: { marginTop: 4, fontSize: 13, color: 'var(--cortex-text-muted)', lineHeight: 1.5 },
  meta: { marginTop: 12, display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' },
  subject: {
    fontSize: 11, fontFamily: 'ui-monospace, monospace', color: 'var(--cortex-text-faint)',
    background: 'var(--cortex-surface-3)', borderRadius: 5, padding: '2px 6px',
  },
  bar: {
    display: 'inline-block', width: 90, height: 4, borderRadius: 999,
    background: 'var(--cortex-surface-4)', overflow: 'hidden',
  },
  barFill: { display: 'block', height: '100%', background: 'var(--cortex-accent-soft)' },
  metaDate: { fontSize: 11, color: 'var(--cortex-text-faint)' },
  card: { marginTop: 28, background: 'var(--cortex-surface-2)', borderRadius: 14, padding: 20 },
  groupTitle: {
    display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, textTransform: 'uppercase',
    letterSpacing: 0.5, color: 'var(--cortex-text-muted)',
  },
  cardNote: { margin: '8px 0 16px', fontSize: 13, color: 'var(--cortex-text-faint)', lineHeight: 1.5 },
  conflict: {
    borderTop: '1px solid var(--cortex-surface-3)', padding: '12px 0', display: 'flex',
    flexDirection: 'column', gap: 3,
  },
  conflictSubject: { fontSize: 11, fontFamily: 'ui-monospace, monospace', color: 'var(--cortex-text-faint)' },
  conflictOld: { fontSize: 13, color: 'var(--cortex-text-muted)', textDecoration: 'line-through' },
  conflictNew: { fontSize: 13, color: 'var(--cortex-text)' },
  conflictDate: { fontSize: 11, color: 'var(--cortex-text-faint)' },
};
