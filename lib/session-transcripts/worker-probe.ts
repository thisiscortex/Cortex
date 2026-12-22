import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { MAX_SESSION_TRANSCRIPT_RECORD_BYTES } from '../../scripts/session-transcripts/line-reader.mjs';
import { SCRIPTS_DIR } from '@/lib/paths';
import { resolveSessionTranscriptParserArtifact } from './parser-artifact';
import { reportServerError } from '@/lib/observability/server';

export const SESSION_TRANSCRIPT_WORKER_PROTOCOL_VERSION = 6 as const;

// The reader streams source records and retains only normalized state. Keep the
// source authority separate from the smaller normalized-cache budget so a
// transcript with verbose tool results is not rejected before paging begins.
// Real provider rollouts can grow well past 256 MiB when they contain repeated
// screenshots or verbose tool results. This is only an on-disk source bound:
// each record, normalized state, cache entry and response keep their smaller
// independent limits below.
export const SESSION_TRANSCRIPT_SOURCE_MAX_BYTES = 1024 * 1024 * 1024;
export const SESSION_TRANSCRIPT_NORMALIZED_CACHE_MAX_BYTES = 512 * 1024 * 1024;
const MAX_PROBE_BYTES = SESSION_TRANSCRIPT_SOURCE_MAX_BYTES;
const PARSER_WORKER_MAX_OLD_GENERATION_MB = 1024;
const DEFAULT_MAX_QUEUED_JOBS = 32;
const DEFAULT_STARTUP_TIMEOUT_MS = 5_000;
const DEFAULT_JOB_TIMEOUT_MS = 30_000;
const MAX_WORKER_ERROR_MESSAGE_BYTES = 2_048;

type SessionTranscriptWorkerErrorCode =
  | 'invalid_input'
  | 'worker_cancelled'
  | 'worker_failed'
  | 'worker_file_changed'
  | 'worker_protocol'
  | 'worker_queue_full'
  | 'worker_resource_exhausted'
  | 'worker_startup_timeout'
  | 'worker_timeout'
  | 'worker_unavailable';

export class SessionTranscriptWorkerError extends Error {
  constructor(
    message: string,
    readonly code: SessionTranscriptWorkerErrorCode,
  ) {
    super(message);
    this.name = 'SessionTranscriptWorkerError';
  }
}

interface FileCapability {
  readonly realPath: string;
  readonly dev: string;
  readonly ino: string;
  readonly size: number;
  readonly mtimeMs: number;
  readonly ctimeMs: number;
  readonly revision: string;
}

interface RootCapability {
  readonly realPath: string;
  readonly dev: string;
  readonly ino: string;
}

export interface SessionTranscriptWorkerSuccess {
  readonly protocolVersion: typeof SESSION_TRANSCRIPT_WORKER_PROTOCOL_VERSION;
  readonly type: 'result';
  readonly jobId: string;
  readonly attempt: number;
  readonly bytes: number;
  readonly sha256: string;
  readonly lineCount: number;
  readonly fileRevision: string;
}

export interface SessionTranscriptWorkerParseDigestSuccess {
  readonly protocolVersion: typeof SESSION_TRANSCRIPT_WORKER_PROTOCOL_VERSION;
  readonly type: 'parse_digest_result';
  readonly jobId: string;
  readonly attempt: number;
  readonly parserArtifactSha256: string;
  readonly normalizedDigest: string;
  readonly messageCount: number;
  readonly openTurnCount: number;
  readonly sourcePasses: 0 | 1 | 2;
  readonly sourceBytesRead: number;
  readonly completeLineCount: number;
  readonly cacheState: 'hit' | 'miss';
  readonly cacheBytes: number;
  readonly cacheEntryCount: number;
  readonly parserInvocationCount: number;
  readonly metrics: {
    readonly rssBytes: number;
    readonly heapUsedBytes: number;
    readonly rawBytes: 0;
    readonly lineBytes: number;
    readonly normalizedBytes: number;
    readonly cacheBytes: number;
    readonly queueBytes: 0;
    readonly parseMode: 'cache' | 'full' | 'incremental';
    readonly fallbackReason: 'initial' | 'rewrite' | 'truncation' | 'rotation' | 'append_guard_mismatch' | 'tail_overlap_exceeded' | 'compressed' | 'incremental_error' | null;
    readonly appendBytesRead: number;
    readonly guardBytesRead: number;
    readonly incrementalAppendCount: number;
    readonly fullParseCount: number;
    readonly fullFallbackCounts: Readonly<Record<'initial' | 'rewrite' | 'truncation' | 'rotation' | 'append_guard_mismatch' | 'tail_overlap_exceeded' | 'compressed' | 'incremental_error', number>>;
  };
  readonly fileRevision: string;
}

export interface SessionTranscriptWorkerPageInput extends SessionTranscriptWorkerInput {
  readonly page: {
    readonly provider: 'codex' | 'meta' | 'local';
    readonly homeIdentity: string;
    readonly sessionId: string;
    readonly start?: number;
    readonly limit?: number;
    readonly maxResponseBytes?: number;
    readonly direction?: 'forward' | 'backward';
  };
}

export interface SessionTranscriptWorkerPageSuccess extends Omit<SessionTranscriptWorkerParseDigestSuccess, 'type'> {
  readonly type: 'page_result';
  readonly source: {
    readonly sessionId: string | null;
    readonly cwd: string | null;
    readonly persistedActiveTurn: boolean;
    /** Persisted parser fact only; the host reconciles claims, leases and recovery. */
    readonly openTurnIds: readonly string[];
  };
  readonly page: {
    readonly contractVersion: 1;
    readonly generation: string;
    readonly direction: 'forward' | 'backward';
    readonly totalItems: number;
    readonly totalEntries: number;
    readonly start: number;
    readonly end: number;
    readonly nextStart: number | null;
    readonly items: readonly unknown[];
    readonly fragments: readonly unknown[];
    readonly operations: readonly unknown[];
  };
}

export interface SessionTranscriptWorkerPageFieldInput extends SessionTranscriptWorkerPageInput {
  readonly field: { readonly itemId: string; readonly field: 'text' | 'image_url' };
}

export interface SessionTranscriptWorkerPageFieldSuccess extends Omit<SessionTranscriptWorkerParseDigestSuccess, 'type'> {
  readonly type: 'page_field_result';
  readonly generation: string;
  readonly fieldFact: ({ readonly type: 'field'; readonly itemId: string; readonly role: 'user' | 'assistant'; readonly field: 'text' | 'image_url'; readonly value: string } | { readonly type: 'field_too_large'; readonly itemId: string; readonly role: 'user' | 'assistant'; readonly field: 'text' | 'image_url' } | { readonly type: 'field_passthrough'; readonly itemId: string; readonly role: 'user' | 'assistant'; readonly field: 'image_url' }) | null;
}

type SessionTranscriptWorkerResult = SessionTranscriptWorkerSuccess | SessionTranscriptWorkerParseDigestSuccess | SessionTranscriptWorkerPageSuccess | SessionTranscriptWorkerPageFieldSuccess;
type SessionTranscriptWorkerJobType = 'read' | 'parse_digest' | 'read_page' | 'read_page_field';

interface WorkerReady {
  readonly protocolVersion: typeof SESSION_TRANSCRIPT_WORKER_PROTOCOL_VERSION;
  readonly type: 'ready';
}

