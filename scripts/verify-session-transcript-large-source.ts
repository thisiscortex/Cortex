import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SessionTranscriptWorkerClient } from '../lib/session-transcripts/worker-probe';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-session-large-source-'));
const fixture = path.join(root, 'large-source.jsonl');
const sessionId = '00000000-0000-4000-8000-000000000116';
const client = new SessionTranscriptWorkerClient();

try {
  const fd = fs.openSync(fixture, 'w');
  try {
    fs.writeSync(fd, `${JSON.stringify({ type: 'session_meta', payload: { cwd: root, id: sessionId } })}\n`);
    const padding = 'x'.repeat(64 * 1024);
    for (let index = 0; index < 1_130; index += 1) {
      fs.writeSync(fd, `${JSON.stringify({ type: 'event_msg', payload: { type: 'ignored_large_source_fixture', index, padding } })}\n`);
    }
    fs.writeSync(fd, `${JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'large source remains pageable' }] } })}\n`);
  } finally {
    fs.closeSync(fd);
  }

  assert(fs.statSync(fixture).size > 70 * 1024 * 1024, 'fixture must exceed the former 70 MiB source ceiling');
  const result = await client.readPage({
    filePath: fixture,
    allowedRoots: [root],
    maxBytes: 256 * 1024 * 1024,
    timeoutMs: 30_000,
    page: {
      provider: 'codex',
      homeIdentity: 'large-source-fixture',
      sessionId,
      limit: 200,
      direction: 'backward',
    },
  });
  assert.equal(result.type, 'page_result');
  const lastItem = result.page.items.at(-1) as { readonly message?: { readonly text?: string } } | undefined;
  assert.equal(lastItem?.message?.text, 'large source remains pageable');
  assert(result.metrics.normalizedBytes < result.sourceBytesRead, 'verbose ignored source data should not inflate normalized state');
  console.log('Large session transcript source verification passed.');
} finally {
  await client.close();
  fs.rmSync(root, { recursive: true, force: true });
}
