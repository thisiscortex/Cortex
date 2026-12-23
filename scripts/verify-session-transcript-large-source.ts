import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  SESSION_TRANSCRIPT_SOURCE_MAX_BYTES,
  SessionTranscriptWorkerClient,
} from '../lib/session-transcripts/worker-probe';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-session-large-source-'));
const fixture = path.join(root, 'large-source.jsonl');
const sessionId = '00000000-0000-4000-8000-000000000116';
const client = new SessionTranscriptWorkerClient();

try {
  const fd = fs.openSync(fixture, 'w');
  try {
    fs.writeSync(fd, `${JSON.stringify({ type: 'session_meta', payload: { cwd: root, id: sessionId } })}\n`);
    // Create a cheap logical source just above the old 256 MiB ceiling. Each
    // zero-filled ignored record remains below the independent 16 MiB record
    // cap, so the verifier exercises source streaming rather than allocation.
    const headerBytes = fs.fstatSync(fd).size;
    const logicalPaddingBytes = 270 * 1024 * 1024;
    for (let offset = 1024 * 1024; offset <= logicalPaddingBytes; offset += 1024 * 1024) {
      fs.writeSync(fd, Buffer.from('\n'), 0, 1, headerBytes + offset - 1);
    }
    const ignored = Buffer.from(`${JSON.stringify({ type: 'event_msg', payload: { type: 'ignored_large_source_fixture' } })}\n`);
    const message = Buffer.from(`${JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'large source remains pageable' }] } })}\n`);
    const ignoredOffset = headerBytes + logicalPaddingBytes;
    fs.writeSync(fd, ignored, 0, ignored.length, ignoredOffset);
    fs.writeSync(fd, message, 0, message.length, ignoredOffset + ignored.length);
  } finally {
    fs.closeSync(fd);
  }

  assert.equal(SESSION_TRANSCRIPT_SOURCE_MAX_BYTES, 1024 * 1024 * 1024);
  assert(fs.statSync(fixture).size > 256 * 1024 * 1024, 'fixture must exceed the former 256 MiB source ceiling');
  const result = await client.readPage({
    filePath: fixture,
    allowedRoots: [root],
    maxBytes: SESSION_TRANSCRIPT_SOURCE_MAX_BYTES,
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