interface WorkerFailure {
  readonly protocolVersion: typeof SESSION_TRANSCRIPT_WORKER_PROTOCOL_VERSION;
  readonly type: 'error';
  readonly jobId: string;
  readonly attempt: number;
  readonly code: 'invalid_input' | 'file_changed' | 'read_failed' | 'resource_exhausted';
  readonly message: string;
}

export interface SessionTranscriptWorkerInput {
  readonly filePath: string;
  readonly allowedRoots: readonly string[];
  readonly maxBytes?: number;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
  /** Test-only fault injection. This is never populated from an API request. */
  readonly testOnly?: {
    readonly simulateDelayMs?: number;
    readonly simulateCrash?: boolean;
    /** Test-only shared barriers prove that a source rewrite cannot publish a mixed parse. */
    readonly duringFirstPassBarrier?: SharedArrayBuffer;
    readonly betweenPassesBarrier?: SharedArrayBuffer;
    readonly duringSecondPassBarrier?: SharedArrayBuffer;
    readonly beforeResultBarrier?: SharedArrayBuffer;
  };
}

export interface SessionTranscriptWorkerClientOptions {
  readonly entryPath?: string;
  readonly maxQueuedJobs?: number;
  readonly startupTimeoutMs?: number;
  readonly idleTimeoutMs?: number;
}

interface NormalizedWorkerInput {
  readonly file: FileCapability;
  readonly root: RootCapability;
  readonly maxBytes: number;
  readonly timeoutMs: number;
  readonly testOnly?: SessionTranscriptWorkerInput['testOnly'];
  readonly page?: Required<SessionTranscriptWorkerPageInput['page']>;
  readonly field?: Required<SessionTranscriptWorkerPageFieldInput['field']>;
}

interface QueuedJob {
  readonly type: SessionTranscriptWorkerJobType;
  readonly input: NormalizedWorkerInput;
  readonly jobId: string;
  readonly resolve: (value: SessionTranscriptWorkerResult) => void;
  readonly reject: (reason: SessionTranscriptWorkerError) => void;
  readonly signal?: AbortSignal;
  readonly deadlineAt: number;
  deadlineTimer?: ReturnType<typeof setTimeout>;
  onAbort?: () => void;
  attempts: number;
  responseSeen: boolean;
  settled: boolean;
}

interface SharedPageRead {
  readonly controller: AbortController;
  readonly promise: Promise<SessionTranscriptWorkerPageSuccess>;
  readers: number;
  settled: boolean;
}

function sessionTranscriptWorkerPath(): string {
  return path.join(SCRIPTS_DIR, 'session-transcripts', 'worker.mjs');
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

function fileRevision(stat: fs.Stats): string {
  return [stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(':');
}

function isPathWithin(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}

function safeMessage(value: unknown): value is string {
  return typeof value === 'string'
    && value.length > 0
    && Buffer.byteLength(value, 'utf8') <= MAX_WORKER_ERROR_MESSAGE_BYTES
    && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value);
}

function resolveAllowedFile(input: SessionTranscriptWorkerInput): NormalizedWorkerInput {
  const maxBytes = input.maxBytes ?? 4 * 1024 * 1024;
  const timeoutMs = input.timeoutMs ?? DEFAULT_JOB_TIMEOUT_MS;
  if (!path.isAbsolute(input.filePath) || !Array.isArray(input.allowedRoots) || input.allowedRoots.length === 0) {
    throw new SessionTranscriptWorkerError('The transcript worker input must include an absolute file and allowed root.', 'invalid_input');
  }
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > MAX_PROBE_BYTES) {
    throw new SessionTranscriptWorkerError('The transcript worker byte limit is invalid.', 'invalid_input');
  }
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > DEFAULT_JOB_TIMEOUT_MS) {
    throw new SessionTranscriptWorkerError('The transcript worker timeout is invalid.', 'invalid_input');
  }
  if (input.testOnly?.simulateDelayMs !== undefined
    && (!Number.isSafeInteger(input.testOnly.simulateDelayMs) || input.testOnly.simulateDelayMs < 0 || input.testOnly.simulateDelayMs > DEFAULT_JOB_TIMEOUT_MS)) {
    throw new SessionTranscriptWorkerError('The transcript worker test delay is invalid.', 'invalid_input');
  }
  for (const barrier of [
    input.testOnly?.duringFirstPassBarrier,
    input.testOnly?.betweenPassesBarrier,
    input.testOnly?.duringSecondPassBarrier,
    input.testOnly?.beforeResultBarrier,
  ]) {
    if (barrier !== undefined && (!(barrier instanceof SharedArrayBuffer) || barrier.byteLength !== Int32Array.BYTES_PER_ELEMENT)) {
      throw new SessionTranscriptWorkerError('The transcript worker test barrier is invalid.', 'invalid_input');
    }
  }

  const roots = input.allowedRoots.map((root) => {
    if (!path.isAbsolute(root)) {
      throw new SessionTranscriptWorkerError('The transcript worker allowed root must be absolute.', 'invalid_input');
    }
    try {
      const stat = fs.lstatSync(root);
      if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('The transcript worker allowed root must be a regular directory.');
      const realPath = fs.realpathSync(root);
      const resolved = fs.statSync(realPath, { bigint: true });
      return { realPath, dev: resolved.dev.toString(), ino: resolved.ino.toString() } satisfies RootCapability;
    } catch (error) {
      throw new SessionTranscriptWorkerError(errorMessage(error, 'The transcript worker allowed root is unavailable.'), 'invalid_input');
    }
  });

  let file: FileCapability;
  try {
    const leaf = fs.lstatSync(input.filePath);
    if (!leaf.isFile() || leaf.isSymbolicLink()) throw new Error('The transcript worker requires a regular non-symlink file.');
    const realPath = fs.realpathSync(input.filePath);
    const stat = fs.statSync(realPath);
    // File IDs can exceed Number.MAX_SAFE_INTEGER on NTFS. Capture their exact
    // values from BigInt stats; keep the provider's existing revision format.
    const identity = fs.statSync(realPath, { bigint: true });
    if (!stat.isFile() || stat.size > maxBytes) throw new Error('The transcript worker input is not an allowed regular file.');
    file = {
      realPath,
      dev: identity.dev.toString(),
      ino: identity.ino.toString(),
      size: stat.size,
      mtimeMs: stat.mtimeMs,
      ctimeMs: stat.ctimeMs,
      revision: fileRevision(stat),
    };
  } catch (error) {
    throw new SessionTranscriptWorkerError(errorMessage(error, 'The transcript worker input file is unavailable.'), 'invalid_input');
  }

  const root = roots.find((candidate) => isPathWithin(candidate.realPath, file.realPath));
  if (!root) throw new SessionTranscriptWorkerError('The transcript worker input is outside its allowed roots.', 'invalid_input');
  return { file, root, maxBytes, timeoutMs, testOnly: input.testOnly };
}

function resolvePageInput(input: SessionTranscriptWorkerPageInput): Required<SessionTranscriptWorkerPageInput['page']> {
  const page = input.page;
  const start = page?.start ?? 0;
  const limit = page?.limit ?? 200;
  const maxResponseBytes = page?.maxResponseBytes ?? 2 * 1024 * 1024;
  const direction = page?.direction ?? 'forward';
  if (!page || !['codex', 'meta', 'local'].includes(page.provider)
    || typeof page.homeIdentity !== 'string' || page.homeIdentity.length < 1 || page.homeIdentity.length > 512
    || typeof page.sessionId !== 'string' || page.sessionId.length < 1 || page.sessionId.length > 512
    || !Number.isSafeInteger(start) || start < 0
    || !Number.isSafeInteger(limit) || limit < 1 || limit > 500
    || !Number.isSafeInteger(maxResponseBytes) || maxResponseBytes < 1 || maxResponseBytes > 2 * 1024 * 1024
    || (direction !== 'forward' && direction !== 'backward')) {
    throw new SessionTranscriptWorkerError('The transcript worker page input is invalid.', 'invalid_input');
  }
  return { ...page, start, limit, maxResponseBytes, direction };
}

