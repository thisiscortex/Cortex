import { useLayoutEffect } from 'react';

let pending: { key: string; start: number; readable: boolean; synced: boolean } | null = null;

/** Local development diagnostics only; never transcript content or telemetry. */
export function beginSessionOpenTiming(key: string): void {
  if (process.env.NODE_ENV === 'development') pending = { key, start: performance.now(), readable: false, synced: false };
}

export function useSessionOpenTiming(input: {
  key: string | null; readable: boolean; synced: boolean;
}): void {
  useLayoutEffect(() => {
    if (process.env.NODE_ENV !== 'development') return;
    const sample = pending;
    if (!sample || sample.key !== input.key) return;
    const stages = (['readable', 'synced'] as const).filter(stage => input[stage] && !sample[stage]);
    if (!stages.length) return;
    for (const stage of stages) sample[stage] = true;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (pending !== sample) return;
      for (const stage of stages) performance.measure(`cortex:session-open-${stage}`, { start: sample.start, end: performance.now() });
    }));
  }, [input.key, input.readable, input.synced]);
}
