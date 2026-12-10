'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Layers, LoaderCircle, Trash2, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { EngineKind } from '@/lib/engines/types';
import { BackgroundTaskRow } from './BackgroundTaskRow';
import { useBackgroundTasks } from './useBackgroundTasks';
import { useClearedBackgroundTasks } from './useClearedBackgroundTasks';
import styles from './background-tasks.module.css';

const FINISHED_PAGE = 10;

interface BackgroundTasksControlProps {
  provider: EngineKind | null | undefined;
  slug: string | undefined;
  sessionId: string | null | undefined;
  /** The session's turn is running (typed, voice or observed). */
  active: boolean;
}

/** Header control listing a session's background tasks, like Claude Desktop's panel. */
export function BackgroundTasksControl({ provider, slug, sessionId, active }: BackgroundTasksControlProps) {
  const t = useTranslations('backgroundTasks');
  const rootRef = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(false);
  const [finishedOpen, setFinishedOpen] = useState(true);
  const [finishedLimit, setFinishedLimit] = useState(FINISHED_PAGE);
  // One open row at a time keeps a long list scannable.
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const { supported, tasks, refresh } = useBackgroundTasks(provider, slug, sessionId, { active, open });
  const { cleared, clear } = useClearedBackgroundTasks(provider, sessionId);

  const running = useMemo(() => tasks.filter((task) => task.status === 'running'), [tasks]);
  const finished = useMemo(
    () => tasks.filter((task) => task.status !== 'running' && !cleared.has(task.id)),
    [tasks, cleared],
  );

  useEffect(() => {
    if (!open || !running.length) return;
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [open, running.length]);

  useEffect(() => {
    const closeOutside = (event: PointerEvent) => {
      if (rootRef.current?.open && !rootRef.current.contains(event.target as Node)) rootRef.current.open = false;
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && rootRef.current?.open) rootRef.current.open = false;
    };
    document.addEventListener('pointerdown', closeOutside);
    window.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      window.removeEventListener('keydown', closeOnEscape);
    };
  }, []);

  if (!supported || !slug || !sessionId || (!running.length && !finished.length)) return null;
  const rowProps = (id: string) => ({
    provider: provider!,
    slug,
    sessionId,
    now,
    onStopped: refresh,
    expanded: expandedId === id,
    onToggle: () => setExpandedId((current) => current === id ? null : id),
  });
  const count = running.length || finished.length;

  return <details ref={rootRef} className={styles.root} onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary className={styles.summary} aria-label={`${t('title')}: ${count}`} title={t('title')}>
      {running.length
        ? <LoaderCircle size={14} className={styles.spin} aria-hidden="true" />
        : <Layers size={14} aria-hidden="true" />}
      <span className={styles.summaryLabel}>{t('label')}</span>
      <span className={running.length ? styles.runningCount : styles.count}>{count}</span>
      <ChevronDown className={styles.summaryChevron} size={13} aria-hidden="true" />
    </summary>
    {open && <div className={styles.panel} role="dialog" aria-label={t('title')}>
      <div className={styles.panelHeader}>
        <span className={styles.panelTitle}>{t('title')}</span>
        <button
          type="button"
          className={styles.iconButton}
          onClick={() => clear(finished.map((task) => task.id))}
          disabled={!finished.length}
          aria-label={t('clearFinished')}
          title={t('clearFinished')}
        ><Trash2 size={15} aria-hidden="true" /></button>
        <button
          type="button"
          className={styles.iconButton}
          onClick={() => { if (rootRef.current) rootRef.current.open = false; }}
          aria-label={t('close')}
          title={t('close')}
        ><X size={16} aria-hidden="true" /></button>
      </div>
      <div className={styles.panelBody}>
        {running.length > 0 && <section>
          <h3 className={styles.sectionHeading}>{t('running', { count: running.length })}</h3>
          <ul className={styles.list}>
            {running.map((task) => <BackgroundTaskRow key={task.id} task={task} {...rowProps(task.id)} />)}
          </ul>
        </section>}
        {finished.length > 0 && <section>
          <button
            type="button"
            className={styles.sectionToggle}
            aria-expanded={finishedOpen}
            onClick={() => setFinishedOpen((value) => !value)}
          >
            {t('finished', { count: finished.length })}
            <ChevronDown size={14} className={finishedOpen ? styles.sectionChevronOpen : ''} aria-hidden="true" />
          </button>
          {finishedOpen && <ul className={styles.list}>
            {finished.slice(0, finishedLimit).map((task) => <BackgroundTaskRow key={task.id} task={task} {...rowProps(task.id)} />)}
          </ul>}
          {finishedOpen && finished.length > finishedLimit && <button
            type="button"
            className={styles.showMore}
            onClick={() => setFinishedLimit((limit) => limit + FINISHED_PAGE)}
          >{t('showMore')}</button>}
        </section>}
      </div>
    </div>}
  </details>;
}
