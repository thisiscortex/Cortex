import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MAX_SESSION_TRANSCRIPT_RECORD_BYTES } from './session-transcripts/line-reader.mjs';
import { iterateCompleteZstdTranscriptLines, ZstdTranscriptReaderError } from './session-transcripts/zstd-line-reader.mjs';

const REPRESENTATIVE_RECORD_BYTES = 8_665_802;

function multiImageToolOutputRecord(targetBytes) {
  const imageCount = 6;
  const record = {
    type: 'response_item',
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

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-zstd-line-reader-'));
try {
  const plain = path.join(root, 'fixture.jsonl');
  const compressed = `${plain}.zst`;
  fs.writeFileSync(plain, 'ascii\r\nfrançais\nlast\npartial');
  execFileSync('zstd', ['-q', '--force', plain, '-o', compressed]);
  const records = [];
  for await (const record of iterateCompleteZstdTranscriptLines(compressed, { maxRecordBytes: 1024 })) records.push(record);
  assert.deepEqual(records.map((record) => record.line), ['ascii', 'français', 'last']);
  assert.deepEqual(records.map((record) => record.recordOrdinal), [0, 1, 2]);
  assert.equal(records.at(-1)?.endByte, Buffer.byteLength('ascii\r\nfrançais\nlast\n'));
  await assert.rejects(
    async () => { for await (const _ of iterateCompleteZstdTranscriptLines(compressed, { maxRecordBytes: 2 })) { /* drain */ } },
    (error) => error instanceof ZstdTranscriptReaderError && error.code === 'record_too_large',
  );

  const boundaryPlain = path.join(root, 'large-record.jsonl');
  const boundaryCompressed = `${boundaryPlain}.zst`;
  const readBoundary = async (recordBytes) => {
    fs.writeFileSync(boundaryPlain, `${multiImageToolOutputRecord(recordBytes)}\n`);
    execFileSync('zstd', ['-q', '--force', boundaryPlain, '-o', boundaryCompressed]);
    const decoded = [];
    for await (const record of iterateCompleteZstdTranscriptLines(boundaryCompressed)) decoded.push(record);
    assert.equal(decoded.length, 1);
    assert.equal(Buffer.byteLength(decoded[0].line), recordBytes);
  };
  await readBoundary(REPRESENTATIVE_RECORD_BYTES);
  await readBoundary(MAX_SESSION_TRANSCRIPT_RECORD_BYTES);
  fs.writeFileSync(boundaryPlain, `${multiImageToolOutputRecord(MAX_SESSION_TRANSCRIPT_RECORD_BYTES + 1)}\n`);
  execFileSync('zstd', ['-q', '--force', boundaryPlain, '-o', boundaryCompressed]);
  await assert.rejects(
    async () => { for await (const _ of iterateCompleteZstdTranscriptLines(boundaryCompressed)) { /* drain */ } },
    error => error instanceof ZstdTranscriptReaderError && error.code === 'record_too_large',
  );
  console.log('Session transcript zstd line reader verification passed.');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
