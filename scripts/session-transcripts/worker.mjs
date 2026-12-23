import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parentPort, workerData } from 'node:worker_threads';
import {
  advanceCodexIncrementalTranscriptState,
  cloneCodexIncrementalTranscriptState,
  createCodexIncrementalTranscriptState,
  normalizeCodexTranscriptRecordSource,
  snapshotCodexIncrementalTranscriptState,
} from './generated/codex-parser.mjs';
import { buildSessionTranscriptPage, generationFor, readSessionTranscriptPageFieldFact } from './generated/page-contract.mjs';
import {
  iterateCompleteTranscriptLines,
  MAX_SESSION_TRANSCRIPT_RECORD_BYTES,
  readCompleteTranscriptLines,
  TranscriptLineReaderError,
} from './line-reader.mjs';
import { materializeZstdTranscriptScratch, removeZstdTranscriptScratch } from './zstd-scratch.mjs';

const PROTOCOL_VERSION = 6;
const PARSER_ARTIFACT_PATH = fileURLToPath(new URL('./generated/codex-parser.mjs', import.meta.url));
const PARSER_ARTIFACT_SHA256 = crypto.createHash('sha256').update(fs.readFileSync(PARSER_ARTIFACT_PATH)).digest('hex');
// Keep enough normalized state for screenshot/tool-heavy long-running sessions.
// Raw source bytes are streamed and page responses remain independently bounded.
const MAX_PARSED_CACHE_BYTES = 512 * 1024 * 1024;
const MAX_DECODED_ZSTD_BYTES = 70 * 1024 * 1024;
const parsedCache = new Map();
let parsedCacheBytes = 0;
let parserInvocationCount = 0;
let incrementalAppendCount = 0;
let fullParseCount = 0;
const fullFallbackCounts = {
  initial: 0,
  rewrite: 0,
  truncation: 0,
  rotation: 0,
  append_guard_mismatch: 0,
  tail_overlap_exceeded: 0,
  compressed: 0,
  incremental_error: 0,
};
// The incremental parser is the production source of truth: the full parser is
// only kept as an oracle to prove the two agree. Running that oracle on a cold
// open parses the transcript twice and walks the normalized tree five more
// times to hash and account both results. Verifiers set this; the app does not.
const PARSER_ORACLE_ENABLED = process.env.CORTEX_TRANSCRIPT_PARSER_ORACLE === '1';

const APPEND_GUARD_FIXED_BYTES = 4 * 1024;
const APPEND_GUARD_TAIL_BYTES = 120 * 1024;
const MAX_APPEND_OVERLAP_BYTES = 128 * 1024;

if (!parentPort) throw new Error('The session transcript worker requires a parent port.');

