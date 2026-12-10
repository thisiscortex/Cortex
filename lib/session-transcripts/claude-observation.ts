import type { Stats } from 'node:fs';
import path from 'node:path';
import type { Conversation } from '@/lib/types';
import { cortexTurnEndedAtForSession, hasActiveTurnForSession } from '@/lib/turn-control-registry';
import { sessionCacheByteBudget } from './cache-limits';

const MAX_ENTRIES = 4;
const MAX_SOURCE_BYTES = sessionCacheByteBudget(process.env.CORTEX_SESSION_PARSED_CACHE_MB, 32);
const STALE_TURN_MS = 24 * 60 * 60 * 1000;
// The CLI can flush its last records just after Cortex tears the turn down.
const CORTEX_TURN_END_WRITE_GRACE_MS = 5_000;
const cache = new Map<string, { revision: string; sourceBytes: number; conversation: Conversation }>();

export function claudeTranscriptRevision(stat: Stats): string {
  return [stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(':');
}

export function cachedClaudeConversation(filePath: string, stat: Stats): Conversation | null {
  const entry = cache.get(filePath);
  if (!entry || entry.revision !== claudeTranscriptRevision(stat)) return null;
  cache.delete(filePath);
  cache.set(filePath, entry);
  return withObservedLifecycle(entry.conversation, stat, filePath);
}

export function cacheClaudeConversation(filePath: string, stat: Stats, conversation: Conversation): Conversation {
  cache.delete(filePath);
  if (stat.size <= MAX_SOURCE_BYTES) {
    cache.set(filePath, { revision: claudeTranscriptRevision(stat), sourceBytes: stat.size, conversation });
    let bytes = [...cache.values()].reduce((sum, entry) => sum + entry.sourceBytes, 0);
    while (cache.size > MAX_ENTRIES || bytes > MAX_SOURCE_BYTES) {
      const oldest = cache.keys().next().value!;
      bytes -= cache.get(oldest)!.sourceBytes;
      cache.delete(oldest);
    }
  }
  return withObservedLifecycle(conversation, stat, filePath);
}

/**
 * A Cortex Stop kills the CLI before it can record an interruption, leaving the
 * transcript "mid-turn". Without this, the reopened session read as active in
 * an external client — blocking sends for the whole stale window. Only a
 * transcript untouched since Cortex's own turn ended is treated as settled; a
 * later external write restores the ordinary observation.
 */
function isCortexStoppedTurnResidue(filePath: string, stat: Stats): boolean {
  const sessionId = path.basename(filePath, '.jsonl');
  if (hasActiveTurnForSession('claude', sessionId)) return false;
  const endedAt = cortexTurnEndedAtForSession('claude', sessionId);
  return endedAt !== null && stat.mtimeMs <= endedAt + CORTEX_TURN_END_WRITE_GRACE_MS;
}

function withObservedLifecycle(conversation: Conversation, stat: Stats, filePath: string): Conversation {
  return {
    ...conversation,
    // Read-only expiry, matching the existing external Codex quiet-turn policy.
    // Never append a synthetic terminal event to a provider-owned transcript.
    activeTurn: conversation.activeTurn === true
      && Date.now() - stat.mtimeMs < STALE_TURN_MS
      && !isCortexStoppedTurnResidue(filePath, stat),
  };
}

/** The row an interrupt appends: bookkeeping for the CLI, not something anyone said. */
export function isClaudeInterruptMarker(text: string): boolean {
  return /^\[Request interrupted by user(?: for tool use)?\]$/.test(text.trim());
}

/** Provider-owned records only; these facts do not imply Cortex owns a process. */
export function observeClaudeTurn(active: boolean, entry: any): boolean {
  if (entry.type === 'system' && entry.subtype === 'turn_duration') return false;
  // `/compact` runs only between turns and records itself once finished. An
  // automatic compaction can happen mid-turn, so it leaves the state as it was.
  if (entry.type === 'system' && entry.subtype === 'compact_boundary' && entry.compactMetadata?.trigger === 'manual') return false;
  if (entry.type === 'assistant' && entry.isApiErrorMessage === true) return false;
  if (entry.type === 'user' && entry.isMeta !== true) {
    const content = entry.message?.content;
    const text = typeof content === 'string' ? content : Array.isArray(content)
      ? content.filter((block: any) => block?.type === 'text').map((block: any) => block.text).join('') : '';
    if (isClaudeInterruptMarker(text)) return false;
    // These rows follow a command's work; no model turn answers them.
    if (entry.isCompactSummary === true || /^\s*(?:(?:<command-message>[^<]*<\/command-message>\s*)?<command-name>\/compact<\/command-name>|<local-command-(?:stdout|stderr)>)/.test(text)) return active;
    if (typeof content === 'string' && content.trim()) return true;
    if (Array.isArray(content) && content.some((block: any) => ['text', 'image', 'tool_result'].includes(block?.type))) return true;
  }
  if (entry.type === 'assistant' && entry.message?.model !== '<synthetic>' && !entry.isApiErrorMessage) {
    const content = entry.message?.content;
    const terminal = ['end_turn', 'stop_sequence', 'max_tokens'].includes(entry.message?.stop_reason);
    // A standalone thinking record can precede the visible final answer even
    // when the producer already stamped end_turn on it.
    if (terminal && Array.isArray(content) && content.some((block: any) => block?.type === 'text')) return false;
    if (Array.isArray(content) && content.length) return true;
  }
  return active;
}
