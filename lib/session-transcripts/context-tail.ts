import fs from 'node:fs';
import type { ContextStatus } from '@/lib/engines/types';

const MAX_CONTEXT_TAIL_BYTES = 1024 * 1024;

function positive(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

/** Read authoritative token facts without normalizing a full plain-JSONL rollout.
 * Missing/old facts, compressed stores and concurrent rewrites use the existing
 * provider fallback. This never estimates usage from a partial transcript.
 */
export function readCodexContextTail(filePath: string): ContextStatus | null {
  if (!filePath.endsWith('.jsonl')) return null;
  let fd: number | undefined;
  try {
    fd = fs.openSync(filePath, 'r');
    const before = fs.fstatSync(fd);
    if (!before.isFile() || before.size === 0) return null;
    const start = Math.max(0, before.size - MAX_CONTEXT_TAIL_BYTES);
    const bytes = Buffer.alloc(before.size - start);
    let read = 0;
    while (read < bytes.length) {
      const count = fs.readSync(fd, bytes, read, bytes.length - read, start + read);
      if (!count) return null;
      read += count;
    }
    const after = fs.fstatSync(fd);
    const current = fs.statSync(filePath);
    if ([after, current].some((stat) => stat.dev !== before.dev || stat.ino !== before.ino
      || stat.size !== before.size || stat.mtimeMs !== before.mtimeMs || stat.ctimeMs !== before.ctimeMs)) return null;
    const lines = bytes.toString('utf8').split('\n');
    if (start > 0) lines.shift(); // Discard the possibly partial first record.
    for (let index = lines.length - 1; index >= 0; index -= 1) {
      const line = lines[index];
      if (!line.includes('"token_count"')) continue;
      let entry;
      try { entry = JSON.parse(line); } catch { continue; }
      if (entry?.type !== 'event_msg' || entry.payload?.type !== 'token_count') continue;
      const info = entry.payload.info;
      const last = info?.last_token_usage;
      const usedTokens = positive(last?.total_tokens) || positive(last?.input_tokens) + positive(last?.output_tokens);
      const limitTokens = positive(info?.model_context_window);
      if (!usedTokens && !limitTokens) continue;
      return { usedTokens, limitTokens, source: 'provider', canCompact: true, automaticCompaction: true };
    }
  } catch {
    // Preserve the legacy provider's missing/corrupt-file behavior via fallback.
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
  return null;
}