class WorkerInputError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function fileRevision(stat) {
  return `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;
}

function isPathWithin(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}

function sendError(jobId, attempt, code, message) {
  const safe = String(message || 'The transcript worker failed.').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ').slice(0, 2048);
  parentPort.postMessage({ protocolVersion: PROTOCOL_VERSION, type: 'error', jobId, attempt, code, message: safe || 'The transcript worker failed.' });
}

function wait(milliseconds) {
  if (!Number.isSafeInteger(milliseconds) || milliseconds <= 0) return;
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds);
}

function validFileIdentity(value) {
  return typeof value === 'string' && /^(0|[1-9][0-9]{0,19})$/.test(value)
    && BigInt(value) <= 0xffffffffffffffffn;
}

function sameFileIdentity(stat, capability) {
  return stat.dev.toString() === capability.dev && stat.ino.toString() === capability.ino;
}

function validCapability(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const root = value.root;
  const file = value.file;
  return root && typeof root === 'object' && !Array.isArray(root)
    && typeof root.realPath === 'string' && validFileIdentity(root.dev) && validFileIdentity(root.ino)
    && file && typeof file === 'object' && !Array.isArray(file)
    && typeof file.realPath === 'string'
    && validFileIdentity(file.dev) && validFileIdentity(file.ino)
    && Number.isSafeInteger(file.size) && file.size >= 0
    && Number.isFinite(file.mtimeMs) && Number.isFinite(file.ctimeMs)
    && typeof file.revision === 'string' && file.revision.length > 0 && file.revision.length <= 256;
}

function validBarrier(value) {
  return value === undefined || (typeof SharedArrayBuffer === 'function'
    && value instanceof SharedArrayBuffer && value.byteLength === Int32Array.BYTES_PER_ELEMENT);
}

function validTestOnly(value) {
  if (value === undefined) return true;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const allowed = new Set([
    'simulateCrash',
    'simulateDelayMs',
    'duringFirstPassBarrier',
    'betweenPassesBarrier',
    'duringSecondPassBarrier',
    'beforeResultBarrier',
  ]);
  if (Object.keys(value).some((key) => !allowed.has(key))) return false;
  return (value.simulateCrash === undefined || typeof value.simulateCrash === 'boolean')
    && (value.simulateDelayMs === undefined || (Number.isSafeInteger(value.simulateDelayMs) && value.simulateDelayMs >= 0 && value.simulateDelayMs <= 30_000))
    && validBarrier(value.duringFirstPassBarrier)
    && validBarrier(value.betweenPassesBarrier)
    && validBarrier(value.duringSecondPassBarrier)
    && validBarrier(value.beforeResultBarrier);
}

function validRequest(value) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && value.protocolVersion === PROTOCOL_VERSION && (value.type === 'read' || value.type === 'parse_digest' || value.type === 'read_page' || value.type === 'read_page_field')
    && typeof value.jobId === 'string' && value.jobId.length > 0 && value.jobId.length <= 128
    && Number.isSafeInteger(value.attempt) && value.attempt >= 0
    && Number.isSafeInteger(value.maxBytes) && value.maxBytes > 0
    && validCapability(value.capability)
    && validTestOnly(value.testOnly)
    && (value.type === 'read' || value.parserArtifactSha256 === PARSER_ARTIFACT_SHA256)
    && ((value.type !== 'read_page' && value.type !== 'read_page_field') || validPageRequest(value.page))
    && (value.type !== 'read_page_field' || validFieldRequest(value.field));
}

function validFieldRequest(value) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && typeof value.itemId === 'string' && value.itemId.length > 0 && value.itemId.length <= 256
    && (value.field === 'text' || value.field === 'image_url');
}

function validPageRequest(value) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Number.isSafeInteger(value.start) && value.start >= 0
    && Number.isSafeInteger(value.limit) && value.limit >= 1 && value.limit <= 500
    && Number.isSafeInteger(value.maxResponseBytes) && value.maxResponseBytes >= 1 && value.maxResponseBytes <= 2 * 1024 * 1024
    && (value.direction === 'forward' || value.direction === 'backward')
    && ['codex', 'meta', 'local'].includes(value.provider)
    && [value.homeIdentity, value.sessionId].every((entry) => typeof entry === 'string' && entry.length > 0 && entry.length <= 512);
}

function rootAndFileForCapability(capability, maxBytes) {
  const rootLeaf = fs.lstatSync(capability.root.realPath);
  if (!rootLeaf.isDirectory() || rootLeaf.isSymbolicLink()) throw new WorkerInputError('file_changed', 'The approved transcript root changed.');
  const rootPath = fs.realpathSync(capability.root.realPath);
  const rootStat = fs.statSync(rootPath, { bigint: true });
  if (rootPath !== capability.root.realPath || !sameFileIdentity(rootStat, capability.root)) {
    throw new WorkerInputError('file_changed', 'The approved transcript root changed.');
  }

  const filePath = fs.realpathSync(capability.file.realPath);
  if (filePath !== capability.file.realPath || !isPathWithin(rootPath, filePath)) {
    throw new WorkerInputError('file_changed', 'The transcript input moved outside its approved root.');
  }
  const leaf = fs.lstatSync(filePath);
  if (!leaf.isFile() || leaf.isSymbolicLink()) throw new WorkerInputError('file_changed', 'The transcript input is no longer a regular file.');
  const stat = fs.statSync(filePath);
  const identity = fs.statSync(filePath, { bigint: true });
  if (!sameFileIdentity(identity, capability.file)
    || stat.size !== capability.file.size || stat.mtimeMs !== capability.file.mtimeMs
    || stat.ctimeMs !== capability.file.ctimeMs || fileRevision(stat) !== capability.file.revision
    || stat.size > maxBytes) {
    throw new WorkerInputError('file_changed', 'The transcript input changed before it could be read.');
  }
  return { rootPath, filePath, stat };
}

function readMetadata(request) {
  const { filePath, stat } = rootAndFileForCapability(request.capability, request.maxBytes);
  const fd = fs.openSync(filePath, 'r');
  try {
    const opened = assertDescriptorUnchanged(fd, request.capability.file, stat.size, 'The transcript input changed while it was opened.');
    const hash = crypto.createHash('sha256');
    let lineCount = 0;
    const scan = readCompleteTranscriptLines(fd, {
      maxRecordBytes: Math.min(request.maxBytes, MAX_SESSION_TRANSCRIPT_RECORD_BYTES),
      onChunk: (chunk) => hash.update(chunk),
      onLine: () => { lineCount += 1; },
    });
    const finalStat = assertDescriptorUnchanged(fd, request.capability.file, opened.size, 'The transcript input changed during the read.');
    return { bytes: scan.bytesRead, sha256: hash.digest('hex'), lineCount, fileRevision: fileRevision(finalStat) };
  } finally {
    fs.closeSync(fd);
  }
}

function assertDescriptorUnchanged(fd, capability, expectedSize, message) {
  const current = fs.fstatSync(fd);
  const identity = fs.fstatSync(fd, { bigint: true });
  if (!current.isFile() || !sameFileIdentity(identity, capability)
    || fileRevision(current) !== capability.revision || current.size !== expectedSize) {
    throw new WorkerInputError('file_changed', message);
  }
  return current;
}

function waitForTestBarrier(barrier, label) {
  if (!barrier) return;
  const view = new Int32Array(barrier);
  Atomics.store(view, 0, 1);
  Atomics.notify(view, 0);
  if (Atomics.wait(view, 0, 1, 5_000) === 'timed-out' || Atomics.load(view, 0) !== 2) {
    throw new WorkerInputError('read_failed', `The transcript worker ${label} test barrier did not resume.`);
  }
}

function updateCanonicalHash(hash, value) {
  if (value === null) {
    hash.update('null;');
    return;
  }
  if (value === undefined) {
    hash.update('undefined;');
    return;
  }
  if (typeof value === 'boolean') {
    hash.update(value ? 'true;' : 'false;');
    return;
  }
  if (typeof value === 'number') {
    hash.update(`number:${Number.isFinite(value) ? String(value) : 'null'};`);
    return;
  }
  if (typeof value === 'string') {
    hash.update(`string:${Buffer.byteLength(value, 'utf8')}:`);
    hash.update(value, 'utf8');
    return;
  }
  if (Array.isArray(value)) {
    hash.update(`array:${value.length}:[`);
    for (const child of value) updateCanonicalHash(hash, child);
    hash.update(']');
    return;
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value)
      .filter(([, child]) => child !== undefined)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
    hash.update(`object:${entries.length}:{`);
    for (const [key, child] of entries) {
      updateCanonicalHash(hash, key);
      updateCanonicalHash(hash, child);
    }
    hash.update('}');
    return;
  }
  throw new WorkerInputError('read_failed', 'The normalized transcript has an unsupported value.');
}

function normalizedDigest(parsed) {
  const hash = crypto.createHash('sha256');
  updateCanonicalHash(hash, {
    sessionId: parsed.sessionId,
    cwd: parsed.cwd,
    derivedTitle: parsed.derivedTitle,
    messages: parsed.messages,
    contextUsage: parsed.contextUsage,
    activeTurn: parsed.activeTurn,
    openTurnIds: parsed.openTurnIds,
    project: parsed.project,
  });
  return hash.digest('hex');
}

function normalizedAccountedBytes(parsed) {
  let bytes = 0;
  const count = (value) => {
    if (value === null || value === undefined || typeof value === 'boolean') {
      bytes += 8;
      return;
    }
    if (typeof value === 'number') {
      bytes += 16;
      return;
    }
    if (typeof value === 'string') {
      bytes += Buffer.byteLength(value, 'utf8');
      return;
    }
    if (Array.isArray(value)) {
      bytes += 16;
      for (const child of value) count(child);
      return;
    }
    if (typeof value === 'object') {
      bytes += 24;
      for (const [key, child] of Object.entries(value)) {
        if (child === undefined) continue;
        bytes += Buffer.byteLength(key, 'utf8');
        count(child);
      }
      return;
    }
    throw new WorkerInputError('read_failed', 'The normalized transcript has an unsupported accounting value.');
  };
  count(parsed);
  return bytes;
}

function incrementalStateAccountedBytes(state) {
  let bytes = state.entries.length * 32 + state.operations.length * 48
    + state.emissionOrdinals.size * 24 + state.reasoning.size * 48;
  for (const [key, entries] of state.seen) bytes += Buffer.byteLength(key, 'utf8') + 16 + entries.length * 8;
  for (const [key, value] of state.reasoning) {
    bytes += Buffer.byteLength(key, 'utf8') + value.keptSummaries.length * 8;
  }
  return bytes;
}

function readPositioned(fd, offset, length) {
  if (length <= 0) return Buffer.alloc(0);
  const buffer = Buffer.allocUnsafe(length);
  let readBytes = 0;
  while (readBytes < length) {
    const read = fs.readSync(fd, buffer, readBytes, length - readBytes, offset + readBytes);
    if (read === 0) break;
    readBytes += read;
  }
  return readBytes === length ? buffer : buffer.subarray(0, readBytes);
}

function createAppendGuard(fd, sourceSize) {
  const head = readPositioned(fd, 0, Math.min(APPEND_GUARD_FIXED_BYTES, sourceSize));
  const middleOffset = Math.max(0, Math.min(sourceSize, Math.floor(sourceSize / 2)) - Math.floor(APPEND_GUARD_FIXED_BYTES / 2));
  const middle = readPositioned(fd, middleOffset, Math.min(APPEND_GUARD_FIXED_BYTES, sourceSize - middleOffset));
  const tailOffset = Math.max(0, sourceSize - APPEND_GUARD_TAIL_BYTES);
  const tail = readPositioned(fd, tailOffset, sourceSize - tailOffset);
  return {
    fixed: [{ offset: 0, bytes: head }, { offset: middleOffset, bytes: middle }],
    tail,
    bytesRead: head.length + middle.length + tail.length,
  };
}

function verifyAppendGuard(fd, guard, sourceSize) {
  let bytesRead = 0;
  for (const sample of guard.fixed) {
    const current = readPositioned(fd, sample.offset, sample.bytes.length);
    bytesRead += current.length;
    if (!current.equals(sample.bytes)) return { matches: false, bytesRead };
  }
  const tailOffset = Math.max(0, sourceSize - guard.tail.length);
  const tail = readPositioned(fd, tailOffset, guard.tail.length);
  bytesRead += tail.length;
  return { matches: tail.equals(guard.tail), bytesRead };
}

function advanceAppendGuard(guard, appendedBytes) {
  const tail = Buffer.concat([guard.tail, appendedBytes]);
  return {
    fixed: guard.fixed,
    tail: tail.length <= APPEND_GUARD_TAIL_BYTES ? tail : tail.subarray(tail.length - APPEND_GUARD_TAIL_BYTES),
    bytesRead: 0,
  };
}

function incrementalParityDigest(parsed) {
  const hash = crypto.createHash('sha256');
  updateCanonicalHash(hash, parsed);
  return hash.digest('hex');
}

function parserMetrics({ lineBytes, normalizedBytes, parseMode, fallbackReason, appendBytesRead, guardBytesRead }) {
  const memory = process.memoryUsage();
  return {
    rssBytes: memory.rss,
    heapUsedBytes: memory.heapUsed,
    rawBytes: 0,
    lineBytes,
    normalizedBytes,
    cacheBytes: parsedCacheBytes,
    queueBytes: 0,
    parseMode,
    fallbackReason,
    appendBytesRead,
    guardBytesRead,
    incrementalAppendCount,
    fullParseCount,
    fullFallbackCounts: { ...fullFallbackCounts },
  };
}

function parseCacheKey(request) {
  if (typeof request.cacheKey === 'string') return request.cacheKey;
  const maxRecordBytes = Math.min(request.maxBytes, MAX_SESSION_TRANSCRIPT_RECORD_BYTES);
  const file = request.capability.file;
  return JSON.stringify([file.realPath, file.dev, file.ino, file.revision, PARSER_ARTIFACT_SHA256, maxRecordBytes]);
}

function cachedParseResult(entry) {
  return {
    ...entry.result,
    sourcePasses: 0,
    sourceBytesRead: 0,
    metrics: parserMetrics({
      lineBytes: 0,
      normalizedBytes: entry.result.metrics.normalizedBytes,
      parseMode: 'cache',
      fallbackReason: null,
      appendBytesRead: 0,
      guardBytesRead: 0,
    }),
    cacheState: 'hit',
    cacheBytes: parsedCacheBytes,
    cacheEntryCount: parsedCache.size,
    parserInvocationCount,
  };
}

function rememberParsedTranscript(key, parsed, result, {
  incrementalState,
  source,
  replacementKey = null,
  lineBytes,
  normalizedBytes,
  parseMode,
  fallbackReason,
  appendBytesRead,
  guardBytesRead,
}) {
  const accountedBytes = normalizedBytes + incrementalStateAccountedBytes(incrementalState);
  if (accountedBytes > MAX_PARSED_CACHE_BYTES) {
    throw new WorkerInputError('resource_exhausted', 'The normalized transcript exceeds the worker cache budget.');
  }
  if (replacementKey && parsedCache.has(replacementKey)) {
    const replaced = parsedCache.get(replacementKey);
    parsedCache.delete(replacementKey);
    parsedCacheBytes -= replaced.accountedBytes;
  }
  while (parsedCacheBytes + accountedBytes > MAX_PARSED_CACHE_BYTES && parsedCache.size > 0) {
    const oldestKey = parsedCache.keys().next().value;
    const oldest = parsedCache.get(oldestKey);
    parsedCache.delete(oldestKey);
    parsedCacheBytes -= oldest.accountedBytes;
  }
  parsedCacheBytes += accountedBytes;
  const cachedResult = {
    ...result,
    metrics: parserMetrics({
      lineBytes,
      normalizedBytes,
      parseMode,
      fallbackReason,
      appendBytesRead,
      guardBytesRead,
    }),
  };
  parsedCache.set(key, { parsed, result: cachedResult, accountedBytes, incrementalState, source });
  return {
    ...cachedResult,
    cacheState: 'miss',
    cacheBytes: parsedCacheBytes,
    cacheEntryCount: parsedCache.size,
    parserInvocationCount,
  };
}

function previousParsedEntry(request, filePath) {
  const maxRecordBytes = Math.min(request.maxBytes, MAX_SESSION_TRANSCRIPT_RECORD_BYTES);
  let selected = null;
  for (const [key, entry] of parsedCache) {
    if (entry.source.filePath !== filePath || entry.source.maxRecordBytes !== maxRecordBytes || entry.source.compressed) continue;
    if (!selected || entry.source.sourceSize > selected.entry.source.sourceSize) selected = { key, entry };
  }
  return selected;
}

function updateAppendedTail(current, chunk) {
  if (!chunk.length) return current;
  const combined = Buffer.concat([current, chunk]);
  return combined.length <= APPEND_GUARD_TAIL_BYTES
    ? combined
    : combined.subarray(combined.length - APPEND_GUARD_TAIL_BYTES);
}

function advanceAppendGuardWithDelta(guard, appendedTail, appendedBytes) {
  if (appendedBytes >= APPEND_GUARD_TAIL_BYTES) return { fixed: guard.fixed, tail: appendedTail, bytesRead: 0 };
  return advanceAppendGuard(guard, appendedTail);
}

/** Drives exactly one bounded source pass; the generator advances the
 * incremental state per complete line, the same way the append path does. */
function drainSourcePass(source) {
  for (const _record of source.records()) { /* Records are consumed by the incremental state. */ }
  return null;
}

function readParseDigest(request) {
  const { filePath, stat } = rootAndFileForCapability(request.capability, request.maxBytes);
  const cacheKey = parseCacheKey(request);
  const cached = parsedCache.get(cacheKey);
  if (cached) {
    parsedCache.delete(cacheKey);
    parsedCache.set(cacheKey, cached);
    return cachedParseResult(cached);
  }
  const previous = previousParsedEntry(request, filePath);
  const fd = fs.openSync(filePath, 'r');
  try {
    assertDescriptorUnchanged(fd, request.capability.file, stat.size, 'The transcript input changed while it was opened.');
    let fallbackReason = request.forceFullReason || null;
    if (!fallbackReason && previous) {
      const prior = previous.entry.source;
      if (request.capability.file.dev !== prior.dev || request.capability.file.ino !== prior.ino) fallbackReason = 'rotation';
      else if (stat.size < prior.sourceSize) fallbackReason = 'truncation';
      else if (stat.size === prior.sourceSize) fallbackReason = 'rewrite';
      else if (prior.sourceSize - prior.completeBytes > MAX_APPEND_OVERLAP_BYTES) fallbackReason = 'tail_overlap_exceeded';
      else {
        const guard = verifyAppendGuard(fd, prior.guard, prior.sourceSize);
        if (!guard.matches) {
          fallbackReason = 'append_guard_mismatch';
        } else {
          try {
            const incrementalState = cloneCodexIncrementalTranscriptState(previous.entry.incrementalState);
            let lineBytes = 0;
            let completeBytes = prior.completeBytes;
            let appendedTail = Buffer.alloc(0);
            const iterator = iterateCompleteTranscriptLines(fd, {
              maxRecordBytes: prior.maxRecordBytes,
              startByte: prior.completeBytes,
              recordOrdinalBase: prior.completeLineCount,
              onChunk: (chunk, offset) => {
                const deltaStart = Math.max(0, prior.sourceSize - offset);
                if (deltaStart < chunk.length) appendedTail = updateAppendedTail(appendedTail, chunk.subarray(deltaStart));
              },
            });
            let next = iterator.next();
            while (!next.done) {
              lineBytes = Math.max(lineBytes, Buffer.byteLength(next.value.line, 'utf8'));
              completeBytes = next.value.endByte;
              advanceCodexIncrementalTranscriptState(incrementalState, [next.value]);
              next = iterator.next();
            }
            const scan = next.value;
            waitForTestBarrier(request.testOnly?.beforeResultBarrier, 'before-result');
            const finalStat = assertDescriptorUnchanged(fd, request.capability.file, stat.size, 'The transcript input changed after incremental parser completion.');
            const parsed = snapshotCodexIncrementalTranscriptState(incrementalState);
            const normalizedBytes = normalizedAccountedBytes(parsed);
            incrementalAppendCount += 1;
            parserInvocationCount += 1;
            const appendBytesRead = guard.bytesRead + scan.bytesRead;
            return rememberParsedTranscript(cacheKey, parsed, {
              parserArtifactSha256: PARSER_ARTIFACT_SHA256,
              normalizedDigest: normalizedDigest(parsed),
              messageCount: parsed.messages.length,
              openTurnCount: parsed.openTurnIds.length,
              sourcePasses: 1,
              sourceBytesRead: appendBytesRead,
              completeLineCount: prior.completeLineCount + scan.completeLineCount,
              fileRevision: request.logicalFileRevision || fileRevision(finalStat),
            }, {
              incrementalState,
              replacementKey: previous.key,
              source: {
                ...prior,
                sourceSize: stat.size,
                completeBytes,
                completeLineCount: prior.completeLineCount + scan.completeLineCount,
                trailingBytes: scan.trailingBytes,
                guard: advanceAppendGuardWithDelta(prior.guard, appendedTail, stat.size - prior.sourceSize),
              },
              lineBytes,
              normalizedBytes,
              parseMode: 'incremental',
              fallbackReason: null,
              appendBytesRead,
              guardBytesRead: guard.bytesRead,
            });
          } catch (error) {
            if (error instanceof WorkerInputError && error.code === 'file_changed') throw error;
            fallbackReason = 'incremental_error';
          }
        }
      }
    }
    if (!fallbackReason) fallbackReason = previous ? 'rewrite' : 'initial';
    let sourcePasses = 0;
    let completeLineCount = null;
    let completeBytes = 0;
    let trailingBytes = 0;
    let sourceBytesRead = 0;
    let lineBytes = 0;
    const incrementalState = createCodexIncrementalTranscriptState();
    const expectedPasses = PARSER_ORACLE_ENABLED ? 2 : 1;
    const incrementalPass = expectedPasses;
    const source = {
      records() {
        sourcePasses += 1;
        if (sourcePasses > expectedPasses) throw new WorkerInputError('read_failed', 'The generated parser requested too many source passes.');
        if (sourcePasses === 2) waitForTestBarrier(request.testOnly?.betweenPassesBarrier, 'between-passes');
        assertDescriptorUnchanged(fd, request.capability.file, stat.size, 'The transcript input changed before a parser pass.');
        return (function* completeRecordsForPass() {
          const iterator = iterateCompleteTranscriptLines(fd, {
            maxRecordBytes: Math.min(request.maxBytes, MAX_SESSION_TRANSCRIPT_RECORD_BYTES),
          });
          try {
            let next = iterator.next();
            let linesInPass = 0;
            while (!next.done) {
              linesInPass += 1;
              if (linesInPass === 64) {
                if (sourcePasses === 1) waitForTestBarrier(request.testOnly?.duringFirstPassBarrier, 'during-first-pass');
                else waitForTestBarrier(request.testOnly?.duringSecondPassBarrier, 'during-second-pass');
              }
              lineBytes = Math.max(lineBytes, Buffer.byteLength(next.value.line, 'utf8'));
              if (sourcePasses === incrementalPass) {
                completeBytes = next.value.endByte;
                advanceCodexIncrementalTranscriptState(incrementalState, [next.value]);
              }
              yield next.value;
              next = iterator.next();
            }
            const scan = next.value;
            sourceBytesRead += scan.bytesRead;
            if (sourcePasses === incrementalPass) trailingBytes = scan.trailingBytes;
            if (completeLineCount === null) completeLineCount = scan.completeLineCount;
            else if (completeLineCount !== scan.completeLineCount) {
              throw new WorkerInputError('file_changed', 'The transcript input changed between parser passes.');
            }
          } finally {
            assertDescriptorUnchanged(fd, request.capability.file, stat.size, 'The transcript input changed during a parser pass.');
          }
        }());
      },
    };
    // The incremental parser owns the cached result either way. With the oracle
    // enabled the full parser drives the two passes; without it one pass feeds
    // the incremental state directly, which is the same single-pass contract the
    // append path already uses.
    const parsed = PARSER_ORACLE_ENABLED ? normalizeCodexTranscriptRecordSource(source) : drainSourcePass(source);
    if (sourcePasses !== expectedPasses || completeLineCount === null || sourceBytesRead !== stat.size * expectedPasses) {
      throw new WorkerInputError('read_failed', 'The generated parser did not complete its bounded source passes.');
    }
    waitForTestBarrier(request.testOnly?.beforeResultBarrier, 'before-result');
    const finalStat = assertDescriptorUnchanged(fd, request.capability.file, stat.size, 'The transcript input changed after parser completion.');
    const incrementalParsed = snapshotCodexIncrementalTranscriptState(incrementalState);
    const incrementalNormalizedBytes = normalizedAccountedBytes(incrementalParsed);
    if (PARSER_ORACLE_ENABLED) {
      if (incrementalParityDigest(parsed) !== incrementalParityDigest(incrementalParsed)) {
        throw new WorkerInputError('read_failed', 'The incremental parser state diverged from the full parser oracle.');
      }
      const fullNormalizedBytes = normalizedAccountedBytes(parsed);
      if (fullNormalizedBytes !== incrementalNormalizedBytes) {
        throw new WorkerInputError('read_failed', `The incremental parser accounting diverged from the full parser oracle (${fullNormalizedBytes} !== ${incrementalNormalizedBytes}).`);
      }
    }
    const guard = createAppendGuard(fd, stat.size);
    assertDescriptorUnchanged(fd, request.capability.file, stat.size, 'The transcript input changed while its append guard was captured.');
    if (Object.hasOwn(fullFallbackCounts, fallbackReason)) fullFallbackCounts[fallbackReason] += 1;
    fullParseCount += 1;
    parserInvocationCount += 1;
    return rememberParsedTranscript(cacheKey, incrementalParsed, {
      parserArtifactSha256: PARSER_ARTIFACT_SHA256,
      normalizedDigest: normalizedDigest(incrementalParsed),
      messageCount: incrementalParsed.messages.length,
      openTurnCount: incrementalParsed.openTurnIds.length,
      sourcePasses,
      sourceBytesRead,
      completeLineCount,
      fileRevision: request.logicalFileRevision || fileRevision(finalStat),
    }, {
      incrementalState,
      replacementKey: previous?.key || null,
      source: {
        filePath,
        dev: request.capability.file.dev,
        ino: request.capability.file.ino,
        sourceSize: stat.size,
        completeBytes,
        completeLineCount,
        trailingBytes,
        guard,
        maxRecordBytes: Math.min(request.maxBytes, MAX_SESSION_TRANSCRIPT_RECORD_BYTES),
        compressed: !!request.forceFullReason,
      },
      lineBytes,
      normalizedBytes: incrementalNormalizedBytes,
      parseMode: 'full',
      fallbackReason,
      appendBytesRead: 0,
      guardBytesRead: guard.bytesRead,
    });
  } finally {
    fs.closeSync(fd);
  }
}

function pageFromParsedRequest(request, parse) {
  const entry = parsedCache.get(parseCacheKey(request));
  if (!entry) throw new WorkerInputError('read_failed', 'The normalized transcript cache was unavailable after parsing.');
  // The host validates the serialized worker envelope against this same cap.
  // Keep a fixed metadata reserve so a valid page cannot overflow it after the
  // digest/metrics fields are added around the page DTO.
  const pageResponseBytes = Math.max(1, request.page.maxResponseBytes - 16 * 1024);
  const page = buildSessionTranscriptPage(entry.parsed, {
    provider: request.page.provider,
    homeIdentity: request.page.homeIdentity,
    sessionId: request.page.sessionId,
    fileRevision: parse.fileRevision,
    parserArtifactSha256: PARSER_ARTIFACT_SHA256,
  }, { ...request.page, maxResponseBytes: pageResponseBytes });
  return {
    ...parse,
    page,
    source: {
      sessionId: entry.parsed.sessionId || null,
      cwd: entry.parsed.cwd || null,
      persistedActiveTurn: entry.parsed.activeTurn === true,
      openTurnIds: entry.parsed.openTurnIds,
    },
  };
}

function pageFieldFromParsedRequest(request, parse) {
  const entry = parsedCache.get(parseCacheKey(request));
  if (!entry) throw new WorkerInputError('read_failed', 'The normalized transcript cache was unavailable after parsing.');
  const identity = {
    provider: request.page.provider,
    homeIdentity: request.page.homeIdentity,
    sessionId: request.page.sessionId,
    fileRevision: parse.fileRevision,
    parserArtifactSha256: PARSER_ARTIFACT_SHA256,
  };
  return {
    ...parse,
    generation: generationFor(identity),
    fieldFact: readSessionTranscriptPageFieldFact(entry.parsed, identity, request.field.itemId, request.field.field),
  };
}

function scratchRequest(request, scratch) {
  const rootStat = fs.statSync(scratch.root, { bigint: true });
  const fileStat = fs.statSync(scratch.filePath);
  const fileIdentity = fs.statSync(scratch.filePath, { bigint: true });
  return {
    ...request,
    forceFullReason: 'compressed',
    maxBytes: MAX_DECODED_ZSTD_BYTES,
    capability: {
      root: { realPath: scratch.root, dev: rootStat.dev.toString(), ino: rootStat.ino.toString() },
      file: {
        realPath: scratch.filePath,
        dev: fileIdentity.dev.toString(),
        ino: fileIdentity.ino.toString(),
        size: fileStat.size,
        mtimeMs: fileStat.mtimeMs,
        ctimeMs: fileStat.ctimeMs,
        revision: fileRevision(fileStat),
      },
    },
    cacheKey: `zstd:${parseCacheKey(request)}`,
    logicalFileRevision: request.capability.file.revision,
  };
}

async function readZstdPage(request) {
  const original = rootAndFileForCapability(request.capability, request.maxBytes);
  const scratch = await materializeZstdTranscriptScratch({
    filePath: original.filePath,
    tempRoot: workerData?.tempRoot,
    maxDecodedBytes: MAX_DECODED_ZSTD_BYTES,
    maxRecordBytes: Math.min(MAX_DECODED_ZSTD_BYTES, MAX_SESSION_TRANSCRIPT_RECORD_BYTES),
  });
  try {
    const parseRequest = scratchRequest(request, scratch);
    const parse = readParseDigest(parseRequest);
    rootAndFileForCapability(request.capability, request.maxBytes);
    return pageFromParsedRequest(parseRequest, parse);
  } finally {
    removeZstdTranscriptScratch(scratch.root);
  }
}

async function readPage(request) {
  if (request.capability.file.realPath.endsWith('.zst')) return readZstdPage(request);
  return pageFromParsedRequest(request, readParseDigest(request));
}

parentPort.postMessage({ protocolVersion: PROTOCOL_VERSION, type: 'ready' });
parentPort.on('message', async (request) => {
  const jobId = request && typeof request === 'object' && typeof request.jobId === 'string' ? request.jobId : '';
  const attempt = request && typeof request === 'object' && Number.isSafeInteger(request.attempt) && request.attempt >= 0 ? request.attempt : 0;
  try {
    if (!validRequest(request)) return sendError(jobId, attempt, 'invalid_input', 'The transcript worker input is invalid.');
    if (request.testOnly?.simulateCrash === true) process.exit(1);
    wait(request.testOnly?.simulateDelayMs);
    const result = request.type === 'read_page_field'
      ? await pageFieldFromParsedRequest(request, readParseDigest(request))
      : request.type === 'read_page'
      ? await readPage(request)
      : request.type === 'parse_digest'
        ? readParseDigest(request)
        : readMetadata(request);
    parentPort.postMessage({
      protocolVersion: PROTOCOL_VERSION,
      type: request.type === 'read_page_field' ? 'page_field_result' : request.type === 'read_page' ? 'page_result' : request.type === 'parse_digest' ? 'parse_digest_result' : 'result',
      jobId: request.jobId,
      attempt: request.attempt,
      ...result,
    });
  } catch (error) {
    const code = error instanceof WorkerInputError ? error.code : error instanceof TranscriptLineReaderError ? 'read_failed' : 'read_failed';
    sendError(jobId, attempt, code, error instanceof Error ? error.message : 'The transcript worker failed.');
  }
});
