import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { iterateJsonlSnapshot } from '../lib/session-transcripts/jsonl-source';
import { sessionJsonBody } from '../lib/session-transcripts/json-response';
import { normalizeCodexTranscriptLines, normalizeCodexTranscriptSource } from '../lib/session-transcripts/codex-parser';

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-streaming-'));
try {
  const file = path.join(scratch, 'rollout.jsonl');
  for (const text of ['', '\n', 'one\r\ntwo\n', 'no-newline', '😀'.repeat(1024 * 1024) + '\n尾']) {
    fs.writeFileSync(file, text);
    const fd = fs.openSync(file, 'r');
    try {
      assert.deepEqual([...iterateJsonlSnapshot(fd, fs.fstatSync(fd).size)], text.split('\n'));
    } finally { fs.closeSync(fd); }
  }
  const entries = [
    { type: 'session_meta', payload: { id: 'stream-test', cwd: '/fixture' } },
    { type: 'event_msg', payload: { type: 'task_started', turn_id: 'a' } },
    { type: 'response_item', payload: { role: 'user', content: [{ type: 'input_text', text: 'hello' }] } },
    { type: 'event_msg', payload: { type: 'agent_reasoning', text: 'dedup', turn_id: 'a' } },
    { type: 'response_item', payload: { type: 'reasoning', summary: [{ text: 'dedup' }] } },
    { type: 'response_item', payload: { type: 'function_call', call_id: 'c', name: 'test', arguments: JSON.stringify({ large: '界😀'.repeat(300_000) }) } },
    { type: 'response_item', payload: { type: 'function_call_output', call_id: 'c', output: 'result' } },
    { type: 'response_item', payload: { role: 'assistant', phase: 'final_answer', content: [{ type: 'output_text', text: 'done' }] } },
    { type: 'event_msg', payload: { type: 'task_complete', turn_id: 'a' } },
  ];
  const text = entries.map(entry => JSON.stringify(entry)).join('\n');
  fs.writeFileSync(file, text);
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    assert.deepEqual(normalizeCodexTranscriptSource({ lines: () => iterateJsonlSnapshot(fd, size) }),
      normalizeCodexTranscriptLines(text.split('\n')));
  } finally { fs.closeSync(fd); }

  // An external writer appending between the two passes must get canonical
  // readback, not a false 404 caused by rejecting the descriptor snapshot.
  const { createCodexRolloutReader } = await import('../lib/engines/codex');
  const sessionId = '00000000-0000-0000-0000-000000000002';
  const racedFile = path.join(scratch, `rollout-2026-09-30-${sessionId}.jsonl`);
  fs.copyFileSync(file, racedFile);
  const expectedInode = fs.statSync(racedFile).ino;
  const originalFstat = fs.fstatSync;
  let appended = false;
  (fs as any).fstatSync = (descriptor: number) => {
    const current = originalFstat(descriptor);
    if (current.ino === expectedInode && !appended) {
      appended = true;
      fs.appendFileSync(racedFile, '\n' + JSON.stringify({ type: 'response_item', payload: {
        role: 'assistant', content: [{ type: 'output_text', text: 'append-race-visible' }],
      } }) + '\n');
    }
    return current;
  };
  try {
    const conversation = createCodexRolloutReader(scratch).readSession('', sessionId);
    assert.ok(appended);
    assert.ok(conversation.messages.some(message => message.text === 'append-race-visible'));
  } finally { fs.fstatSync = originalFstat; }

  const values = [
    { title: null, empty: '', omitted: undefined, numbers: [NaN, Infinity, -0], arrays: [undefined, null, [], {}] },
    { text: 'a'.repeat(16 * 1024 - 1) + '😀\ud800\udc00\ud800', tool: { escaped: '\n\r\t\\"\u0000' } },
    { messages: Array.from({ length: 120 }, (_, i) => ({ role: 'assistant', text: `${i}:界😀`.repeat(10_000) })) },
    { image: `data:image/png;base64,${'a'.repeat(6 * 1024 * 1024)}` },
    { ['界😀'.repeat(300_000)]: 'giant key still uses bounded string encoding' },
  ];
  let deep: unknown = 'deep tool input canary';
  for (let depth = 0; depth < 3500; depth++) deep = { nested: deep };
  values.push(deep as any);
  for (const value of values) {
    const expected = Buffer.from(JSON.stringify(value));
    for (const limit of [0, 512, 4 * 1024 * 1024, expected.length]) {
      const result = sessionJsonBody(value, limit);
      const actual = Buffer.from(await new Response(result.body).arrayBuffer());
      assert.deepEqual(actual, expected, 'Streaming wire bytes must equal canonical JSON.stringify');
      assert.equal(result.buffer !== null, expected.length <= limit);
    }
  }
  const cancelled = sessionJsonBody(values.at(-1), 0).body as ReadableStream<Uint8Array>;
  const reader = cancelled.getReader();
  assert.ok((await reader.read()).value);
  await reader.cancel();
  assert.equal((await reader.read()).done, true);
  console.log('Session streaming: PASS (snapshot/UTF-8/final-record/parser parity, exact JSON bytes, giant field, cache boundaries, cancellation)');
} finally { fs.rmSync(scratch, { recursive: true, force: true }); }
