import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SessionTranscriptWorkerClient } from '../lib/session-transcripts/worker-probe.ts';
import { MAX_SESSION_TRANSCRIPT_RECORD_BYTES } from './session-transcripts/line-reader.mjs';
import { materializeZstdTranscriptScratch, removeZstdTranscriptScratch, ZstdTranscriptScratchError } from './session-transcripts/zstd-scratch.mjs';

const REPRESENTATIVE_RECORD_BYTES = 8_665_802;

function multiImageToolOutputRecord(targetBytes) {
  assert(targetBytes < MAX_SESSION_TRANSCRIPT_RECORD_BYTES);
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
  const fillBytes = targetBytes - Buffer.byteLength(JSON.stringify(record));
  assert(fillBytes >= 0);
  for (let index = 0, remaining = fillBytes; index < imageCount; index += 1) {
    const part = Math.floor(remaining / (imageCount - index));
    record.payload.output[index].image_url += 'A'.repeat(part);
    remaining -= part;
  }
  const line = JSON.stringify(record);
  assert.equal(Buffer.byteLength(line), targetBytes);
  return line;
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-zstd-scratch-test-'));
try {
  const source = path.join(root, 'fixture.jsonl');
  const compressed = `${source}.zst`;
  const complete = 'ascii\r\nfrançais\nlast\n';
  fs.writeFileSync(source, `${complete}partial`);
  execFileSync('zstd', ['-q', '--force', source, '-o', compressed]);
  const scratch = await materializeZstdTranscriptScratch({ filePath: compressed, tempRoot: root, maxDecodedBytes: 1024 });
  assert.equal(fs.statSync(scratch.root).mode & 0o777, 0o700);
  assert.equal(fs.statSync(scratch.filePath).mode & 0o777, 0o600);
  assert.equal(fs.readFileSync(scratch.filePath, 'utf8'), complete);
  assert.deepEqual({ decodedBytes: scratch.decodedBytes, recordCount: scratch.recordCount }, { decodedBytes: Buffer.byteLength(complete), recordCount: 3 });
  removeZstdTranscriptScratch(scratch.root);
  assert.equal(fs.existsSync(scratch.root), false);
  await assert.rejects(
    () => materializeZstdTranscriptScratch({ filePath: compressed, tempRoot: root, maxDecodedBytes: 16 }),
    (error) => error instanceof ZstdTranscriptScratchError && error.code === 'decoded_too_large',
  );

  const largeSource = path.join(root, 'large.jsonl');
  const largeCompressed = `${largeSource}.zst`;
  const largeLine = multiImageToolOutputRecord(REPRESENTATIVE_RECORD_BYTES);
  fs.writeFileSync(largeSource, `${largeLine}\n`);
  execFileSync('zstd', ['-q', '--force', largeSource, '-o', largeCompressed]);
  const largeScratch = await materializeZstdTranscriptScratch({
    filePath: largeCompressed,
    tempRoot: root,
    maxDecodedBytes: MAX_SESSION_TRANSCRIPT_RECORD_BYTES + 1,
  });
  assert.equal(largeScratch.decodedBytes, REPRESENTATIVE_RECORD_BYTES + 1);
  assert.equal(largeScratch.recordCount, 1);
  assert.equal(fs.statSync(largeScratch.filePath).size, REPRESENTATIVE_RECORD_BYTES + 1);
  removeZstdTranscriptScratch(largeScratch.root);

  const client = new SessionTranscriptWorkerClient();
  try {
    const page = await client.readPage({
      filePath: largeCompressed,
      allowedRoots: [root],
      maxBytes: 70 * 1024 * 1024,
      page: {
        provider: 'codex',
        homeIdentity: 'zstd-fixture-home',
        sessionId: 'zstd-large-record',
        start: 0,
        limit: 4,
        direction: 'forward',
        maxResponseBytes: 2 * 1024 * 1024,
      },
    });
    assert.equal(page.type, 'page_result');
    assert.equal(page.metrics.lineBytes, REPRESENTATIVE_RECORD_BYTES);
    assert.equal(page.page.totalItems, 1);
    assert.deepEqual(
      page.page.items[0]?.fragmentedFields,
      Array.from({ length: 6 }, (_, fieldIndex) => ({ field: 'image_url', fieldIndex })),
    );
    assert(Buffer.byteLength(JSON.stringify(page)) <= 2 * 1024 * 1024);
  } finally {
    await client.close();
  }
  console.log('Session transcript zstd scratch verification passed.');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