function isReady(value: unknown): value is WorkerReady {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return Object.keys(record).length === 2
    && record.protocolVersion === SESSION_TRANSCRIPT_WORKER_PROTOCOL_VERSION
    && record.type === 'ready';
}

function isWorkerFailure(value: unknown): value is WorkerFailure {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  const attempt = record.attempt;
  return Object.keys(record).length === 6
    && record.protocolVersion === SESSION_TRANSCRIPT_WORKER_PROTOCOL_VERSION
    && record.type === 'error'
    && typeof record.jobId === 'string'
    && typeof attempt === 'number' && Number.isSafeInteger(attempt) && attempt >= 0
    && (record.code === 'invalid_input' || record.code === 'file_changed' || record.code === 'read_failed' || record.code === 'resource_exhausted')
    && safeMessage(record.message);
}

function isWorkerSuccess(value: unknown, job: QueuedJob): value is SessionTranscriptWorkerSuccess {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  const bytes = record.bytes;
  const lineCount = record.lineCount;
  return Object.keys(record).length === 8
    && record.protocolVersion === SESSION_TRANSCRIPT_WORKER_PROTOCOL_VERSION
    && record.type === 'result'
    && record.jobId === job.jobId
    && record.attempt === job.attempts
    && typeof bytes === 'number' && Number.isSafeInteger(bytes) && bytes >= 0 && bytes <= Math.min(job.input.maxBytes, job.input.file.size)
    && typeof record.sha256 === 'string' && /^[a-f0-9]{64}$/.test(record.sha256)
    && typeof lineCount === 'number' && Number.isSafeInteger(lineCount) && lineCount >= 0 && lineCount <= bytes
    && record.fileRevision === job.input.file.revision;
}

function isWorkerParseDigestSuccess(
  value: unknown,
  job: QueuedJob,
  parserArtifactSha256: string | null,
): value is SessionTranscriptWorkerParseDigestSuccess {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !parserArtifactSha256) return false;
  const record = value as Record<string, unknown>;
  const messageCount = record.messageCount;
  const openTurnCount = record.openTurnCount;
  const sourceBytesRead = record.sourceBytesRead;
  const completeLineCount = record.completeLineCount;
  const sourcePasses = record.sourcePasses;
  const compressedInput = job.input.file.realPath.endsWith('.zst');
  const cacheBytes = record.cacheBytes;
  const cacheEntryCount = record.cacheEntryCount;
  const parserInvocationCount = record.parserInvocationCount;
  const metrics = record.metrics;
  const metricRecord = metrics && typeof metrics === 'object' && !Array.isArray(metrics)
    ? metrics as Record<string, unknown>
    : null;
  const isCacheHit = record.cacheState === 'hit';
  // `parseMode` is the discriminator, not the pass count: a full parse runs one
  // pass normally and two when the full-parser oracle is enabled for verifiers.
  const parseMode = metricRecord
    && (metricRecord.parseMode === 'cache' || metricRecord.parseMode === 'full' || metricRecord.parseMode === 'incremental')
    ? metricRecord.parseMode as 'cache' | 'full' | 'incremental'
    : null;
  return Object.keys(record).length === 17
    && parseMode !== null
    && record.protocolVersion === SESSION_TRANSCRIPT_WORKER_PROTOCOL_VERSION
    && record.type === 'parse_digest_result'
    && record.jobId === job.jobId
    && record.attempt === job.attempts
    && record.parserArtifactSha256 === parserArtifactSha256
    && typeof record.normalizedDigest === 'string' && /^[a-f0-9]{64}$/.test(record.normalizedDigest)
    && typeof messageCount === 'number' && Number.isSafeInteger(messageCount) && messageCount >= 0 && messageCount <= 1_000_000
    && typeof openTurnCount === 'number' && Number.isSafeInteger(openTurnCount) && openTurnCount >= 0 && openTurnCount <= messageCount + 1_000_000
    && (sourcePasses === 0 || sourcePasses === 1 || sourcePasses === 2)
    && typeof sourceBytesRead === 'number' && Number.isSafeInteger(sourceBytesRead)
    && (parseMode === 'cache'
      ? sourceBytesRead === 0
      : parseMode === 'incremental'
        ? sourceBytesRead > 0 && sourceBytesRead <= job.input.file.size + 256 * 1024
      : compressedInput
        ? sourceBytesRead > 0 && sourceBytesRead <= 70 * 1024 * 1024 * 2
        : sourceBytesRead === job.input.file.size * sourcePasses)
    && typeof completeLineCount === 'number' && Number.isSafeInteger(completeLineCount) && completeLineCount >= 0
    && completeLineCount <= (compressedInput ? 70 * 1024 * 1024 : job.input.file.size)
    && (record.cacheState === 'hit' || record.cacheState === 'miss')
    && isCacheHit === (sourcePasses === 0)
    && typeof cacheBytes === 'number' && Number.isSafeInteger(cacheBytes) && cacheBytes >= 0 && cacheBytes <= SESSION_TRANSCRIPT_NORMALIZED_CACHE_MAX_BYTES
    && typeof cacheEntryCount === 'number' && Number.isSafeInteger(cacheEntryCount) && cacheEntryCount >= 0 && cacheEntryCount <= 1_000_000
    && typeof parserInvocationCount === 'number' && Number.isSafeInteger(parserInvocationCount) && parserInvocationCount >= 0
    && !!metricRecord
    && Object.keys(metricRecord).length === 14
    && typeof metricRecord.rssBytes === 'number' && Number.isSafeInteger(metricRecord.rssBytes) && metricRecord.rssBytes >= 0
    && typeof metricRecord.heapUsedBytes === 'number' && Number.isSafeInteger(metricRecord.heapUsedBytes) && metricRecord.heapUsedBytes >= 0
    && metricRecord.rawBytes === 0
    && typeof metricRecord.lineBytes === 'number' && Number.isSafeInteger(metricRecord.lineBytes) && metricRecord.lineBytes >= 0 && metricRecord.lineBytes <= Math.min(job.input.maxBytes, MAX_SESSION_TRANSCRIPT_RECORD_BYTES)
    && typeof metricRecord.normalizedBytes === 'number' && Number.isSafeInteger(metricRecord.normalizedBytes) && metricRecord.normalizedBytes >= 0 && metricRecord.normalizedBytes <= SESSION_TRANSCRIPT_NORMALIZED_CACHE_MAX_BYTES
    && typeof metricRecord.cacheBytes === 'number' && Number.isSafeInteger(metricRecord.cacheBytes) && metricRecord.cacheBytes >= 0 && metricRecord.cacheBytes <= SESSION_TRANSCRIPT_NORMALIZED_CACHE_MAX_BYTES
    && metricRecord.queueBytes === 0
    && (metricRecord.parseMode === 'cache' || metricRecord.parseMode === 'full' || metricRecord.parseMode === 'incremental')
    && (parseMode === 'cache'
      ? sourcePasses === 0
      : parseMode === 'incremental'
        ? sourcePasses === 1
        : sourcePasses === 1 || sourcePasses === 2)
    && (metricRecord.fallbackReason === null || ['initial', 'rewrite', 'truncation', 'rotation', 'append_guard_mismatch', 'tail_overlap_exceeded', 'compressed', 'incremental_error'].includes(metricRecord.fallbackReason as string))
    && (metricRecord.parseMode === 'full' ? metricRecord.fallbackReason !== null : metricRecord.fallbackReason === null)
    && typeof metricRecord.appendBytesRead === 'number' && Number.isSafeInteger(metricRecord.appendBytesRead) && metricRecord.appendBytesRead >= 0
    && (parseMode === 'incremental' ? metricRecord.appendBytesRead === sourceBytesRead : metricRecord.appendBytesRead === 0)
    && typeof metricRecord.guardBytesRead === 'number' && Number.isSafeInteger(metricRecord.guardBytesRead) && metricRecord.guardBytesRead >= 0 && metricRecord.guardBytesRead <= 128 * 1024
    && typeof metricRecord.incrementalAppendCount === 'number' && Number.isSafeInteger(metricRecord.incrementalAppendCount) && metricRecord.incrementalAppendCount >= 0
    && typeof metricRecord.fullParseCount === 'number' && Number.isSafeInteger(metricRecord.fullParseCount) && metricRecord.fullParseCount >= 0
    && validFullFallbackCounts(metricRecord.fullFallbackCounts)
    && record.fileRevision === job.input.file.revision;
}

