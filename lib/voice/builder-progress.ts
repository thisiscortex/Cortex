import { builderVoiceProgress, type BuilderVoiceProgress } from '@/lib/builder/status';
import type { RelayLocale } from './relay-phrases';
import type { RelayProgressDecision } from './relay-progress';

const BUILDER_PHASE_ACTIVITY: Record<string, Record<RelayLocale, string>> = {
  'Building and publishing': { en: 'preparing the release' },
  'Installing dependencies': { en: 'installing dependencies' },
  'Building Cortex': { en: 'building Cortex' },
  'Packaging release assets': { en: 'packaging the release' },
  'Building DMG installer': { en: 'building the DMG installer' },
  'Publishing GitHub release': { en: 'publishing the GitHub release' },
  'Cleaning generated build output': { en: 'cleaning build artifacts' },
};

export interface BuilderRunningVoiceStatus {
  state: 'running';
  phase: string;
  tag: string;
  elapsedSeconds: number;
  hasError: boolean;
}

/** Returns only a live job. A retained completed job must not replace progress
 *  for a later executor turn that happens to run in the Builder workspace. */
export function runningBuilderVoiceStatus(): BuilderRunningVoiceStatus | null {
  const progress = builderVoiceProgress();
  if (progress?.state !== 'running') return null;
  return { ...progress, state: 'running' };
}

function localizedActivity(progress: BuilderVoiceProgress, locale: RelayLocale): string {
  return BUILDER_PHASE_ACTIVITY[progress.phase]?.[locale]
    || 'running Cortex Builder';
}

function elapsedContext(seconds: number): string {
  if (seconds < 60) return `${seconds} seconds`;
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  if (!remainder) return `${minutes} minutes`;
  return `${minutes} minutes ${remainder} seconds`;
}

/** Enriches a host observation tick with Builder's current host-owned
 *  release phase. No command output, filesystem path, or credential crosses
 *  the speech boundary. */
export function withLiveBuilderProgress(
  decision: RelayProgressDecision,
  locale: RelayLocale,
): RelayProgressDecision {
  const progress = runningBuilderVoiceStatus();
  return progress ? builderProgressDecision(progress, decision, locale) : decision;
}

/** Pure formatter kept separate from the process-state lookup so the voice
 *  boundary can be verified without creating or publishing a real release. */
export function builderProgressDecision(
  progress: BuilderVoiceProgress,
  decision: RelayProgressDecision,
  locale: RelayLocale,
): RelayProgressDecision {
  if (decision.kind !== 'heartbeat' || progress.state !== 'running') return decision;
  const activity = localizedActivity(progress, locale);
  const elapsed = elapsedContext(progress.elapsedSeconds);
  return {
    ...decision,
    activity,
    context: `Cortex Builder is ${activity}; elapsed ${elapsed}.`,
  };
}
