import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { watchDiveTasks, type DiveTaskUpdate } from './dive-task-monitor';

test('reports start, work and finish of this session\'s screen task only', () => {
  const logDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dive-monitor-'));
  const dir = path.join(logDir, 'dive-transcripts');
  fs.mkdirSync(dir);
  const updates: DiveTaskUpdate[] = [];
  const stop = watchDiveTasks({ logDir, sessionIds: ['codex-realtime:s1:abc', 's1'], onUpdate: (u) => updates.push(u), pollMs: 60_000 });
  const write = (name: string, entries: object[]) =>
    fs.writeFileSync(path.join(dir, name), entries.map((e) => `${JSON.stringify(e)}\n`).join(''));
  write('9999-mine.jsonl', [
    { type: 'start', session: 'codex-realtime:s1:abc', prompt: 'type hello' },
    { type: 'command', command: { type: 'computer.text', text: 'secret words' } },
    { type: 'end', outcome: 'done', report: 'hello is on screen' },
  ]);
  write('9999-other.jsonl', [{ type: 'start', session: 's2', prompt: 'x' }]);
  write('0000-old.jsonl', [{ type: 'start', session: 's1', prompt: 'old' }]);
  stop();
  assert.deepEqual(updates.map((u) => u.phase), ['started', 'working', 'finished']);
  assert.ok(!updates.some((u) => u.text.includes('secret words') || u.text.includes('type hello') || u.text.includes('old')));
  assert.match(updates[2].text, /FINISHED.*hello is on screen/);
  fs.rmSync(logDir, { recursive: true, force: true });
});

test('a repeated delegation is answered without the result, so it is not spoken twice', async () => {
  const { repeatedRelayReply } = await import('./realtime-relay-tools');
  const reply = repeatedRelayReply({ turnId: 't', callId: 'c2' });
  assert.equal(reply.status, 'already_reported');
  assert.equal(reply.summary, undefined);
  const source = fs.readFileSync(new URL('./codex-realtime-session.ts', import.meta.url), 'utf8');
  assert.match(source, /existing\.callId === call\.callId[\s\S]{0,120}repeatedRelayReply\(call\)/);
});
