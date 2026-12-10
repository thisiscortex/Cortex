export type VoiceMark =
  | 't0'
  | 't1'
  | 't2'
  | 't3'
  | 't4'
  | 't5'
  | 't6'
  | 't7'
  | 't8'
  | 'b0'
  | 'b1';

export type VoiceTurnKind =
  | 'simple'
  | 'search'
  | 'explain'
  | 'edit'
  | 'test'
  | 'long-cmd'
  | 'deep'
  | 'unknown';

export interface VoiceTurnMetrics {
  turnId: string;
  kind: VoiceTurnKind;
  marks: Partial<Record<VoiceMark, number>>;
  startedAt: number;
}

const RING_MAX = 50;
const ring: VoiceTurnMetrics[] = [];
let current: VoiceTurnMetrics | null = null;

function now(): number {
  return typeof performance !== 'undefined' ? performance.now() : 0;
}

function randomId(): string {
  const cryptoApi = globalThis.crypto;
  return typeof cryptoApi?.randomUUID === 'function'
    ? cryptoApi.randomUUID()
    : `voice-${Math.random().toString(36).slice(2)}-${Date.now().toString(36)}`;
}

export function voiceMetricsDebugEnabled(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem('cortex.voice.metrics') === '1';
  } catch {
    return false;
  }
}

export function beginTurnMetrics(turnId: string = randomId(), kind: VoiceTurnKind = 'unknown'): void {
  current = { turnId, kind, marks: {}, startedAt: Date.now() };
}

export function ensureTurnMetrics(turnId: string = randomId(), kind: VoiceTurnKind = 'unknown'): void {
  if (!current) beginTurnMetrics(turnId, kind);
}

export function mark(name: VoiceMark): void {
  if (!current) return;
  if (current.marks[name] === undefined) current.marks[name] = now();
}

export function setTurnKind(kind: VoiceTurnKind): void {
  if (current) current.kind = kind;
}

export function endTurnMetrics(): VoiceTurnMetrics | null {
  if (!current) return null;
  const done = current;
  ring.push(done);
  if (ring.length > RING_MAX) ring.shift();
  if (voiceMetricsDebugEnabled()) console.table(summarizeOne(done));
  current = null;
  return done;
}

export function getVoiceMetricsRing(): readonly VoiceTurnMetrics[] {
  return ring;
}

function d(marks: VoiceTurnMetrics['marks'], a: VoiceMark, b: VoiceMark): number | null {
  return marks[a] !== undefined && marks[b] !== undefined ? Math.round(marks[b]! - marks[a]!) : null;
}

export function summarizeOne(turn: VoiceTurnMetrics) {
  return {
    kind: turn.kind,
    endpoint_stt: d(turn.marks, 't1', 't2'),
    codex_ttfb: d(turn.marks, 't3', 't4'),
    tts_ttfb: d(turn.marks, 't5', 't6'),
    buffering: d(turn.marks, 't6', 't7'),
    end_to_end: d(turn.marks, 't1', 't7'),
    bargein_stop: d(turn.marks, 'b0', 'b1'),
  };
}

export function pct(values: number[], p: number): number | null {
  const xs = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  if (!xs.length) return null;
  return xs[Math.min(xs.length - 1, Math.floor((p / 100) * xs.length))];
}

export function classifyVoiceTurn(transcript: string): VoiceTurnKind {
  const s = transcript.toLowerCase();
  if (/\b(architecture|refactor|security|design|why|trade.?off)\b/.test(s)) return 'deep';
  if (/\b(test|spec|jest|vitest|pytest)\b/.test(s)) return 'test';
  if (/\b(edit|change|fix|add|rename|implement|write)\b/.test(s)) return 'edit';
  if (/\b(run|build|install|deploy|exec)\b/.test(s)) return 'long-cmd';
  if (/\b(find|search|where|grep|locate)\b/.test(s)) return 'search';
  if (/\b(explain|what|how does|describe)\b/.test(s)) return 'explain';
  if (s.trim().split(/\s+/).filter(Boolean).length <= 6) return 'simple';
  return 'unknown';
}
