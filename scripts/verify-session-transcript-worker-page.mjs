import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { MAX_SESSION_TRANSCRIPT_RECORD_BYTES } from './session-transcripts/line-reader.mjs';

const REPRESENTATIVE_RECORD_BYTES = 8_665_802;

function multiImageToolOutputRecord(targetBytes) {
  const imageCount = 6;
  const record = {
    type: 'event_msg',
    payload: {
      type: 'custom_tool_call_output',
      output: Array.from({ length: imageCount }, (_, index) => ({
        type: 'input_image',
        image_url: `data:image/png;base64,fixture-${index}:`,
      })),
    },
  };
  const baseBytes = Buffer.byteLength(JSON.stringify(record));
  const fillBytes = targetBytes - baseBytes;
  assert(fillBytes >= 0, 'target record size must fit JSON envelope');
  for (let index = 0, remaining = fillBytes; index < imageCount; index += 1) {
    const part = Math.floor(remaining / (imageCount - index));
    record.payload.output[index].image_url += 'A'.repeat(part);
    remaining -= part;
  }
  const line = JSON.stringify(record);
  assert.equal(Buffer.byteLength(line), targetBytes);
  return line;
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-session-worker-page-'));
const fixture = path.join(root, 'fixture.jsonl');
const lines = [
  JSON.stringify({ type: 'response_item', payload: { id: 'user-page', role: 'user', content: 'page user' } }),
  JSON.stringify({ type: 'response_item', payload: { id: 'tool-page', role: 'assistant', type: 'custom_tool_call', name: 'page_tool', input: { value: 1 }, turn_id: 'turn-page' } }),
  JSON.stringify({ type: 'event_msg', payload: { type: 'mcp_tool_call_end', event_id: 'mcp-page', turn_id: 'turn-page', result: { Ok: { content: [{ type: 'text', text: 'ui' }] } } } }),
  multiImageToolOutputRecord(REPRESENTATIVE_RECORD_BYTES),
  JSON.stringify({ type: 'response_item', payload: { id: 'assistant-page', role: 'assistant', content: 'page assistant', turn_id: 'turn-page' } }),
];

try {
  fs.writeFileSync(fixture, `${lines.join('\n')}\n`);
  const realRoot = fs.realpathSync(root);
  const rootStat = fs.statSync(realRoot, { bigint: true });
  const realFile = fs.realpathSync(fixture);
  const stat = fs.statSync(realFile);
  const identity = fs.statSync(realFile, { bigint: true });
  const parserArtifact = path.join(process.cwd(), 'scripts', 'session-transcripts', 'generated', 'codex-parser.mjs');
  const parserArtifactSha256 = crypto.createHash('sha256').update(fs.readFileSync(parserArtifact)).digest('hex');
  const result = await new Promise((resolve, reject) => {
    const worker = new Worker(path.join(process.cwd(), 'scripts', 'session-transcripts', 'worker.mjs'));
    const timer = setTimeout(() => {
      void worker.terminate();
      reject(new Error('Page worker timed out.'));
    }, 15_000);
    worker.once('error', reject);
    worker.on('message', (message) => {
      if (message?.type === 'ready') {
        worker.postMessage({
          protocolVersion: 6,
          type: 'read_page',
          jobId: 'page-fixture',
          attempt: 0,
          maxBytes: MAX_SESSION_TRANSCRIPT_RECORD_BYTES + 1024 * 1024,
          parserArtifactSha256,
          capability: {
            root: { realPath: realRoot, dev: rootStat.dev.toString(), ino: rootStat.ino.toString() },
            file: { realPath: realFile, dev: identity.dev.toString(), ino: identity.ino.toString(), size: stat.size, mtimeMs: stat.mtimeMs, ctimeMs: stat.ctimeMs, revision: `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}` },
          },
          page: { provider: 'codex', homeIdentity: 'fixture-home', sessionId: 'page-session', start: 0, limit: 4, direction: 'forward', maxResponseBytes: 2 * 1024 * 1024 },
        });
        return;
      }
      clearTimeout(timer);
      void worker.terminate().then(() => resolve(message), reject);
    });
  });
  assert.equal(result?.type, 'page_result');
  assert.equal(result?.page?.items?.length, 3);
  assert.equal(result?.page?.totalItems, 4);
  assert.equal(result?.page?.operations?.length, 1);
  assert.equal(result?.page?.operations?.[0]?.hostFact?.type, 'mcp_ui');
  assert.deepEqual(result?.page?.operations?.[0]?.hostFact?.content, [{ type: 'text', text: 'ui' }]);
  assert.equal(result?.page?.fragments?.length, 0);
  assert.deepEqual(
    result?.page?.items?.[2]?.fragmentedFields,
    Array.from({ length: 6 }, (_, fieldIndex) => ({ field: 'image_url', fieldIndex })),
    'the large tool output must retain six bounded image fields without inlining them into the first page',
  );
  assert.equal(result?.page?.direction, 'forward');
  assert(result?.page?.totalEntries > 4, 'the worker must retain bounded fragment entries for the six image fields');
  assert.equal(result?.page?.nextStart, 4);
  // A cold read is a full parse. The pass count is one by default and two only
  // when the full-parser oracle is enabled, so assert the mode, not the count.
  assert.equal(result?.metrics?.parseMode, 'full');
  assert.equal(result?.metrics?.lineBytes, REPRESENTATIVE_RECORD_BYTES, 'the worker must accept the representative multi-image record intact');
  assert.equal(result?.sourcePasses, process.env.CORTEX_TRANSCRIPT_PARSER_ORACLE === '1' ? 2 : 1);
  assert.equal(result?.cacheState, 'miss');
  assert.deepEqual(result?.source?.openTurnIds, [], 'the worker exposes bounded persisted open-turn identities, never host liveness decisions');
  assert(Buffer.byteLength(JSON.stringify(result), 'utf8') <= 2 * 1024 * 1024);
  console.log('Session transcript worker page verification passed.');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
