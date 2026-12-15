'use client';

import { useTranslations } from 'next-intl';
import type { BrainBuildSnapshot } from '@/lib/perspectives/jobs';
import styles from './brainBuildProgress.module.css';
import { BrainProgressBar } from './BrainProgressBar';

export function isActiveBrainBuild(operation: BrainBuildSnapshot) {
  return operation.status === 'queued' || operation.status === 'running';
}

export function BrainBuildProgress({ operation, statusError }: { operation: BrainBuildSnapshot; statusError?: string | null }) {
  const ui = useTranslations('interfaceLabels');
  const active = isActiveBrainBuild(operation);
  const stage = active ? ({ queued: 'Queued', fetching: 'Reading video transcripts', compiling: 'Building reasoning model', saving: 'Saving Brain' } as Record<string, string>)[operation.phase] || operation.phase
    : operation.status === 'completed' ? 'Complete' : operation.status === 'cancelled' ? 'Cancelled' : 'Failed';
  const counts = operation.progress;
  const determinate = operation.phase === 'fetching' && counts && counts.total > 0;
  const percent = determinate ? Math.max(0, Math.min(100, Math.round(counts.processed / counts.total * 100))) : operation.status === 'completed' ? 100 : undefined;
  return <div className={styles.progress} data-brain-build={operation.jobId}>
    <div className={styles.heading} role="status" aria-live="polite"><strong>{operation.perspective?.name || operation.name || ui('brainOperation')}</strong><span>{stage}</span></div>
    {(active || operation.status === 'completed') && <BrainProgressBar label={determinate ? ui('videoSourceProcessing') : ui('brainBuildValue', { value: stage })} value={percent} valueText={determinate ? `${counts.processed} / ${counts.total} videos processed` : undefined} />}
    {counts && <p className={styles.detail}>{counts.processed} / {counts.total} {ui('videosProcessed')} {counts.succeeded} {ui('read')} {counts.failed} {ui('failedStatus')}</p>}
    {!counts && operation.failures?.length ? <p className={styles.detail}>{operation.failures.length} {ui('sourcesCouldNotBeRead')}</p> : null}
    {operation.error && <p className={styles.error} role="alert">{operation.error}</p>}
    {statusError && <p className={styles.warning} role="status">{ui('statusUnavailableShowingLastKnownProgress')} {statusError}</p>}
  </div>;
}
