import { appendInstallLog } from '@/lib/install-log';

export type RealtimeSpan =
  | 's0' | 's1' | 's2' | 's3' | 's4' | 's5' | 's6'
  | 'r0' | 'r1' | 'r1a' | 'r1b' | 'r1c' | 'r2' | 'r3' | 'r4' | 'r5' | 'r6'
  | 'rDispatch' | 'rTool';

export interface RealtimeTimelineSummary {
  id: string;
  kind: 'start' | 'handoff';
  outcome: 'completed' | 'failed' | 'cancelled';
  totalMs: number;
  marks: Partial<Record<RealtimeSpan, number>>;
  detail: Record<string, string | number | boolean>;
}

export interface RealtimeTimeline {
  readonly id: string;
  readonly kind: 'start' | 'handoff';
  mark(span: RealtimeSpan, detail?: Record<string, unknown>): void;
  finish(outcome: RealtimeTimelineSummary['outcome'], detail?: Record<string, unknown>): RealtimeTimelineSummary | null;
}

const MAX_LIVE = 64;
const live = new Map<string, { startedAt: number }>();

function primitive(value: unknown): string | number | boolean | null {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') return value.slice(0, 120);
  return null;
}

function boundedDetails(value?: Record<string, unknown>): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  for (const [key, raw] of Object.entries(value || {}).slice(0, 16)) {
    const safe = primitive(raw);
    if (safe !== null) out[key.slice(0, 40)] = safe;
  }
  return out;
}

export function beginRealtimeTimeline(kind: 'start' | 'handoff', id: string, origin?: number): RealtimeTimeline {
  const key = `${kind}:${id}`;
  while (live.size >= MAX_LIVE) live.delete(live.keys().next().value as string);
  const startedAt = origin ?? performance.now();
  live.set(key, { startedAt });
  const marks: Partial<Record<RealtimeSpan, number>> = {};
  const details: Record<string, string | number | boolean> = {};
  let finished = false;
  return {
    id,
    kind,
    mark(span, detail) {
      if (finished || !live.has(key) || marks[span] !== undefined) return;
      marks[span] = Math.round(performance.now() - startedAt);
      Object.assign(details, boundedDetails(detail));
    },
    finish(outcome, detail) {
      if (finished || !live.has(key)) return null;
      finished = true;
      live.delete(key);
      Object.assign(details, boundedDetails(detail));
      const summary: RealtimeTimelineSummary = {
        id,
        kind,
        outcome,
        totalMs: Math.round(performance.now() - startedAt),
        marks: { ...marks },
        detail: details,
      };
      const markText = Object.entries(marks).map(([span, ms]) => `${span}=${ms}ms`).join(' ');
      const detailText = Object.entries(details).map(([name, value]) => `${name}=${String(value).replace(/\s+/g, '_')}`).join(' ');
      appendInstallLog('voice-realtime', 'voice', `timeline ${kind} outcome=${outcome} ${markText} total=${summary.totalMs}ms ${detailText}`.trim());
      return summary;
    },
  };
}

export function activeRealtimeTimelineCount(): number {
  return live.size;
}
