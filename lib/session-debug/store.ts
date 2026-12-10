// Process-wide, bounded trace of what Cortex sends to and receives from a
// provider CLI. It exists so a person can open the session debug view and see
// the spawned command, the request written to stdin / JSON-RPC, and the
// response as it streams in. Held on `globalThis` because module state is
// duplicated per Next route bundle (see AGENTS.md, "Non-obvious traps").
//
// Secrets never enter the store: environment variables are recorded by name
// only, and every payload goes through `redactDebugText`.

export type DebugEntryKind =
  | 'spawn'
  | 'stdin'
  | 'stdout'
  | 'stderr'
  | 'rpc-out'
  | 'rpc-in'
  | 'exit'
  | 'error';

export interface DebugEntry {
  seq: number;
  at: number;
  kind: DebugEntryKind;
  text: string;
  /** True when `text` was cut to the payload limit. */
  truncated?: boolean;
  /** Length of the payload before it was cut; set with `truncated`. */
  chars?: number;
}

export type DebugTraceState = 'running' | 'completed' | 'failed';

export interface DebugTrace {
  id: string;
  provider: string;
  sessionId?: string;
  startedAt: number;
  endedAt?: number;
  state: DebugTraceState;
  /** The first entries (spawn, request) survive eviction of the streaming tail. */
  head: DebugEntry[];
  tail: DebugEntry[];
  dropped: number;
  /** Characters held in `tail`, bounded by MAX_TRACE_CHARS. */
  tailChars: number;
}

export interface DebugTraceHandle {
  readonly id: string;
  record(kind: DebugEntryKind, data: unknown): void;
  setSession(sessionId: string | undefined | null): void;
  end(state: Exclude<DebugTraceState, 'running'>): void;
}

const MAX_TRACES = 20;
const HEAD_ENTRIES = 8;
const TAIL_ENTRIES = 800;
const MAX_PAYLOAD_CHARS = 1500;
/** Spawn arguments and stdin prompts are the request itself, so they get more room. */
const MAX_REQUEST_CHARS = 12000;
/** Tool calls and their results are what people debug, so they are kept nearly whole. */
const MAX_TOOL_CHARS = 100_000;
/** Total held per trace: the oldest streaming entries go first when a large tool result arrives. */
const MAX_TRACE_CHARS = 3_000_000;
const TOOL_PAYLOAD = /tool_use|tool_result|commandExecution|mcpToolCall|dynamicToolCall|fileChange|collabAgentToolCall|webSearch/;

interface Registry {
  traces: DebugTrace[];
  seq: number;
}

declare global {
  // eslint-disable-next-line no-var
  var __cortexSessionDebug: Registry | undefined;
}

function registry(): Registry {
  return (globalThis.__cortexSessionDebug ??= { traces: [], seq: 0 });
}

const SENSITIVE_KEY = /key|token|secret|password|passwd|auth|cookie|bearer|credential/i;

export function redactDebugText(input: string): string {
  return input
    .replace(/\b(sk-[A-Za-z0-9_-]{8,}|ghp_[A-Za-z0-9]{16,}|xox[abp]-[A-Za-z0-9-]{10,})/g, '[redacted]')
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, '$1[redacted]')
    .replace(/("(?:[^"\\]*(?:key|token|secret|password|authorization|cookie)[^"\\]*)"\s*:\s*)"[^"]*"/gi, '$1"[redacted]"');
}

function stringify(data: unknown): string {
  if (typeof data === 'string') return data;
  try { return JSON.stringify(data) ?? String(data); } catch { return String(data); }
}

/** Names only: values of the child environment are never recorded. */
export function debugEnvNames(env: Record<string, string | undefined> | undefined): string[] {
  if (!env) return [];
  return Object.keys(env).filter((name) => env[name] !== undefined && !SENSITIVE_KEY.test(name)).sort();
}

const NOOP_HANDLE: DebugTraceHandle = { id: '', record() {}, setSession() {}, end() {} };

/** Never throws: if capture cannot start, the turn runs untraced. */
export function startDebugTrace(input: { provider: string; sessionId?: string | null }): DebugTraceHandle {
  try {
    return createDebugTrace(input);
  } catch {
    return NOOP_HANDLE;
  }
}

