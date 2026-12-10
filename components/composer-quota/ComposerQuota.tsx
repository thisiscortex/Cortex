'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { ChevronUp } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import type { EngineKind } from '@/lib/engines/types';
import { composerQuotaHidden, composerQuotaPending, composerQuotaProvider, composerQuotaStale, quotaRemaining, quotaTone, selectComposerQuota } from './quota-model';
import { useComposerQuota } from './useComposerQuota';
import QuotaDetails from './QuotaDetails';
import styles from './composer-quota.module.css';

export default function ComposerQuota({ provider: engine, model, responding = false }: {
  provider?: EngineKind;
  model?: string;
  responding?: boolean;
}) {
  const t = useTranslations('composerQuota');
  const format = useFormatter();
  const host = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();
  const provider = composerQuotaProvider(engine, model);
  const state = useComposerQuota(provider, host, responding);
  const [openFor, setOpenFor] = useState<string | null>(null);
  const identity = `${provider}:${model}`;
  const open = openFor === identity && state.visible;
  const { windows, asOf, spark } = selectComposerQuota(state.quota, model || '');
  // The snapshot's clock is its last publish; a footer hidden for a while must not measure
  // freshness or countdowns from that old moment.
  const now = Math.max(state.now || 0, Date.now());
  const stale = !!state.quota && composerQuotaStale({ ...state, windows, asOf, now });
  const pending = composerQuotaPending({ quota: state.quota, windows, asOf, now, failed: state.failed, loading: state.loading, snapshotAt: state.now || 0 });
  const lowest = pending ? null : windows.reduce<(typeof windows)[number] | null>((current, window) =>
    !current || quotaRemaining(window) < quotaRemaining(current) ? window : current, null);
  const percent = (remaining: number) => format.number(remaining / 100, { style: 'percent', maximumFractionDigits: 0 });
  const windowLabel = (minutes: number) => {
    if (minutes === 10080) return t('week');
    if (minutes % 1440 === 0) return t('days', { count: minutes / 1440 });
    if (minutes % 60 === 0) return t('hours', { count: minutes / 60 });
    return t('minutes', { count: minutes });
  };
  const summary = pending ? t('loading') : windows.length
    ? windows.map((window) => t('windowRemaining', { window: windowLabel(window.windowMinutes), percent: percent(quotaRemaining(window)) })).join(t('separator'))
    : t(state.loading || !state.now ? 'loading' : 'unavailable');
  const compact = lowest ? t('windowRemaining', { window: windowLabel(lowest.windowMinutes), percent: percent(quotaRemaining(lowest)) }) : summary;
  const tone = !stale && lowest ? quotaTone(quotaRemaining(lowest)) : 'normal';

  useEffect(() => {
    if (!open) return;
    const pointer = (event: PointerEvent) => {
      if (!host.current?.contains(event.target as Node)) setOpenFor(null);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setOpenFor(null); button.current?.focus(); }
    };
    document.addEventListener('pointerdown', pointer);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', pointer);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  if (!provider) return null;
  // The footer stays mounted while hidden: its visibility drives the poller.
  const hidden = composerQuotaHidden(provider, windows.length);
  return (
    <div ref={host} className={styles.footer} data-composer-quota={provider}>
      {!hidden && <button ref={button} type="button" className={styles.trigger} data-tone={tone}
        aria-expanded={open} aria-controls={open ? id : undefined} aria-haspopup="dialog"
        aria-label={t('detailsLabel', { summary: `${summary}${stale ? t('separator') + t('stale') : ''}` })}
        onClick={() => { setOpenFor(open ? null : identity); if (!open) state.refresh(); }}>
        {lowest && <span className={styles.mini} aria-hidden="true"><span style={{ width: `${quotaRemaining(lowest)}%` }} /></span>}
        <span className={styles.label}>{t('remaining')}</span>
        {spark && <span>{t('spark')}</span>}
        <span className={styles.full}>{summary}</span>
        <span className={styles.compact}>{compact}</span>
        <ChevronUp size={12} aria-hidden="true" />
      </button>}
      {open && !hidden && <QuotaDetails id={id} provider={provider} windows={pending ? [] : windows} asOf={asOf} now={now}
        stale={stale} loading={state.loading || pending} spark={spark} windowLabel={windowLabel} percent={percent}
        onClose={() => { setOpenFor(null); button.current?.focus(); }} />}
    </div>
  );
}
