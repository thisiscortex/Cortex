/**
 * One structured log line per Claude CLI turn, the baseline for deciding whether
 * Cortex should keep the CLI alive between turns as it does for Codex:
 * how long a spawn takes to reach the model, and which spawn inputs changed
 * since the session's previous turn (any change would prevent reusing a process).
 *
 * Spawn inputs are compared by digest and only their names are logged: they hold
 * prompts and credentials.
 */
import { createHash } from 'node:crypto';

const MAX_TRACKED_SESSIONS = 64;

declare global {
  // Next bundles this module per route; one process-wide baseline.
  // eslint-disable-next-line no-var
  var __cortexClaudeSpawnDigests: Map<string, Map<string, string>> | undefined;
}

const previousDigests = globalThis.__cortexClaudeSpawnDigests ??= new Map<string, Map<string, string>>();

function collectDigests(value: unknown, at: string, into: Map<string, string>): void {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const [key, entry] of Object.entries(value)) collectDigests(entry, at ? `${at}.${key}` : key, into);
    return;
  }
  if (value === undefined) return;
  into.set(at, createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16));
}

/** Names of the inputs that differ between two digest maps, sorted. */
export function changedSpawnInputs(previous: Map<string, string>, next: Map<string, string>): string[] {
  const changed = new Set<string>();
  for (const [name, digest] of next) if (previous.get(name) !== digest) changed.add(name);
  for (const name of previous.keys()) if (!next.has(name)) changed.add(name);
  return [...changed].sort();
}

export function startClaudeTurnMetrics({ resumed, transcriptBytes, spawnInputs }: {
  resumed: boolean;
  transcriptBytes: number | null;
  spawnInputs: Record<string, unknown>;
}) {
  const startedAt = Date.now();
  const elapsed = () => Date.now() - startedAt;
  const digests = new Map<string, string>();
  collectDigests(spawnInputs, '', digests);
  let initMs: number | undefined;
  let firstModelEventMs: number | undefined;
  let firstOutputMs: number | undefined;
  let resultMs: number | undefined;
  let apiMs: number | undefined;
  let mcpServers: number | undefined;

  return {
    /** Every spawn input's digest: equal keys mean a process can serve this turn. */
    spawnKey: JSON.stringify([...digests].sort(([a], [b]) => a.localeCompare(b))),
    onEvent(event: any): void {
      if (event?.type === 'system' && event.subtype === 'init' && initMs === undefined) {
        initMs = elapsed();
        if (Array.isArray(event.mcp_servers)) mcpServers = event.mcp_servers.length;
      } else if (event?.type === 'stream_event') {
        firstModelEventMs ??= elapsed();
        if (event.event?.type === 'content_block_delta') firstOutputMs ??= elapsed();
      } else if (event?.type === 'result') {
        // The last one: a resumed CLI may first report a turn queued before this one.
        resultMs = elapsed();
        if (typeof event.duration_api_ms === 'number') apiMs = event.duration_api_ms;
      }
    },
    finish(sessionId: string | undefined, outcome: 'completed' | 'failed', reusedProcess = false): void {
      const previous = sessionId ? previousDigests.get(sessionId) : undefined;
      if (sessionId) {
        previousDigests.delete(sessionId);
        previousDigests.set(sessionId, digests);
        if (previousDigests.size > MAX_TRACKED_SESSIONS) previousDigests.delete(previousDigests.keys().next().value!);
      }
      console.info('[claude-turn-metrics]', JSON.stringify({
        sessionId,
        outcome,
        resumed,
        reusedProcess,
        transcriptBytes,
        mcpServers,
        initMs,
        firstModelEventMs,
        firstOutputMs,
        resultMs,
        exitMs: elapsed(),
        apiMs,
        // Null on a session's first observed turn: nothing to compare against.
        spawnInputsChanged: previous ? changedSpawnInputs(previous, digests) : null,
      }));
    },
  };
}
