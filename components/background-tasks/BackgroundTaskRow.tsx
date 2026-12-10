'use client';

import { useState } from 'react';
import { ChevronRight, LoaderCircle, Square } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { BackgroundTask } from '@/lib/background-tasks/types';
import { formatTaskDuration } from './formatTaskDuration';
import { TaskOutputBlock } from './TaskOutputBlock';
import { backgroundTasksUrl } from './useBackgroundTasks';
import { prefetchTaskOutput, useTaskOutput } from './useTaskOutput';
import styles from './background-tasks.module.css';

interface BackgroundTaskRowProps {
  task: BackgroundTask;
  provider: string;
  slug: string;
  sessionId: string;
  now: number;
  expanded: boolean;
  onToggle: () => void;
  onStopped: () => void;
}

export function BackgroundTaskRow({ task, provider, slug, sessionId, now, expanded, onToggle, onStopped }: BackgroundTaskRowProps) {
  const t = useTranslations('backgroundTasks');
  const [stopping, setStopping] = useState(false);
  const [stopError, setStopError] = useState('');
  const running = task.status === 'running';
  const taskUrl = (suffix: string) => backgroundTasksUrl(provider, slug, sessionId, `/${encodeURIComponent(task.id)}${suffix}`);
  const outputUrl = task.hasOutput ? taskUrl('/output') : null;
  const output = useTaskOutput(expanded ? outputUrl : null, running);

  // After a successful stop the button stays "Stopping…" until the next list
  // read reports the task finished, which removes it (`canStop` turns false).
  const stop = async () => {
    setStopping(true);
    setStopError('');
    try {
      const response = await fetch(taskUrl('/stop'), { method: 'POST' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) setStopError(typeof data.error === 'string' ? data.error : t('stopFailed'));
      if (!response.ok || data.stopped !== true) setStopping(false);
      onStopped();
    } catch {
      setStopError(t('stopFailed'));
      setStopping(false);
    }
  };

  const duration = formatTaskDuration(task.startedAt, running ? now : task.endedAt);
  // Like Claude Desktop: a clean finish shows how long it took; anything else
  // shows what happened.
  const statusLabel = (running || task.status === 'completed') && duration ? duration : t(`status_${task.status}`);
  // The status already says "done"; Claude's summary only adds information
  // when something went wrong. A user stop exits by signal, which Claude Code
  // reports as a failure, so it gets its own note instead.
  const note = task.stoppedByUser
    ? t('stoppedByYou')
    : task.status === 'failed' ? task.summary
      // A Codex terminal killed with its app-server (turn Stop, release, quit); the status says enough.
      : task.status === 'ended' && provider !== 'codex' ? t('endedExplanation')
        : undefined;
  const prefetch = () => { if (outputUrl && !running && !expanded) prefetchTaskOutput(outputUrl); };

  return <li className={`${styles.row} ${expanded ? styles.rowOpen : ''}`}>
    <button
      type="button"
      className={styles.rowButton}
      aria-expanded={expanded}
      onClick={onToggle}
      onPointerEnter={prefetch}
      onFocus={prefetch}
    >
      {running && <LoaderCircle size={13} className={styles.spin} aria-hidden="true" />}
      <span className={styles.rowTitle}>{task.description}</span>
      <span className={`${styles.rowStatus} ${styles[`status_${task.status}`] ?? ''}`}>{statusLabel}</span>
      <ChevronRight size={15} className={`${styles.rowChevron} ${expanded ? styles.rowChevronOpen : ''}`} aria-hidden="true" />
    </button>
    {expanded && <div className={styles.details}>
      {task.command && <pre className={styles.command}><span aria-hidden="true">$ </span>{task.command}</pre>}
      {note && <p className={styles.note}>{note}</p>}
      {outputUrl && <TaskOutputBlock state={output} />}
      {task.canStop && <button type="button" className={styles.stop} onClick={stop} disabled={stopping}>
        <Square size={11} aria-hidden="true" />
        {stopping ? t('stopping') : t('stop')}
      </button>}
      {stopError && <p className={styles.error} role="alert">{stopError}</p>}
    </div>}
  </li>;
}