function validFullFallbackCounts(value: unknown): boolean {
  const record = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
  const keys = ['initial', 'rewrite', 'truncation', 'rotation', 'append_guard_mismatch', 'tail_overlap_exceeded', 'compressed', 'incremental_error'];
  return !!record && Object.keys(record).length === keys.length
    && keys.every((key) => typeof record[key] === 'number' && Number.isSafeInteger(record[key]) && (record[key] as number) >= 0);
}

function pageObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function boundedPageString(value: unknown, maxBytes = 8 * 1024): value is string {
  return typeof value === 'string' && Buffer.byteLength(value, 'utf8') <= maxBytes;
}

function validPageProvenance(value: unknown): boolean {
  const record = pageObject(value);
  if (!record || Object.keys(record).length !== 6) return false;
  return Number.isSafeInteger(record.startByte) && (record.startByte as number) >= 0
    && Number.isSafeInteger(record.endByte) && (record.endByte as number) >= (record.startByte as number)
    && Number.isSafeInteger(record.recordOrdinal) && (record.recordOrdinal as number) >= 0
    && Number.isSafeInteger(record.emissionOrdinal) && (record.emissionOrdinal as number) >= 0
    && boundedPageString(record.eventIdentity)
    && (record.turnIdentity === null || boundedPageString(record.turnIdentity));
}

function validPageField(value: unknown): boolean {
  const record = pageObject(value);
  if (!record || !boundedPageString(record.field, 32)) return false;
  const indexed = record.field === 'tool_input' || record.field === 'image_url';
  if (record.field !== 'text' && record.field !== 'thinking' && !indexed) return false;
  if (indexed) return Object.keys(record).length === 2
    && Number.isSafeInteger(record.fieldIndex) && (record.fieldIndex as number) >= 0 && (record.fieldIndex as number) <= 1_000_000;
  return Object.keys(record).length === 1;
}

function validChangeSummaryHostFact(value: unknown): boolean {
  const record = pageObject(value);
  if (!record || Object.keys(record).length !== 2 || record.type !== 'change_summary' || !Array.isArray(record.toolUses) || record.toolUses.length > 4_096) return false;
  try {
    return record.toolUses.every((tool) => {
      const entry = pageObject(tool);
      return !!entry && Object.keys(entry).length === 2 && boundedPageString(entry.name, 1_024) && validHostFactValue(entry.input);
    }) && Buffer.byteLength(JSON.stringify(record.toolUses), 'utf8') <= 512 * 1024;
  } catch {
    return false;
  }
}
function validPageFieldHostFact(value: unknown): boolean {
  const record = pageObject(value);
  return !!record && Object.keys(record).length === 5 && record.type === 'field'
    && typeof record.itemId === 'string' && record.itemId.length > 0 && record.itemId.length <= 256
    && (record.role === 'user' || record.role === 'assistant') && (record.field === 'text' || record.field === 'image_url')
    && typeof record.value === 'string' && Buffer.byteLength(record.value, 'utf8') <= 512 * 1024;
}

function validPageItem(value: unknown, start: number, end: number): boolean {
  const record = pageObject(value);
  if (!record || Object.keys(record).length !== (record.hostFact === undefined ? 5 : 6)) return false;
  return Number.isSafeInteger(record.position) && (record.position as number) >= start && (record.position as number) < end
    && boundedPageString(record.itemId, 256)
    && !!pageObject(record.message)
    && validPageProvenance(record.provenance)
    && Array.isArray(record.fragmentedFields) && record.fragmentedFields.every(validPageField)
    && (record.hostFact === undefined || validChangeSummaryHostFact(record.hostFact) || validPageFieldHostFact(record.hostFact));
}

function validPageFragment(value: unknown, start: number, end: number, maxBytes: number): boolean {
  const record = pageObject(value);
  if (!record || !validPageField({ field: record.field, ...(record.fieldIndex === undefined ? {} : { fieldIndex: record.fieldIndex }) })) return false;
  const codePointBytes = typeof record.text === 'string' ? Buffer.byteLength(record.text, 'utf8') : -1;
  const expectedKeys = (record.fieldIndex === undefined ? 7 : 8) + (record.hostFact === undefined ? 0 : 1);
  const fieldFact = record.hostFact;
  const validFact = fieldFact === undefined || validPageFieldHostFact(fieldFact);
  return Object.keys(record).length === expectedKeys && validFact
    && Number.isSafeInteger(record.position) && (record.position as number) >= start && (record.position as number) < end
    && boundedPageString(record.fragmentId, 512)
    && boundedPageString(record.itemId, 256)
    && Number.isSafeInteger(record.offsetBytes) && (record.offsetBytes as number) >= 0
    && Number.isSafeInteger(record.totalBytes) && (record.totalBytes as number) >= 0 && (record.totalBytes as number) <= maxBytes * 2
    && codePointBytes >= 0 && (record.offsetBytes as number) + codePointBytes <= (record.totalBytes as number);
}

function validHostFactValue(value: unknown, depth = 0): boolean {
  if (depth > 24 || value === null || typeof value === 'boolean') return depth <= 24;
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value === 'string') return Buffer.byteLength(value, 'utf8') <= 512 * 1024;
  if (Array.isArray(value)) return value.length <= 4_096 && value.every((entry) => validHostFactValue(entry, depth + 1));
  const record = pageObject(value);
  return !!record && Object.keys(record).length <= 256
    && Object.entries(record).every(([key, entry]) => Buffer.byteLength(key, 'utf8') <= 256 && validHostFactValue(entry, depth + 1));
}

function validMcpUiHostFact(value: unknown): boolean {
  const record = pageObject(value);
  if (!record || Object.keys(record).length !== 2 || record.type !== 'mcp_ui') return false;
  if (typeof record.content !== 'string' && !Array.isArray(record.content)) return false;
  if (!validHostFactValue(record.content)) return false;
  try {
    return Buffer.byteLength(JSON.stringify(record.content), 'utf8') <= 512 * 1024;
  } catch {
    return false;
  }
}

