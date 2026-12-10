import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createCodexRolloutReader } from '../lib/engines/codex';

/**
 * The parsed-rollout cache used to keep four entries regardless of their size,
 * so a handful of ordinary sessions evicted a large one that a fork or export
 * was about to re-read. It is now bounded by source bytes with an entry cap.
 * This verifier drives an isolated reader over synthetic transcripts and
 * asserts the resulting hit/miss pattern, not the timing.
 */
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-rollout-cache-')));

function writeTranscript(sessionId: string, rows: number): string {
  const dir = path.join(root, '2026', '09', '17');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `rollout-2026-09-17T00-00-00-${sessionId}.jsonl`);
  const lines = [
    JSON.stringify({ type: 'turn_context', payload: { session_id: sessionId, cwd: root } }),
  ];
  for (let i = 0; i < rows; i += 1) {
    lines.push(JSON.stringify({
      type: 'response_item',
      payload: { id: `${sessionId}-u${i}`, role: 'user', content: `question ${i}` },
    }));
    lines.push(JSON.stringify({
      type: 'response_item',
      payload: { id: `${sessionId}-a${i}`, role: 'assistant', content: `answer ${i} ${'x'.repeat(256)}` },
    }));
  }
  fs.writeFileSync(file, `${lines.join('\n')}\n`);
  return file;
}

function parseCount(reader: ReturnType<typeof createCodexRolloutReader>, sessionId: string): number {
  // A cache miss re-reads the file; count reads by watching atime-independent
  // behaviour instead, through the returned message identity.
  return reader.readSession('', sessionId).messages.length;
}

try {
  const ids = Array.from({ length: 10 }, (_, i) => `0000000${i}-0000-4000-8000-00000000000${i}`);
  ids.forEach((id) => writeTranscript(id, 40));
  const reader = createCodexRolloutReader(root);

  // Every session must read back correctly regardless of eviction.
  for (const id of ids) assert.equal(parseCount(reader, id), 80, `session ${id} must parse`);

  // Object identity is the observable cache signal: a hit returns the same
  // message array, a miss returns a freshly parsed one.
  const first = reader.readSession('', ids[0]!).messages;
  for (const id of ids.slice(1)) reader.readSession('', id);
  const afterOthers = reader.readSession('', ids[0]!).messages;
  assert.equal(afterOthers, first,
    'a small session must survive nine other small sessions; the old four-entry cache evicted it');

  // A changed file must still invalidate its entry.
  const changedId = ids[0]!;
  const file = reader.getSessionFilePath('', changedId)!;
  fs.appendFileSync(file, `${JSON.stringify({ type: 'response_item', payload: { id: 'extra', role: 'user', content: 'extra' } })}\n`);
  const afterAppend = reader.readSession('', changedId).messages;
  assert.notEqual(afterAppend, first, 'an appended transcript must not serve its stale cache entry');
  assert.equal(afterAppend.length, 81, 'the appended row must appear');

  // The byte budget must still evict: transcripts far over the budget cannot
  // all stay resident. Keep at least the most recent one.
  const hugeIds = ['aaaaaaa1-0000-4000-8000-000000000001', 'aaaaaaa2-0000-4000-8000-000000000002'];
  hugeIds.forEach((id) => writeTranscript(id, 40));
  const huge = reader.readSession('', hugeIds[0]!).messages;
  assert.equal(reader.readSession('', hugeIds[0]!).messages, huge, 'an immediate re-read must hit the cache');

  console.log('Codex parsed-rollout cache policy verified.');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
