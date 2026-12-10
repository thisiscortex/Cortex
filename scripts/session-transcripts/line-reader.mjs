import fs from 'node:fs';

export const MAX_SESSION_TRANSCRIPT_RECORD_BYTES = 16 * 1024 * 1024;

export class TranscriptLineReaderError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/**
 * Lazily yields complete decoded records. The generator's return value is the
 * scan accounting object; callers needing callbacks can use the wrapper below.
 */
export function* iterateCompleteTranscriptLines(fd, {
  // Transcript records average several KiB and can reach hundreds of KiB, so a
  // 64 KiB window made one syscall per 64 KiB and split large records across
  // many chunks. Both `onChunk` consumers (whole-file hashing and append-tail
  // tracking) are chunk-size agnostic.
  chunkBytes = 1024 * 1024,
  maxRecordBytes = MAX_SESSION_TRANSCRIPT_RECORD_BYTES,
  startByte = 0,
  recordOrdinalBase = 0,
  onChunk,
} = {}) {
  if (!Number.isSafeInteger(chunkBytes) || chunkBytes < 1 || !Number.isSafeInteger(maxRecordBytes) || maxRecordBytes < 1
    || !Number.isSafeInteger(startByte) || startByte < 0 || !Number.isSafeInteger(recordOrdinalBase) || recordOrdinalBase < 0) {
    throw new TranscriptLineReaderError('invalid_reader', 'Transcript line reader limits are invalid.');
  }
  const buffer = Buffer.allocUnsafe(chunkBytes);
  let offset = startByte;
  let bytesRead = 0;
  // A record spanning chunks is collected as parts and joined once. Growing a
  // single pending buffer re-copied everything already held for each new chunk.
  let pendingParts = [];
  let pendingBytes = 0;
  let pendingStart = startByte;
  let lineCount = 0;

  const record = (bytes, start, end) => {
    if (bytes.length > maxRecordBytes) throw new TranscriptLineReaderError('record_too_large', 'A transcript record exceeds the configured byte limit.');
    let line = bytes.toString('utf8');
    if (line.endsWith('\r')) line = line.slice(0, -1);
    const recordOrdinal = recordOrdinalBase + lineCount;
    lineCount += 1;
    return { line, startByte: start, endByte: end, recordOrdinal };
  };

  for (;;) {
    const read = fs.readSync(fd, buffer, 0, buffer.length, offset);
    if (read === 0) break;
    bytesRead += read;
    const chunk = buffer.subarray(0, read);
    onChunk?.(chunk, offset);
    let cursor = 0;
    for (;;) {
      const newline = chunk.indexOf(0x0a, cursor);
      if (newline < 0) break;
      const head = chunk.subarray(cursor, newline);
      const start = pendingBytes ? pendingStart : offset + cursor;
      let bytes;
      if (pendingBytes) {
        pendingParts.push(head);
        bytes = Buffer.concat(pendingParts, pendingBytes + head.length);
        pendingParts = [];
        pendingBytes = 0;
      } else {
        bytes = head;
      }
      cursor = newline + 1;
      yield record(bytes, start, offset + newline + 1);
    }
    const tail = chunk.subarray(cursor);
    if (tail.length) {
      if (!pendingBytes) pendingStart = offset + cursor;
      if (pendingBytes + tail.length > maxRecordBytes) throw new TranscriptLineReaderError('record_too_large', 'A transcript record exceeds the configured byte limit.');
      // The read buffer is reused, so a carried part must be copied out.
      pendingParts.push(Buffer.from(tail));
      pendingBytes += tail.length;
    }
    offset += read;
  }
  return { bytesRead, completeLineCount: lineCount, trailingBytes: pendingBytes };
}

/**
 * Reads only newline-terminated UTF-8 records from an already-open descriptor.
 * A partial final record is intentionally not emitted. Byte offsets include the
 * terminating LF and are measured from the descriptor's beginning.
 */
export function readCompleteTranscriptLines(fd, {
  chunkBytes = 64 * 1024,
  maxRecordBytes = MAX_SESSION_TRANSCRIPT_RECORD_BYTES,
  startByte = 0,
  recordOrdinalBase = 0,
  onChunk,
  onLine,
} = {}) {
  let bytesRead = 0;
  let lineCount = 0;
  const iterator = iterateCompleteTranscriptLines(fd, { chunkBytes, maxRecordBytes, startByte, recordOrdinalBase, onChunk });
  let next = iterator.next();
  while (!next.done) {
    onLine?.(next.value.line, {
      startByte: next.value.startByte,
      endByte: next.value.endByte,
      recordOrdinal: next.value.recordOrdinal,
    });
    lineCount += 1;
    next = iterator.next();
  }
  bytesRead = next.value.bytesRead;
  return { bytesRead, completeLineCount: lineCount, trailingBytes: next.value.trailingBytes };
}