function createDebugTrace(input: { provider: string; sessionId?: string | null }): DebugTraceHandle {
  const reg = registry();
  const trace: DebugTrace = {
    id: `${Date.now().toString(36)}-${(++reg.seq).toString(36)}`,
    provider: input.provider,
    sessionId: input.sessionId || undefined,
    startedAt: Date.now(),
    state: 'running',
    head: [],
    tail: [],
    dropped: 0,
    tailChars: 0,
  };
  reg.traces.push(trace);
  while (reg.traces.length > MAX_TRACES) reg.traces.shift();
  let seq = 0;
  return {
    id: trace.id,
    record(kind, data) {
      try {
        const raw = redactDebugText(stringify(data));
        const limit = kind === 'spawn' || kind === 'stdin' || kind === 'rpc-out'
          ? MAX_REQUEST_CHARS
          : TOOL_PAYLOAD.test(raw.slice(0, 800)) ? MAX_TOOL_CHARS : MAX_PAYLOAD_CHARS;
        const entry: DebugEntry = {
          seq: ++seq,
          at: Date.now(),
          kind,
          text: raw.length > limit ? raw.slice(0, limit) : raw,
          ...(raw.length > limit ? { truncated: true, chars: raw.length } : {}),
        };
        if (trace.head.length < HEAD_ENTRIES) {
          trace.head.push(entry);
          return;
        }
        trace.tail.push(entry);
        trace.tailChars += entry.text.length;
        while (trace.tail.length > TAIL_ENTRIES || (trace.tailChars > MAX_TRACE_CHARS && trace.tail.length > 1)) {
          const evicted = trace.tail.shift()!;
          trace.tailChars -= evicted.text.length;
          trace.dropped += 1;
        }
      } catch {
        // Debug capture must never affect a turn.
      }
    },
    setSession(sessionId) {
      try { if (sessionId && !trace.sessionId) trace.sessionId = sessionId; } catch { /* capture only */ }
    },
    end(state) {
      try {
        if (trace.state !== 'running') return;
        trace.state = state;
        trace.endedAt = Date.now();
      } catch { /* capture only */ }
    },
  };
}

/**
 * A turn that failed before any engine traced it (login check, update guard,
 * a CLI that dies on a preflight call). Gives the debug view the same message
 * the chat shows, with the provider and session it belongs to.
 */
export function recordDebugFailure(input: { provider: string; sessionId?: string | null; message: string }): void {
  try {
    const trace = startDebugTrace({ provider: input.provider, sessionId: input.sessionId });
    trace.record('error', input.message);
    trace.end('failed');
  } catch {
    // Capture only; the chat still gets its error.
  }
}

export interface DebugTraceView {
  id: string;
  provider: string;
  sessionId?: string;
  startedAt: number;
  endedAt?: number;
  state: DebugTraceState;
  dropped: number;
  entries: DebugEntry[];
  /** Highest sequence number held for this trace; send it back as its cursor. */
  lastSeq: number;
}

/**
 * Newest first, at most `limit` traces (default 5). `cursors` maps a trace id
 * to the last sequence the caller already holds; such a trace returns only
 * newer entries, so a poller transfers each entry once.
 */
export function readDebugTraces(filter: { sessionId?: string; cursors?: Record<string, number>; limit?: number }): DebugTraceView[] {
  return registry().traces
    .filter((t) => (filter.sessionId ? t.sessionId === filter.sessionId : true))
    .slice(-(filter.limit ?? 5))
    .map((t) => {
      const all = [...t.head, ...t.tail];
      const since = filter.cursors?.[t.id] ?? 0;
      return {
        id: t.id,
        provider: t.provider,
        sessionId: t.sessionId,
        startedAt: t.startedAt,
        endedAt: t.endedAt,
        state: t.state,
        dropped: t.dropped,
        entries: since ? all.filter((e) => e.seq > since) : all,
        lastSeq: all.length ? all[all.length - 1].seq : 0,
      };
    })
    .reverse();
}