function validPageUpdate(value: unknown, start: number, end: number): boolean {
  const record = pageObject(value);
  return !!record && Object.keys(record).length === (record.hostFact === undefined ? 4 : 5)
    && record.type === 'update'
    && Number.isSafeInteger(record.position) && (record.position as number) >= start && (record.position as number) < end
    && boundedPageString(record.itemId, 256)
    && validPageProvenance(record.source)
    && (record.hostFact === undefined || validMcpUiHostFact(record.hostFact));
}

function validOpenTurnIds(value: unknown): value is readonly string[] {
  return Array.isArray(value)
    && value.length <= 4_096
    && value.every((entry) => boundedPageString(entry, 512));
}

function isWorkerPageSuccess(value: unknown, job: QueuedJob, parserArtifactSha256: string | null): value is SessionTranscriptWorkerPageSuccess {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  const page = record.page;
  if (!page || typeof page !== 'object' || Array.isArray(page)) return false;
  const pageRecord = page as Record<string, unknown>;
  const { page: _page, source: _source, ...base } = record;
  const digestResult = { ...base, type: 'parse_digest_result' };
  const direction = pageRecord.direction;
  const totalItems = pageRecord.totalItems;
  const totalEntries = pageRecord.totalEntries;
  const start = pageRecord.start;
  const end = pageRecord.end;
  const items = pageRecord.items;
  const fragments = pageRecord.fragments;
  const operations = pageRecord.operations;
  const source = record.source;
  const sourceRecord = source && typeof source === 'object' && !Array.isArray(source) ? source as Record<string, unknown> : null;
  const entryCount = Array.isArray(items) && Array.isArray(fragments) && Array.isArray(operations)
    ? items.length + fragments.length + operations.length
    : -1;
  const positions = entryCount >= 0 && Array.isArray(items) && Array.isArray(fragments) && Array.isArray(operations)
    ? [...items, ...fragments, ...operations].map((entry) => pageObject(entry)?.position)
    : [];
  const uniquePositions = new Set(positions);
  const expectedNextStart = direction === 'forward'
    ? (typeof end === 'number' && typeof totalEntries === 'number' && end < totalEntries ? end : null)
    : (typeof start === 'number' && start > 0 ? start - 1 : null);
  return isWorkerParseDigestSuccess(digestResult, job, parserArtifactSha256)
    && record.type === 'page_result'
    && Object.keys(record).length === 19
    && !!sourceRecord
    && Object.keys(sourceRecord).length === 4
    && (sourceRecord.sessionId === null || boundedPageString(sourceRecord.sessionId, 512))
    && (sourceRecord.cwd === null || boundedPageString(sourceRecord.cwd, 8 * 1024))
    && typeof sourceRecord.persistedActiveTurn === 'boolean'
    && validOpenTurnIds(sourceRecord.openTurnIds)
    && Object.keys(pageRecord).length === 11
    && pageRecord.contractVersion === 1
    && typeof pageRecord.generation === 'string' && pageRecord.generation.length > 0 && pageRecord.generation.length <= 128
    && (direction === 'forward' || direction === 'backward')
    && typeof totalItems === 'number' && Number.isSafeInteger(totalItems) && totalItems >= 0
    && typeof totalEntries === 'number' && Number.isSafeInteger(totalEntries) && totalEntries >= totalItems
    && typeof start === 'number' && Number.isSafeInteger(start) && start >= 0 && start <= totalEntries
    && typeof end === 'number' && Number.isSafeInteger(end) && end >= start && end <= totalEntries
    && pageRecord.nextStart === expectedNextStart
    && Array.isArray(items) && Array.isArray(fragments) && Array.isArray(operations)
    && entryCount === end - start && entryCount <= (job.input.page?.limit || 0)
    && uniquePositions.size === entryCount
    && items.every((entry) => validPageItem(entry, start, end))
    && fragments.every((entry) => validPageFragment(entry, start, end, job.input.maxBytes))
    && operations.every((entry) => validPageUpdate(entry, start, end))
    && Buffer.byteLength(JSON.stringify(value), 'utf8') <= (job.input.page?.maxResponseBytes || 0);
}

function isWorkerPageFieldSuccess(value: unknown, job: QueuedJob, parserArtifactSha256: string | null): value is SessionTranscriptWorkerPageFieldSuccess {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  const { generation, fieldFact, ...base } = record;
  const digestResult = { ...base, type: 'parse_digest_result' };
  const fact = fieldFact === null ? null : pageObject(fieldFact);
  return isWorkerParseDigestSuccess(digestResult, job, parserArtifactSha256)
    && record.type === 'page_field_result' && Object.keys(record).length === 19
    && typeof generation === 'string' && generation.length > 0 && generation.length <= 128
    && (fieldFact === null || !!fact && (fact.type === 'field' ? Object.keys(fact).length === 5 && typeof fact.value === 'string' && Buffer.byteLength(fact.value, 'utf8') <= 512 * 1024 : Object.keys(fact).length === 4 && (fact.type === 'field_too_large' || fact.type === 'field_passthrough' && fact.field === 'image_url'))
      && fact.itemId === job.input.field?.itemId && (fact.role === 'user' || fact.role === 'assistant') && fact.field === job.input.field?.field);
}

/**
 * Read-only host for the worker asset. One client owns one worker, one active
 * job and a bounded queue. The server never transfers transcript content back
 * across this boundary.
 */
export class SessionTranscriptWorkerClient {
  private readonly entryPath: string;
  private readonly maxQueuedJobs: number;
  private readonly startupTimeoutMs: number;
  private readonly idleTimeoutMs: number;
  private readonly parserArtifactSha256: string | null;
  private worker: Worker | null = null;
  private terminating: Promise<void> | null = null;
  private ready = false;
  private closed = false;
  private startupTimer: ReturnType<typeof setTimeout> | undefined;
  private startupCheck: ReturnType<typeof setImmediate> | undefined;
  private startupTimeoutRetries = 0;
  private idleTimer: ReturnType<typeof setTimeout> | undefined;
  private active: QueuedJob | null = null;
  private readonly queued: QueuedJob[] = [];
  private readonly inFlightParseDigests = new Map<string, Promise<SessionTranscriptWorkerParseDigestSuccess>>();
  private readonly inFlightPages = new Map<string, SharedPageRead>();

  constructor(options: SessionTranscriptWorkerClientOptions = {}) {
    let parserArtifactSha256: string | null = null;
    if (!options.entryPath) {
      try {
        const artifact = resolveSessionTranscriptParserArtifact(SCRIPTS_DIR);
        parserArtifactSha256 = createHash('sha256').update(fs.readFileSync(artifact.artifactPath)).digest('hex');
      } catch (error) {
        throw new SessionTranscriptWorkerError(errorMessage(error, 'The parser artifact is unavailable.'), 'worker_unavailable');
      }
    }
    this.entryPath = options.entryPath ?? sessionTranscriptWorkerPath();
    this.maxQueuedJobs = options.maxQueuedJobs ?? DEFAULT_MAX_QUEUED_JOBS;
    this.startupTimeoutMs = options.startupTimeoutMs ?? DEFAULT_STARTUP_TIMEOUT_MS;
    this.idleTimeoutMs = options.idleTimeoutMs ?? 60_000;
    this.parserArtifactSha256 = parserArtifactSha256;
    if (!path.isAbsolute(this.entryPath)
      || !Number.isSafeInteger(this.maxQueuedJobs) || this.maxQueuedJobs < 0 || this.maxQueuedJobs > DEFAULT_MAX_QUEUED_JOBS
      || !Number.isSafeInteger(this.startupTimeoutMs) || this.startupTimeoutMs < 1 || this.startupTimeoutMs > DEFAULT_JOB_TIMEOUT_MS) {
      throw new SessionTranscriptWorkerError('The transcript worker client configuration is invalid.', 'invalid_input');
    }
    if (!Number.isSafeInteger(this.idleTimeoutMs) || this.idleTimeoutMs < 1) {
      throw new SessionTranscriptWorkerError('The transcript worker idle timeout is invalid.', 'invalid_input');
    }
  }

