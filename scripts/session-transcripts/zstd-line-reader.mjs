import fs from 'node:fs';
import * as zlib from 'node:zlib';
import { MAX_SESSION_TRANSCRIPT_RECORD_BYTES } from './line-reader.mjs';

export class ZstdTranscriptReaderError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/**
 * Asynchronously yields complete decoded JSONL records from a zstd archive.
 * Offsets describe decompressed bytes and partial final records are withheld,
 * matching the plain descriptor reader's record contract.
 */
export async function* iterateCompleteZstdTranscriptLines(filePath, { maxRecordBytes = MAX_SESSION_TRANSCRIPT_RECORD_BYTES } = {}) {
  if (!Number.isSafeInteger(maxRecordBytes) || maxRecordBytes < 1) {
    throw new ZstdTranscriptReaderError('invalid_reader', 'Transcript zstd reader limits are invalid.');
  }
  const createZstdDecompress = zlib.createZstdDecompress;
  if (typeof createZstdDecompress !== 'function') {
    throw new ZstdTranscriptReaderError('zstd_unavailable', 'This Node runtime does not provide native zstd decompression.');
  }
  const source = fs.createReadStream(filePath, { highWaterMark: 64 * 1024 });
  const decoder = createZstdDecompress();
  source.pipe(decoder);
  let pending = Buffer.alloc(0);
  let pendingStart = 0;
  let offset = 0;
  let recordOrdinal = 0;
  try {
    for await (const chunk of decoder) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      let cursor = 0;
      for (;;) {
        const newline = bytes.indexOf(0x0a, cursor);
        if (newline < 0) break;
        const head = bytes.subarray(cursor, newline);
        const startByte = pending.length ? pendingStart : offset + cursor;
        const record = pending.length ? Buffer.concat([pending, head]) : head;
        if (record.length > maxRecordBytes) {
          throw new ZstdTranscriptReaderError('record_too_large', 'A decompressed transcript record exceeds the configured byte limit.');
        }
        pending = Buffer.alloc(0);
        cursor = newline + 1;
        let line = record.toString('utf8');
        if (line.endsWith('\r')) line = line.slice(0, -1);
        // Keep the exact decoded record bytes for a later worker-owned scratch
        // writer. `line` deliberately remains CR-normalized for the parser.
        yield { line, bytes: record, startByte, endByte: offset + newline + 1, recordOrdinal };
        recordOrdinal += 1;
      }
      const tail = bytes.subarray(cursor);
      if (tail.length) {
        if (!pending.length) pendingStart = offset + cursor;
        if (pending.length + tail.length > maxRecordBytes) {
          throw new ZstdTranscriptReaderError('record_too_large', 'A decompressed transcript record exceeds the configured byte limit.');
        }
        pending = pending.length ? Buffer.concat([pending, tail]) : Buffer.from(tail);
      }
      offset += bytes.length;
    }
  } finally {
    source.destroy();
    decoder.destroy();
  }
}
