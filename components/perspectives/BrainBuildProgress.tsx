'use client';

import type { BrainBuildSnapshot } from '@/lib/perspectives/jobs';
import styles from './brainBuildProgress.module.css';
import { BrainProgressBar } from './BrainProgressBar';

export function isActiveBrainBuild(operation: BrainBuildSnapshot) {
  return operation.status === 'queued' || operation.status === 'running';
}

export function BrainBuildProgress({ operation, statusError }: { operation: BrainBuildSnapshot; statusError?: string | null }) {
  const active = isActiveBrainBuild(operation);
  const stage = active ? ({ queued: 'Queued', fetching: 'Reading video transcripts', compiling: 'Building reasoning model', saving: 'Saving Brain' } as Record<string, string>)[operation.phase] || operation.phase
    : operation.status === 'completed' ? 'Complete' : operation.status === 'cancelled' ? 'Cancelled' : 'Failed';
  const counts = operation.progress;
  const determinate = operation.phase === 'fetching' && counts && counts.total > 0;
  const percent = determinate ? Math.max(0, Math.min(100, Math.round(counts.processed / counts.total * 100))) : operation.status === 'completed' ? 100 : undefined;
  return <div className={styles.progress} data-brain-build={operation.jobId}>
    <div className={styles.heading} role="status" aria-live="polite"><strong>{operation.perspective?.name || operation.name || 'Brain operation'}</strong><span>{stage}</span></div>
    {(active || operation.status === 'completed') && <BrainProgressBar label={determinate ? 'Video source processing' : `Brain build: ${stage}`} value={percent} valueText={determinate ? `${counts.processed} / ${counts.total} videos processed` : undefined} />}
    {counts && <p className={styles.detail}>{counts.processed} / {counts.total} videos processed · {counts.succeeded} read · {counts.failed} failed</p>}
    {!counts && operation.failures?.length ? <p className={styles.detail}>{operation.failures.length} sources could not be read.</p> : null}
    {operation.error && <p className={styles.error} role="alert">{operation.error}</p>}
    {statusError && <p className={styles.warning} role="status">Status unavailable. Showing last known progress. {statusError}</p>}
  </div>;
}
