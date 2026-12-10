import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MAX_SESSION_TRANSCRIPT_RECORD_BYTES } from './line-reader.mjs';
import { iterateCompleteZstdTranscriptLines } from './zstd-line-reader.mjs';

export class ZstdTranscriptScratchError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/**
 * Stream a compressed rollout into a private plain-JSONL scratch file. This is
 * intentionally worker-owned and ephemeral: the synchronous generated parser
 * can make its two descriptor passes without retaining the decoded archive.
 */
export async function materializeZstdTranscriptScratch(input) {
  const maxDecodedBytes = input?.maxDecodedBytes ?? 70 * 1024 * 1024;
  const maxRecordBytes = input?.maxRecordBytes ?? Math.min(MAX_SESSION_TRANSCRIPT_RECORD_BYTES, maxDecodedBytes);
  if (!input || typeof input.filePath !== 'string' || !path.isAbsolute(input.filePath)
    || !Number.isSafeInteger(maxDecodedBytes) || maxDecodedBytes < 1
    || !Number.isSafeInteger(maxRecordBytes) || maxRecordBytes < 1 || maxRecordBytes > maxDecodedBytes) {
    throw new ZstdTranscriptScratchError('invalid_input', 'The zstd scratch input is invalid.');
  }
  const root = fs.mkdtempSync(path.join(input.tempRoot || os.tmpdir(), 'cortex-zstd-transcript-'));
  const filePath = path.join(root, 'decoded.jsonl');
  let fd = null;
  let decodedBytes = 0;
  let recordCount = 0;
  try {
    fd = fs.openSync(filePath, 'wx', 0o600);
    for await (const record of iterateCompleteZstdTranscriptLines(input.filePath, { maxRecordBytes })) {
      const bytes = Buffer.isBuffer(record.bytes) ? record.bytes : null;
      if (!bytes) throw new ZstdTranscriptScratchError('invalid_decoder', 'The zstd decoder omitted a complete record buffer.');
      const nextBytes = decodedBytes + bytes.length + 1;
      if (nextBytes > maxDecodedBytes) throw new ZstdTranscriptScratchError('decoded_too_large', 'The decoded transcript exceeds the configured byte limit.');
      fs.writeSync(fd, bytes);
      fs.writeSync(fd, Buffer.from('\n'));
      decodedBytes = nextBytes;
      recordCount += 1;
    }
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = null;
    return Object.freeze({
      root: fs.realpathSync(root),
      filePath: fs.realpathSync(filePath),
      decodedBytes,
      recordCount,
    });
  } catch (error) {
    if (fd !== null) fs.closeSync(fd);
    fs.rmSync(root, { recursive: true, force: true });
    throw error;
  }
}

export function removeZstdTranscriptScratch(root) {
  if (typeof root !== 'string' || !path.isAbsolute(root) || path.basename(root).startsWith('cortex-zstd-transcript-') === false) {
    throw new ZstdTranscriptScratchError('invalid_input', 'The zstd scratch root is invalid.');
  }
  fs.rmSync(root, { recursive: true, force: true });
}