  run(input: SessionTranscriptWorkerInput): Promise<SessionTranscriptWorkerSuccess> {
    return this.enqueue('read', input).then((result) => {
      if (result.type !== 'result') {
        throw new SessionTranscriptWorkerError('The transcript worker returned the wrong result type.', 'worker_protocol');
      }
      return result;
    });
  }

  parseDigest(input: SessionTranscriptWorkerInput): Promise<SessionTranscriptWorkerParseDigestSuccess> {
    if (!this.parserArtifactSha256) {
      return Promise.reject(new SessionTranscriptWorkerError('The parser artifact is unavailable for this worker client.', 'worker_unavailable'));
    }
    if (this.closed) return Promise.reject(new SessionTranscriptWorkerError('The transcript worker client is closed.', 'worker_unavailable'));
    let normalized: NormalizedWorkerInput;
    try {
      normalized = resolveAllowedFile(input);
    } catch (error) {
      return Promise.reject(error);
    }
    if (input.signal?.aborted) return Promise.reject(new SessionTranscriptWorkerError('The transcript worker job was cancelled.', 'worker_cancelled'));
    const key = this.parseDigestKey(normalized);
    const inFlight = this.inFlightParseDigests.get(key);
    if (inFlight) return this.followParseDigest(inFlight, input.signal);
    const leader = this.enqueueNormalized('parse_digest', normalized, input.signal).then((result) => {
      if (result.type !== 'parse_digest_result') {
        throw new SessionTranscriptWorkerError('The transcript worker returned the wrong result type.', 'worker_protocol');
      }
      return result;
    });
    this.inFlightParseDigests.set(key, leader);
    void leader.then(
      () => { if (this.inFlightParseDigests.get(key) === leader) this.inFlightParseDigests.delete(key); },
      () => { if (this.inFlightParseDigests.get(key) === leader) this.inFlightParseDigests.delete(key); },
    );
    return leader;
  }

  readPage(input: SessionTranscriptWorkerPageInput): Promise<SessionTranscriptWorkerPageSuccess> {
    if (!this.parserArtifactSha256) return Promise.reject(new SessionTranscriptWorkerError('The parser artifact is unavailable for this worker client.', 'worker_unavailable'));
    if (this.closed) return Promise.reject(new SessionTranscriptWorkerError('The transcript worker client is closed.', 'worker_unavailable'));
    let normalized: NormalizedWorkerInput;
    try {
      normalized = { ...resolveAllowedFile(input), page: resolvePageInput(input) };
    } catch (error) {
      return Promise.reject(error);
    }
    if (input.signal?.aborted) return Promise.reject(new SessionTranscriptWorkerError('The transcript worker job was cancelled.', 'worker_cancelled'));
    // Include file/root authority, revision, selector and budgets. Never share
    // reads between providers/homes or across a changed transcript revision.
    const key = JSON.stringify(normalized);
    let shared = this.inFlightPages.get(key);
    if (!shared) {
      const controller = new AbortController();
      const promise = this.enqueueNormalized('read_page', normalized, controller.signal).then((result) => {
        if (result.type !== 'page_result') throw new SessionTranscriptWorkerError('The transcript worker returned the wrong result type.', 'worker_protocol');
        return result;
      });
      shared = { controller, promise, readers: 0, settled: false };
      this.inFlightPages.set(key, shared);
      const entry = shared;
      const finish = () => {
        entry.settled = true;
        if (this.inFlightPages.get(key) === entry) this.inFlightPages.delete(key);
      };
      void promise.then(finish, finish);
    }
    const entry = shared;
    entry.readers += 1;
    return new Promise((resolve, reject) => {
      let finished = false;
      const release = () => {
        if (finished) return false;
        finished = true;
        input.signal?.removeEventListener('abort', onAbort);
        entry.readers -= 1;
        if (!entry.readers && !entry.settled) {
          if (this.inFlightPages.get(key) === entry) this.inFlightPages.delete(key);
          entry.controller.abort();
        }
        return true;
      };
      const onAbort = () => {
        if (release()) reject(new SessionTranscriptWorkerError('The transcript worker job was cancelled.', 'worker_cancelled'));
      };
      input.signal?.addEventListener('abort', onAbort, { once: true });
      void entry.promise.then(
        (result) => { if (release()) resolve(result); },
        (error) => { if (release()) reject(error); },
      );
    });
  }

  readPageField(input: SessionTranscriptWorkerPageFieldInput): Promise<SessionTranscriptWorkerPageFieldSuccess> {
    if (!this.parserArtifactSha256) return Promise.reject(new SessionTranscriptWorkerError('The parser artifact is unavailable for this worker client.', 'worker_unavailable'));
    let normalized: NormalizedWorkerInput;
    try {
      const field = input.field;
      if (!field || typeof field.itemId !== 'string' || field.itemId.length < 1 || field.itemId.length > 256 || (field.field !== 'text' && field.field !== 'image_url')) {
        throw new SessionTranscriptWorkerError('The transcript worker field input is invalid.', 'invalid_input');
      }
      normalized = { ...resolveAllowedFile(input), page: resolvePageInput(input), field };
    } catch (error) { return Promise.reject(error); }
    return this.enqueueNormalized('read_page_field', normalized, input.signal).then((result) => {
      if (result.type !== 'page_field_result') throw new SessionTranscriptWorkerError('The transcript worker returned the wrong result type.', 'worker_protocol');
      return result;
    });
  }

  private enqueue(type: SessionTranscriptWorkerJobType, input: SessionTranscriptWorkerInput): Promise<SessionTranscriptWorkerResult> {
    if (this.closed) return Promise.reject(new SessionTranscriptWorkerError('The transcript worker client is closed.', 'worker_unavailable'));
    let normalized: NormalizedWorkerInput;
    try {
      normalized = resolveAllowedFile(input);
    } catch (error) {
      return Promise.reject(error);
    }
    return this.enqueueNormalized(type, normalized, input.signal);
  }

