import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fetchOpeningSessionPreview } from '../components/session-workspace/sessionOpenPreview';
import { readCodexOpeningTail } from '../lib/session-transcripts/open-tail-preview';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-open-tail-'));
const filePath = path.join(root, 'fixture.jsonl');
const sessionId = 'open-tail-fixture';
const message = (role: string, text: string) => ({ type: 'response_item', payload: { type: 'message', role, content: [{ type: role === 'user' ? 'input_text' : 'output_text', text }] } });
async function read(records: unknown[]) {
  fs.writeFileSync(filePath, records.map(record => JSON.stringify(record)).join('\n') + '\n');
  const stat = fs.statSync(filePath);
  return readCodexOpeningTail({ filePath, sessionId, cwd: root, fileRevision: [stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(':') });
}
async function readWithMutation(records: unknown[], mutate: () => void) {
  fs.writeFileSync(filePath, records.map(record => JSON.stringify(record)).join('\n') + '\n');
  const stat = fs.statSync(filePath);
  const originalOpen = fs.promises.open;
  let mutated = false;
  fs.promises.open = (async (...args: Parameters<typeof fs.promises.open>) => {
    const handle = await originalOpen(...args);
    const originalRead = handle.read.bind(handle);
    handle.read = (async (...readArgs: Parameters<typeof handle.read>) => {
      const result = await originalRead(...readArgs);
      if (!mutated) {
        mutated = true;
        mutate();
      }
      return result;
    }) as typeof handle.read;
    return handle;
  }) as typeof fs.promises.open;
  try {
    return await readCodexOpeningTail({ filePath, sessionId, cwd: root, fileRevision: [stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(':') });
  } finally {
    fs.promises.open = originalOpen;
  }
}
try {
  const meta = { type: 'session_meta', payload: { id: sessionId, cwd: root } };
  const padding = { type: 'event_msg', payload: { type: 'diagnostic_fixture_padding', text: 'x'.repeat(1100000) } };
  const normal = await read([meta, message('user', 'question'), message('assistant', 'answer')]);
  assert.deepEqual(normal?.map(row => row.text), ['question', 'answer']);
  const long = await read([meta, message('user', 'older question'), padding, message('assistant', 'Recent complete status')]);
  assert.deepEqual(long?.map(row => row.text), ['Recent complete status']);
  const orphan = await read([meta, message('user', 'older question'), padding, { type: 'response_item', payload: { type: 'function_call_output', call_id: 'missing', output: 'orphan result' } }]);
  assert.equal(orphan, null, 'a tool result without its turn must not become an opening preview');
  const appended = await readWithMutation([meta, message('user', 'question'), message('assistant', 'answer')], () => {
    fs.appendFileSync(filePath, JSON.stringify(message('assistant', 'later append')) + '\n');
  });
  assert.deepEqual(appended?.map(row => row.text), ['question', 'answer'], 'append-only growth should retain the validated opening snapshot');
  fs.writeFileSync(filePath, [meta, message('user', 'question'), message('assistant', 'answer')].map(record => JSON.stringify(record)).join('\n') + '\n');
  const beforeOpenAppend = fs.statSync(filePath);
  fs.appendFileSync(filePath, JSON.stringify(message('assistant', 'already appended')) + '\n');
  const openedAfterAppend = await readCodexOpeningTail({
    filePath,
    sessionId,
    cwd: root,
    fileRevision: [beforeOpenAppend.dev, beforeOpenAppend.ino, beforeOpenAppend.size, beforeOpenAppend.mtimeMs, beforeOpenAppend.ctimeMs].join(':'),
  });
  assert.deepEqual(openedAfterAppend?.map(row => row.text), ['question', 'answer', 'already appended'], 'growth between source resolution and descriptor open should remain previewable');
  const rewritten = await readWithMutation([meta, message('user', 'question'), message('assistant', 'answer')], () => {
    const body = fs.readFileSync(filePath, 'utf8');
    fs.writeFileSync(filePath, body.replace('answer', 'ANSWER'));
  });
  assert.equal(rewritten, null, 'a same-length rewrite must invalidate the opening snapshot');
  let attempts = 0;
  const preview = await fetchOpeningSessionPreview('/fixture/page?provider=codex', new AbortController().signal, async () => {
    attempts += 1;
    return attempts === 1 ? new Response(null, { status: 204 }) : Response.json({
      kind: 'opening-preview',
      messages: [{ role: 'assistant', text: 'retry result' }],
    });
  });
  assert.equal(attempts, 2, 'a bodyless race should receive one bounded retry before success');
  assert.deepEqual(preview?.map(row => row.text), ['retry result']);
  console.log('Opening tail: complete turn, append tolerance, rewrite rejection, bounded preview retry, long-turn fallback and orphan rejection passed.');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
