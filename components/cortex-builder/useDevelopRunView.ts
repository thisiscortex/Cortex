'use client';

// What the Builder header status line shows for the Builder-owned development
// app while it starts, restarts or stops: the steps, the current one, the
// elapsed time and any error. The progress itself comes from useDevelopRun's
// shared poller; this hook only derives the view and owns the clock, the
// linger of a finished run and the user's dismissal of an error.

import { useCallback, useEffect, useRef, useState } from 'react';
import type { BuilderDevelopRunProgress, BuilderDevelopRunStage } from './types';
import { isDevelopRunActive } from './useDevelopRun';

/** How long a finished start (or a stop) stays on the line. */
const SUCCESS_VISIBLE_MS = 12_000;
const STOPPED_VISIBLE_MS = 5_000;

export type DevelopRunStepId = 'stopping' | 'installing' | 'port' | 'launching' | 'ready';
export type DevelopRunStepState = 'done' | 'active' | 'failed' | 'idle';
export type DevelopRunTone = 'running' | 'success' | 'error' | 'stopped';
export type DevelopRunTitle = 'started' | 'restarted' | 'failed' | 'stopped' | 'stopping' | 'restarting' | 'starting';

export interface DevelopRunView {
  tone: DevelopRunTone;
  title: DevelopRunTitle;
  /** The run's own phase line, or the app URL once it runs. */
  detail: string;
  /** Empty for a plain stop, which has no launch to show. */
  steps: { id: DevelopRunStepId; state: DevelopRunStepState }[];
  elapsedMs: number;
  /** How far along the steps are, 0–1, for the progress bar. */
  fill: number;
  /** Still in flight, so the elapsed time is live. */
  live: boolean;
  /** The failure text and log excerpt, without repeating the first line. */
  error: string | null;
  dismiss: (() => void) | null;
}

function stepsFor(run: BuilderDevelopRunProgress): DevelopRunStepId[] {
  return [
    ...(run.trigger === 'restart' ? ['stopping' as const] : []),
    ...(run.installedDependencies ? ['installing' as const] : []),
    'port',
    'launching',
    'ready',
  ];
}

/** null when nothing is worth showing: no run, a dismissed error, or a finished
 *  run past its linger time. */
export function deriveDevelopRunView(
  run: BuilderDevelopRunProgress | null,
  now: number,
  failedStage: BuilderDevelopRunStage | null,
): Omit<DevelopRunView, 'dismiss'> | null {
  if (!run) return null;
  if (run.state === 'running' && now - (run.readyAt ?? run.startedAt) > SUCCESS_VISIBLE_MS) return null;
  if (run.state === 'stopped' && now - (run.completedAt ?? run.startedAt) > STOPPED_VISIBLE_MS) return null;

  const ids = stepsFor(run);
  const failed = run.state === 'error';
  const success = run.state === 'running';
  const stopped = run.state === 'stopped';
  const lastStage = failedStage ?? 'launching';
  const current: DevelopRunStepId = run.stage === 'error'
    ? (ids.includes(lastStage as DevelopRunStepId) ? lastStage as DevelopRunStepId : 'launching')
    : run.stage === 'stopped' ? 'ready' : run.stage;
  const currentIndex = ids.indexOf(current);
  const plainStop = (run.state === 'stopping' || stopped) && run.stopReason !== 'restart';

  const steps = plainStop ? [] : ids.map((id, index) => {
    const done = success || index < currentIndex;
    const here = !success && index === currentIndex;
    const state: DevelopRunStepState = done ? 'done' : here ? (failed ? 'failed' : stopped ? 'idle' : 'active') : 'idle';
    return { id, state };
  });

  const title: DevelopRunTitle = success ? (run.trigger === 'restart' ? 'restarted' : 'started')
    : failed ? 'failed'
      : stopped ? 'stopped'
        : run.state === 'stopping' && run.stopReason === 'stop' ? 'stopping'
          : run.trigger === 'restart' ? 'restarting' : 'starting';
  const live = !success && !stopped && !failed;
  const fill = success ? 1
    : failed || stopped ? (currentIndex + 1) / ids.length
      : (currentIndex + 0.5) / ids.length;
  const elapsedMs = Math.max(0, (success ? (run.readyAt ?? now) : run.completedAt ?? now) - run.startedAt);
  const error = failed
    ? [run.error && !run.errorExcerpt?.startsWith(run.error) ? run.error : null, run.errorExcerpt].filter(Boolean).join('\n') || null
    : null;

  return {
    tone: success ? 'success' : failed ? 'error' : stopped ? 'stopped' : 'running',
    title,
    detail: success && run.url ? run.url : run.phase,
    steps,
    elapsedMs,
    fill,
    live,
    error,
  };
}

export function useDevelopRunView(run: BuilderDevelopRunProgress | null): DevelopRunView | null {
  const [now, setNow] = useState(() => Date.now());
  const [dismissed, setDismissed] = useState<number | null>(null);
  // The last in-flight stage of this run, so an error marks the step that failed.
  const lastStage = useRef<{ startedAt: number; stage: BuilderDevelopRunStage } | null>(null);
  if (run && run.stage !== 'error' && run.stage !== 'stopped') {
    lastStage.current = { startedAt: run.startedAt, stage: run.stage };
  }

  const active = isDevelopRunActive(run);
  useEffect(() => {
    if (!active) return undefined;
    const clock = window.setInterval(() => setNow(Date.now()), 100);
    return () => window.clearInterval(clock);
  }, [active]);

  // A finished run lingers, then folds away: one tick after the linger time.
  useEffect(() => {
    if (!run || active) return undefined;
    setNow(Date.now());
    const timer = window.setTimeout(() => setNow(Date.now()), SUCCESS_VISIBLE_MS + 50);
    return () => window.clearTimeout(timer);
  }, [run, active]);

  const startedAt = run?.startedAt ?? null;
  const dismiss = useCallback(() => setDismissed(startedAt), [startedAt]);

  if (!run || dismissed === run.startedAt) return null;
  const failedStage = lastStage.current?.startedAt === run.startedAt ? lastStage.current.stage : null;
  const view = deriveDevelopRunView(run, now, failedStage);
  if (!view) return null;
  return { ...view, dismiss: view.tone === 'error' ? dismiss : null };
}