  private enqueueNormalized(
    type: SessionTranscriptWorkerJobType,
    normalized: NormalizedWorkerInput,
    signal: AbortSignal | undefined,
  ): Promise<SessionTranscriptWorkerResult> {
    if (signal?.aborted) return Promise.reject(new SessionTranscriptWorkerError('The transcript worker job was cancelled.', 'worker_cancelled'));
    if (this.queued.length + (this.active ? 1 : 0) >= this.maxQueuedJobs + 1) {
      return Promise.reject(new SessionTranscriptWorkerError('The transcript worker queue is full.', 'worker_queue_full'));
    }
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = undefined;

    return new Promise<SessionTranscriptWorkerResult>((resolve, reject) => {
      const job: QueuedJob = {
        type,
        input: normalized,
        jobId: randomUUID(),
        resolve,
        reject,
        signal,
        deadlineAt: Date.now() + normalized.timeoutMs,
        attempts: 0,
        responseSeen: false,
        settled: false,
      };
      job.onAbort = () => this.cancel(job, new SessionTranscriptWorkerError('The transcript worker job was cancelled.', 'worker_cancelled'));
      job.signal?.addEventListener('abort', job.onAbort, { once: true });
      job.deadlineTimer = setTimeout(() => this.cancel(job, new SessionTranscriptWorkerError('The transcript worker timed out.', 'worker_timeout')), normalized.timeoutMs);
      this.queued.push(job);
      this.ensureWorker();
      this.pump();
    });
  }

  private parseDigestKey(input: NormalizedWorkerInput): string {
    return JSON.stringify([input.root, input.file, this.parserArtifactSha256, Math.min(input.maxBytes, MAX_SESSION_TRANSCRIPT_RECORD_BYTES)]);
  }

  private followParseDigest(
    leader: Promise<SessionTranscriptWorkerParseDigestSuccess>,
    signal: AbortSignal | undefined,
  ): Promise<SessionTranscriptWorkerParseDigestSuccess> {
    if (!signal) return leader;
    if (signal.aborted) return Promise.reject(new SessionTranscriptWorkerError('The transcript worker job was cancelled.', 'worker_cancelled'));
    return new Promise((resolve, reject) => {
      const onAbort = () => {
        signal.removeEventListener('abort', onAbort);
        reject(new SessionTranscriptWorkerError('The transcript worker job was cancelled.', 'worker_cancelled'));
      };
      signal.addEventListener('abort', onAbort, { once: true });
      void leader.then(
        (result) => {
          signal.removeEventListener('abort', onAbort);
          resolve(result);
        },
        (error) => {
          signal.removeEventListener('abort', onAbort);
          reject(error);
        },
      );
    });
  }

  async close(): Promise<void> {
    if (this.closed) {
      await this.terminating;
      return;
    }
    this.closed = true;
    const error = new SessionTranscriptWorkerError('The transcript worker client closed.', 'worker_unavailable');
    const active = this.active;
    this.active = null;
    if (active) this.settle(active, error);
    while (this.queued.length > 0) this.settle(this.queued.shift()!, error);
    const worker = this.detachWorker();
    if (worker) await this.retireWorker(worker);
    else await this.terminating;
  }

  private ensureWorker(): void {
    if (this.closed || this.worker || this.terminating || (this.queued.length === 0 && !this.active)) return;
    let worker: Worker;
    try {
      worker = new Worker(this.entryPath, {
        // The parser worker gets no ambient environment. Forward only the
        // explicit full-parser oracle switch so verifiers can demand the
        // two-pass cross-check that the interactive app deliberately skips.
        env: process.env.CORTEX_TRANSCRIPT_PARSER_ORACLE === '1' ? { CORTEX_TRANSCRIPT_PARSER_ORACLE: '1' } : {},
        // Windows os.tmpdir() needs environment variables that are deliberately
        // absent above. Give scratch creation only the host-resolved path.
        workerData: { tempRoot: os.tmpdir() },
        resourceLimits: {
          maxOldGenerationSizeMb: PARSER_WORKER_MAX_OLD_GENERATION_MB,
          maxYoungGenerationSizeMb: 16,
          stackSizeMb: 4,
        },
      });
    } catch (error) {
      this.startupTimeoutRetries = 0;
      this.failAll(new SessionTranscriptWorkerError(errorMessage(error, 'The transcript worker could not start.'), 'worker_unavailable'));
      return;
    }
    this.worker = worker;
    this.ready = false;
    const startupBudget = this.remainingBudget();
    const startupTimeout = Math.min(this.startupTimeoutMs, startupBudget);
    if (startupTimeout <= 0) {
      this.startupTimeoutRetries = 0;
      this.failAll(new SessionTranscriptWorkerError('The transcript worker timed out before startup.', 'worker_timeout'));
      const detached = this.detachWorker();
      if (detached) void this.retireWorker(detached);
      return;
    }
    this.startupTimer = setTimeout(() => {
      if (this.worker !== worker || this.ready) return;
      this.startupTimer = undefined;
      // A blocked host event loop can observe the expired timer before the
      // worker's already-queued ready message. Let the worker port drain once
      // before treating this as a real startup failure.
      this.startupCheck = setImmediate(() => {
        this.startupCheck = undefined;
        this.handleStartupTimeout(worker);
      });
    }, startupTimeout);
    worker.on('message', (value: unknown) => this.handleMessage(worker, value));
    worker.once('error', (error) => this.handleWorkerFailure(worker, error));
    worker.once('exit', (code) => this.handleWorkerExit(worker, code));
  }

  private remainingBudget(): number {
    const deadlines = [this.active, ...this.queued].filter((job): job is QueuedJob => !!job && !job.settled).map((job) => job.deadlineAt);
    return deadlines.length ? Math.max(0, Math.min(...deadlines) - Date.now()) : DEFAULT_JOB_TIMEOUT_MS;
  }

  private pump(): void {
    if (!this.ready || !this.worker || this.active || this.closed) return;
    const job = this.queued.shift();
    if (!job) {
      this.maybeUnrefIdleWorker();
      return;
    }
    if (job.settled) {
      this.pump();
      return;
    }
    if (Date.now() >= job.deadlineAt) {
      this.settle(job, new SessionTranscriptWorkerError('The transcript worker timed out.', 'worker_timeout'));
      this.pump();
      return;
    }
    this.active = job;
    this.worker.ref();
    try {
      this.worker.postMessage({
        protocolVersion: SESSION_TRANSCRIPT_WORKER_PROTOCOL_VERSION,
        type: job.type,
        jobId: job.jobId,
        attempt: job.attempts,
        maxBytes: job.input.maxBytes,
        capability: {
          root: job.input.root,
          file: job.input.file,
        },
        ...(job.type === 'parse_digest' ? { parserArtifactSha256: this.parserArtifactSha256 } : {}),
        ...(job.type === 'read_page' || job.type === 'read_page_field' ? { parserArtifactSha256: this.parserArtifactSha256, page: job.input.page } : {}),
        ...(job.type === 'read_page_field' ? { field: job.input.field } : {}),
        testOnly: job.input.testOnly,
      });
    } catch (error) {
      this.handleWorkerFailure(this.worker, error);
    }
  }

