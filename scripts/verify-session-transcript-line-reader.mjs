import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  iterateCompleteTranscriptLines,
  MAX_SESSION_TRANSCRIPT_RECORD_BYTES,
  readCompleteTranscriptLines,
  TranscriptLineReaderError,
} from './session-transcripts/line-reader.mjs';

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

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-line-reader-'));
try {
  const file = path.join(root, 'fixture.jsonl');
  const expected = ['ascii', 'français', 'last'];
  fs.writeFileSync(file, `${expected[0]}\r\n${expected[1]}\n${expected[2]}\npartial`);
  for (let chunkBytes = 1; chunkBytes <= Buffer.byteLength('français') + 2; chunkBytes += 1) {
    const fd = fs.openSync(file, 'r');
    try {
      const lines = [];
      const offsets = [];
      const scan = readCompleteTranscriptLines(fd, {
        chunkBytes,
        onLine: (line, range) => { lines.push(line); offsets.push(range); },
      });
      assert.deepEqual(lines, expected, `chunk ${chunkBytes}`);
      assert.equal(scan.completeLineCount, expected.length);
      assert.equal(scan.trailingBytes, Buffer.byteLength('partial'));
      assert.equal(offsets[0]?.startByte, 0);
      assert.equal(offsets.at(-1)?.endByte, Buffer.byteLength('ascii\r\nfrançais\nlast\n'));
      assert.deepEqual(offsets.map((range) => range.recordOrdinal), [0, 1, 2]);
    } finally { fs.closeSync(fd); }
  }
  const generatorFd = fs.openSync(file, 'r');
  try {
    const iterator = iterateCompleteTranscriptLines(generatorFd, { chunkBytes: 2 });
    const streamed = [];
    let next = iterator.next();
    while (!next.done) { streamed.push(next.value); next = iterator.next(); }
    assert.deepEqual(streamed.map((entry) => entry.line), expected);
    assert.deepEqual(streamed.map((entry) => entry.recordOrdinal), [0, 1, 2]);
    assert.equal(next.value.trailingBytes, Buffer.byteLength('partial'));
  } finally { fs.closeSync(generatorFd); }
  const offsetFd = fs.openSync(file, 'r');
  try {
    const firstRecordBytes = Buffer.byteLength('ascii\r\n');
    const iterator = iterateCompleteTranscriptLines(offsetFd, {
      chunkBytes: 3,
      startByte: firstRecordBytes,
      recordOrdinalBase: 1,
    });
    const streamed = [];
    let next = iterator.next();
    while (!next.done) { streamed.push(next.value); next = iterator.next(); }
    assert.deepEqual(streamed.map((entry) => entry.line), expected.slice(1));
    assert.deepEqual(streamed.map((entry) => entry.recordOrdinal), [1, 2]);
    assert.equal(streamed[0]?.startByte, firstRecordBytes);
    assert.equal(next.value.bytesRead, fs.statSync(file).size - firstRecordBytes);
    assert.equal(next.value.trailingBytes, Buffer.byteLength('partial'));
  } finally { fs.closeSync(offsetFd); }
  const giant = path.join(root, 'giant.jsonl');
  fs.writeFileSync(giant, `${'x'.repeat(32)}\n`);
  const fd = fs.openSync(giant, 'r');
  try {
    assert.throws(() => readCompleteTranscriptLines(fd, { maxRecordBytes: 8 }), (error) => error instanceof TranscriptLineReaderError && error.code === 'record_too_large');
  } finally { fs.closeSync(fd); }

  const boundary = path.join(root, 'large-record.jsonl');
  const readBoundary = (recordBytes) => {
    fs.writeFileSync(boundary, `${multiImageToolOutputRecord(recordBytes)}\n`);
    const boundaryFd = fs.openSync(boundary, 'r');
    try {
      const lines = [];
      const scan = readCompleteTranscriptLines(boundaryFd, { onLine: line => lines.push(line) });
      assert.equal(scan.completeLineCount, 1);
      assert.equal(Buffer.byteLength(lines[0]), recordBytes);
    } finally { fs.closeSync(boundaryFd); }
  };
  readBoundary(REPRESENTATIVE_RECORD_BYTES);
  readBoundary(MAX_SESSION_TRANSCRIPT_RECORD_BYTES);
  fs.writeFileSync(boundary, `${multiImageToolOutputRecord(MAX_SESSION_TRANSCRIPT_RECORD_BYTES + 1)}\n`);
  const overLimitFd = fs.openSync(boundary, 'r');
  try {
    assert.throws(
      () => readCompleteTranscriptLines(overLimitFd),
      error => error instanceof TranscriptLineReaderError && error.code === 'record_too_large',
    );
  } finally { fs.closeSync(overLimitFd); }
  console.log('Session transcript line reader verification passed.');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