  private handleMessage(worker: Worker, value: unknown): void {
    if (this.worker !== worker) return;
    if (!this.ready) {
      if (!isReady(value)) {
        this.startupTimeoutRetries = 0;
        this.failAll(new SessionTranscriptWorkerError('The transcript worker sent an invalid startup message.', 'worker_protocol'));
        const detached = this.detachWorker();
        if (detached) void this.retireWorker(detached);
        return;
      }
      this.ready = true;
      this.startupTimeoutRetries = 0;
      if (this.startupTimer) clearTimeout(this.startupTimer);
      this.startupTimer = undefined;
      if (this.startupCheck) clearImmediate(this.startupCheck);
      this.startupCheck = undefined;
      this.pump();
      return;
    }

    const job = this.active;
    if (!job) {
      const detached = this.detachWorker();
      if (detached) void this.retireWorker(detached);
      return;
    }
    if (isWorkerFailure(value) && value.jobId === job.jobId && value.attempt === job.attempts) {
      this.active = null;
      this.settle(job, new SessionTranscriptWorkerError(
        value.message,
        value.code === 'file_changed'
          ? 'worker_file_changed'
          : value.code === 'resource_exhausted'
            ? 'worker_resource_exhausted'
            : 'worker_failed',
      ));
      this.pump();
      return;
    }
    const result = job.type === 'read'
      ? (isWorkerSuccess(value, job) ? value : null)
      : job.type === 'parse_digest'
        ? (isWorkerParseDigestSuccess(value, job, this.parserArtifactSha256) ? value : null)
        : job.type === 'read_page'
          ? (isWorkerPageSuccess(value, job, this.parserArtifactSha256) ? value : null)
          : (isWorkerPageFieldSuccess(value, job, this.parserArtifactSha256) ? value : null);
    if (!result || job.responseSeen) {
      this.active = null;
      this.settle(job, new SessionTranscriptWorkerError('The transcript worker sent an invalid or duplicate job response.', 'worker_protocol'));
      const detached = this.detachWorker();
      if (detached) void this.retireWorker(detached);
      return;
    }
    job.responseSeen = true;
    setImmediate(() => {
      if (this.active !== job || job.settled || !job.responseSeen) return;
      this.active = null;
      this.settle(job, result);
      this.pump();
    });
  }

  private handleWorkerFailure(worker: Worker, error: unknown): void {
    if (this.worker !== worker) return;
    reportServerError(error, { operation: 'worker', code: 'worker_failed', attempt: this.active?.attempts });
    const wasReady = this.ready;
    const detached = this.detachWorker();
    if (detached) void this.retireWorker(detached);
    if (!wasReady) {
      this.startupTimeoutRetries = 0;
      this.failAll(new SessionTranscriptWorkerError(errorMessage(error, 'The transcript worker could not start.'), 'worker_unavailable'));
      return;
    }
    this.retryOrRejectActive(new SessionTranscriptWorkerError(errorMessage(error, 'The transcript worker failed.'), 'worker_failed'));
  }

  private handleWorkerExit(worker: Worker, code: number): void {
    if (this.worker !== worker) return;
    reportServerError(undefined, { operation: 'worker', code: 'worker_failed', exit_code: code, attempt: this.active?.attempts });
    const wasReady = this.ready;
    this.detachWorker();
    if (!wasReady) {
      this.startupTimeoutRetries = 0;
      this.failAll(new SessionTranscriptWorkerError(`The transcript worker exited before startup (code ${code}).`, 'worker_unavailable'));
      return;
    }
    this.retryOrRejectActive(new SessionTranscriptWorkerError(`The transcript worker exited unexpectedly (code ${code}).`, 'worker_failed'));
  }

  private retryOrRejectActive(error: SessionTranscriptWorkerError): void {
    const active = this.active;
    this.active = null;
    if (active && !active.settled) {
      if (active.signal?.aborted) {
        this.settle(active, new SessionTranscriptWorkerError('The transcript worker job was cancelled.', 'worker_cancelled'));
      } else if (Date.now() >= active.deadlineAt) {
        this.settle(active, new SessionTranscriptWorkerError('The transcript worker timed out.', 'worker_timeout'));
      } else if (active.attempts < 1) {
        active.attempts += 1;
        active.responseSeen = false;
        this.queued.unshift(active);
      } else {
        this.settle(active, new SessionTranscriptWorkerError(error.message, 'worker_unavailable'));
      }
    }
    this.ensureWorker();
    this.pump();
  }

  private cancel(job: QueuedJob, error: SessionTranscriptWorkerError): void {
    if (job.settled) return;
    const queuedIndex = this.queued.indexOf(job);
    if (queuedIndex >= 0) {
      this.queued.splice(queuedIndex, 1);
      this.settle(job, error);
      this.maybeUnrefIdleWorker();
      return;
    }
    if (this.active !== job) return;
    this.active = null;
    this.settle(job, error);
    const detached = this.detachWorker();
    if (detached) void this.retireWorker(detached);
  }

  private settle(job: QueuedJob, result: SessionTranscriptWorkerResult | SessionTranscriptWorkerError): void {
    if (job.settled) return;
    if (result instanceof SessionTranscriptWorkerError) reportServerError(result, { operation: 'worker', attempt: job.attempts });
    job.settled = true;
    if (job.deadlineTimer) clearTimeout(job.deadlineTimer);
    if (job.onAbort) job.signal?.removeEventListener('abort', job.onAbort);
    if (result instanceof SessionTranscriptWorkerError) job.reject(result);
    else job.resolve(result);
  }

  private failAll(error: SessionTranscriptWorkerError): void {
    const active = this.active;
    this.active = null;
    if (active) this.settle(active, error);
    while (this.queued.length > 0) this.settle(this.queued.shift()!, error);
    this.maybeUnrefIdleWorker();
  }

  private detachWorker(): Worker | null {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = undefined;
    const worker = this.worker;
    this.worker = null;
    this.ready = false;
    if (this.startupTimer) clearTimeout(this.startupTimer);
    this.startupTimer = undefined;
    if (this.startupCheck) clearImmediate(this.startupCheck);
    this.startupCheck = undefined;
    return worker;
  }

  private handleStartupTimeout(worker: Worker): void {
    if (this.worker !== worker || this.ready) return;
    const hasPendingWork = !!this.active || this.queued.some((job) => !job.settled);
    if (!hasPendingWork) {
      this.startupTimeoutRetries = 0;
      const detached = this.detachWorker();
      if (detached) void this.retireWorker(detached);
      return;
    }
    if (this.startupTimeoutRetries < 1 && this.remainingBudget() > 0) {
      this.startupTimeoutRetries += 1;
      const detached = this.detachWorker();
      if (detached) void this.retireWorker(detached);
      return;
    }
    this.startupTimeoutRetries = 0;
    this.failAll(new SessionTranscriptWorkerError('The transcript worker did not start in time.', 'worker_startup_timeout'));
    const detached = this.detachWorker();
    if (detached) void this.retireWorker(detached);
  }

  private retireWorker(worker: Worker): Promise<void> {
    if (this.terminating) return this.terminating;
    worker.ref();
    const termination = Promise.resolve(worker.terminate())
      .catch(() => undefined)
      .then(() => undefined);
    this.terminating = termination;
    void termination.finally(() => {
      if (this.terminating !== termination) return;
      this.terminating = null;
      this.ensureWorker();
      this.pump();
    });
    return termination;
  }

  private maybeUnrefIdleWorker(): void {
    if (this.active || this.queued.length > 0 || !this.worker || !this.ready) return;
    this.worker.unref();
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      this.idleTimer = undefined;
      if (this.active || this.queued.length || this.closed) return;
      const idle = this.detachWorker();
      if (idle) void this.retireWorker(idle);
    }, this.idleTimeoutMs);
    this.idleTimer.unref();
  }
}

let defaultWorkerClient: SessionTranscriptWorkerClient | null = null;

export function runSessionTranscriptWorkerProbe(input: SessionTranscriptWorkerInput): Promise<SessionTranscriptWorkerSuccess> {
  defaultWorkerClient ??= new SessionTranscriptWorkerClient();
  return defaultWorkerClient.run(input);
}

/** Test-only cleanup so a persistent worker cannot outlive a verifier process. */
export async function shutdownSessionTranscriptWorkersForTests(): Promise<void> {
  const client = defaultWorkerClient;
  defaultWorkerClient = null;
  await client?.close();
}
