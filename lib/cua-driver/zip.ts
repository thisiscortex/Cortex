import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import type { CuaDriverArchivePolicy, CuaDriverArtifact } from './runtime-manifest';
import { cuaDriverWorkerModuleAnchor } from './worker-module-anchor';

// Bounded ZIP inspection and worker-isolated extraction, the format counterpart
// to this directory's tar.gz path in archive.ts. Windows is the only platform
// whose upstream cua-driver artifact ships as a .zip; the two formats share
// archive.ts's staging, artifact-identity and post-extraction tree checks and
// differ only in how members are enumerated and written.
//
// The structural difference from tar matters for how this is written. tar is a
// stream: the same sequential pass that hashes the bytes also yields members,
// so inspection and extraction can each re-read it front to back. A zip's
// directory lives at the *end* of the file and members are seeked to, so a
// hostile archive could disagree between its central directory and its local
// headers. This module therefore never lets the extraction step re-derive
// anything from archive bytes: inspection validates the central directory once
// and hands the worker an explicit, already-stripped entry plan. Any member the
// worker encounters that is not in that plan is a hard failure.
//
// Cortex-side checks that yauzl does not make (verified against yauzl 2.10.0's
// own source, not assumed): it validates entry *sizes* but never the CRC-32 of
// decompressed data, and its default `strictFileNames: false` deliberately
// tolerates backslashes in member names. Both are handled here.

const ZIP_WORKER_MODULE_ANCHOR = cuaDriverWorkerModuleAnchor();

type ExtractedEntryType = 'file' | 'directory' | 'symlink';

interface InspectedEntry {
  archivePath: string;
  extractedPath: string | null;
  type: ExtractedEntryType | 'metadata';
  size: number;
  mode: number;
  linkTarget: string | null;
}

export interface CuaDriverZipInspection {
  entries: InspectedEntry[];
  extractedEntryCount: number;
  declaredUncompressedBytes: number;
  archiveBytes: number;
  archiveSha256: string;
  /** Explicit, already-validated extraction plan handed to the worker. */
  plan: ZipPlanEntry[];
}

export interface ZipPlanEntry {
  archivePath: string;
  extractedPath: string;
  type: 'file' | 'directory';
  size: number;
  mode: number;
  crc32: number;
}

export class CuaDriverZipError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
    this.name = 'CuaDriverZipError';
  }
}

function zipError(message: string, code: string): never {
  throw new CuaDriverZipError(message, code);
}

/**
 * Member names must be printable ASCII.
 *
 * This is stricter than archive.ts's control-character rejection, and it has to
 * be. A zip member name is only UTF-8 when the entry sets general-purpose bit
 * 11; otherwise the format specifies CP437, and yauzl decodes it as such. CP437
 * maps the C0 range to *printable* glyphs -- 0x01 becomes U+263A -- so a raw
 * control byte in a member name arrives here already laundered into something a
 * control-character test cannot see. Rather than trying to reconstruct the
 * pre-decode bytes, this refuses the whole ambiguous space: every pinned
 * cua-driver artifact names its members in plain ASCII, so nothing legitimate
 * is lost and no member name can depend on which code page decoded it.
 */
function isPrintableAscii(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code > 0x7e) return false;
  }
  return true;
}

/** Independent copy of archive.ts's path normalization: the two formats must
 * agree on what an unsafe member name is, but neither may quietly inherit a
 * relaxation made for the other. */
function normalizeArchivePath(value: string): string {
  if (!value || !isPrintableAscii(value) || value.includes('\\') || path.posix.isAbsolute(value)) {
    return zipError('The cua-driver archive contains an unsafe path.', 'archive_path_invalid');
  }
  const trimmed = value.replace(/\/+$/, '');
  if (!trimmed) return zipError('The cua-driver archive contains an empty path.', 'archive_path_invalid');
  const parts = trimmed.split('/');
  if (parts.some((part) => !part || part === '.' || part === '..')) {
    return zipError('The cua-driver archive contains path traversal.', 'archive_path_invalid');
  }
  // A drive-relative or UNC-flavoured name is meaningless as a POSIX archive
  // path and dangerous once joined on Windows, where this format is used.
  if (/^[A-Za-z]:/.test(parts[0])) {
    return zipError('The cua-driver archive contains a drive-qualified path.', 'archive_path_invalid');
  }
  return parts.join('/');
}

function strippedPath(archivePath: string, stripComponents: number): string | null {
  const parts = archivePath.split('/');
  if (parts.length <= stripComponents) return null;
  return parts.slice(stripComponents).join('/');
}

/** Only stored and deflated members. Anything else (bzip2, LZMA, zstd, PPMd)
 * would hand decompression to a code path this policy has not reviewed. */
const ALLOWED_COMPRESSION_METHODS = new Set([0, 8]);

function sameFileIdentity(left: fs.Stats, right: fs.Stats): boolean {
  if (left.dev !== right.dev) return false;
  if (left.ino !== 0 || right.ino !== 0) return left.ino === right.ino;
  return left.birthtimeMs === right.birthtimeMs && left.size === right.size;
}

interface YauzlEntry {
  fileName: string;
  compressionMethod: number;
  generalPurposeBitFlag: number;
  externalFileAttributes: number;
  uncompressedSize: number;
  compressedSize: number;
  crc32: number;
}

interface YauzlZipFile {
  readEntry(): void;
  close(): void;
  on(event: 'entry', listener: (entry: YauzlEntry) => void): void;
  on(event: 'end', listener: () => void): void;
  on(event: 'error', listener: (error: Error) => void): void;
}

function openZipFromFd(archiveFd: number): Promise<YauzlZipFile> {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const yauzl = require('yauzl') as {
    fromFd: (fd: number, options: object, callback: (error: Error | null, zipfile: YauzlZipFile) => void) => void;
  };
  return new Promise((resolve, reject) => {
    yauzl.fromFd(
      archiveFd,
      // autoClose false: archive.ts owns this descriptor and re-stats it after
      // extraction to prove the artifact never changed underneath us.
      { lazyEntries: true, autoClose: false, decodeStrings: true, validateEntrySizes: true, strictFileNames: true },
      (error, zipfile) => {
        if (error || !zipfile) reject(error || new Error('zip open failed'));
        else resolve(zipfile);
      },
    );
  });
}

/** Sequential positional read of the whole artifact: the byte count and digest
 * that archive.ts matches against the pinned artifact. Positional so it never
 * disturbs the same descriptor's seek position for yauzl's random access. */
function hashArchive(archiveFd: number, size: number): { bytes: number; sha256: string } {
  const buffer = Buffer.allocUnsafe(Math.max(1, Math.min(1024 * 1024, size)));
  const hash = crypto.createHash('sha256');
  let position = 0;
  while (position < size) {
    const requested = Math.min(buffer.length, size - position);
    const bytesRead = fs.readSync(archiveFd, buffer, 0, requested, position);
    if (bytesRead < 1) return zipError('The cua-driver archive ended early.', 'archive_artifact_mismatch');
    hash.update(buffer.subarray(0, bytesRead));
    position += bytesRead;
  }
  return { bytes: position, sha256: hash.digest('hex') };
}

export async function inspectCuaDriverZip(
  archivePath: string,
  policy: CuaDriverArchivePolicy,
  options: { signal?: AbortSignal; archiveFd: number },
): Promise<CuaDriverZipInspection> {
  if (options.signal?.aborted) {
    return zipError('The cua-driver archive operation was cancelled.', 'operation_cancelled');
  }
  const stat = fs.fstatSync(options.archiveFd);
  if (!stat.isFile() || stat.size < 1) {
    return zipError('The cua-driver archive is not a regular file.', 'archive_file_invalid');
  }

  const hashed = hashArchive(options.archiveFd, stat.size);

  const zipfile = await openZipFromFd(options.archiveFd);
  const entries: InspectedEntry[] = [];
  const plan: ZipPlanEntry[] = [];
  const extractedNames = new Set<string>();
  const caseFoldedNames = new Map<string, string>();
  const archiveNames = new Set<string>();
  let count = 0;
  let declaredUncompressedBytes = 0;

  const inspectEntry = (entry: YauzlEntry): void => {
    count += 1;
    if (count > policy.maxEntries) {
      return zipError('The cua-driver archive exceeds its member limit.', 'archive_member_limit');
    }
    if ((entry.generalPurposeBitFlag & 0x1) !== 0) {
      return zipError('The cua-driver archive contains an encrypted member.', 'archive_encrypted');
    }
    if (!ALLOWED_COMPRESSION_METHODS.has(entry.compressionMethod)) {
      return zipError('The cua-driver archive uses an unsupported compression method.', 'archive_compression_unsupported');
    }
    if (!Number.isSafeInteger(entry.uncompressedSize) || entry.uncompressedSize < 0) {
      return zipError('The cua-driver archive contains an invalid member size.', 'archive_invalid');
    }
    declaredUncompressedBytes += entry.uncompressedSize;
    if (!Number.isSafeInteger(declaredUncompressedBytes) || declaredUncompressedBytes > policy.maxUncompressedBytes) {
      return zipError('The cua-driver archive exceeds its extraction size limit.', 'archive_size_limit');
    }

    const isDirectory = entry.fileName.endsWith('/');
    const archivePathValue = normalizeArchivePath(entry.fileName);
    if (archiveNames.has(archivePathValue)) {
      return zipError('The cua-driver archive contains a duplicate path.', 'archive_duplicate_path');
    }
    archiveNames.add(archivePathValue);

    // Unix mode lives in the high 16 bits of the external attributes. A zip
    // written on Windows leaves these zero, which is why a symlink can only
    // ever be an explicitly-approved exception rather than the default.
    const unixMode = (entry.externalFileAttributes >>> 16) & 0xffff;
    if ((unixMode & 0xf000) === 0xa000) {
      // No win32 target approves any symlink, and the policy's allowlist is the
      // only thing that could. Refusing here keeps the plan free of link
      // entries entirely, so the worker never writes one.
      return zipError('The cua-driver archive contains an unapproved symlink.', 'archive_symlink_unapproved');
    }
    if (unixMode !== 0 && (unixMode & 0xf000) !== 0x8000 && (unixMode & 0xf000) !== 0x4000) {
      return zipError('The cua-driver archive contains a special file.', 'archive_special_file');
    }

    const type: ExtractedEntryType = isDirectory ? 'directory' : 'file';
    if (isDirectory && entry.uncompressedSize !== 0) {
      return zipError('The cua-driver archive contains a directory with content.', 'archive_invalid');
    }
    const extractedPath = strippedPath(archivePathValue, policy.stripComponents);
    if (extractedPath) {
      if (extractedNames.has(extractedPath)) {
        return zipError('The cua-driver archive contains a duplicate path.', 'archive_duplicate_path');
      }
      // Windows and macOS both resolve paths case-insensitively, so two members
      // differing only in case would silently overwrite one another.
      const folded = extractedPath.toLocaleLowerCase('en-US');
      const collision = caseFoldedNames.get(folded);
      if (collision && collision !== extractedPath) {
        return zipError('The cua-driver archive contains a case-folding path collision.', 'archive_case_collision');
      }
      extractedNames.add(extractedPath);
      caseFoldedNames.set(folded, extractedPath);
      plan.push({
        archivePath: archivePathValue,
        extractedPath,
        type,
        size: entry.uncompressedSize,
        mode: unixMode,
        crc32: entry.crc32 >>> 0,
      });
    }
    entries.push({
      archivePath: archivePathValue,
      extractedPath,
      type,
      size: entry.uncompressedSize,
      mode: unixMode,
      linkTarget: null,
    });
  };

  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const fail = (error: unknown): void => {
      if (settled) return;
      settled = true;
      options.signal?.removeEventListener('abort', onAbort);
      reject(error instanceof CuaDriverZipError
        ? error
        : new CuaDriverZipError('The cua-driver archive could not be inspected.', 'archive_invalid'));
    };
    const onAbort = (): void => {
      fail(new CuaDriverZipError('The cua-driver archive operation was cancelled.', 'operation_cancelled'));
    };
    options.signal?.addEventListener('abort', onAbort, { once: true });
    if (options.signal?.aborted) return onAbort();

    zipfile.on('error', fail);
    zipfile.on('entry', (entry) => {
      if (settled) return;
      try {
        inspectEntry(entry);
        zipfile.readEntry();
      } catch (error) {
        fail(error);
      }
    });
    zipfile.on('end', () => {
      if (settled) return;
      settled = true;
      options.signal?.removeEventListener('abort', onAbort);
      resolve();
    });
    zipfile.readEntry();
  });

  const finalStat = fs.fstatSync(options.archiveFd);
  if (
    hashed.bytes !== stat.size
    || !sameFileIdentity(stat, finalStat)
    || finalStat.size !== stat.size
    || finalStat.mtimeMs !== stat.mtimeMs
    || finalStat.ctimeMs !== stat.ctimeMs
  ) {
    return zipError('The cua-driver archive changed while it was inspected.', 'archive_artifact_mismatch');
  }
  if (declaredUncompressedBytes !== policy.expectedUncompressedBytes) {
    return zipError('The cua-driver archive does not match its exact expansion size.', 'archive_size_mismatch');
  }
  return {
    entries,
    extractedEntryCount: plan.length,
    declaredUncompressedBytes,
    archiveBytes: hashed.bytes,
    archiveSha256: hashed.sha256,
    plan,
  };
}

// The extraction worker. Same isolation contract as archive.ts's tar worker:
// a separate thread with hard heap limits, a single structured message out,
// and no ability to widen its own plan.
const ZIP_EXTRACTION_WORKER_SOURCE = String.raw`
'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const { parentPort, workerData } = require('node:worker_threads');
if (typeof workerData.moduleSearchAnchor !== 'string' || !path.isAbsolute(workerData.moduleSearchAnchor)) {
  throw new Error('The cua-driver zip worker module anchor is invalid.');
}
const runtimeRequire = createRequire(workerData.moduleSearchAnchor);
const yauzl = runtimeRequire('yauzl');

const fail = (code, message) => {
  const error = new Error(message);
  error.cuaDriverCode = code;
  throw error;
};

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();
const crc32Update = (crc, chunk) => {
  let value = crc ^ -1;
  for (let i = 0; i < chunk.length; i += 1) value = (value >>> 8) ^ CRC_TABLE[(value ^ chunk[i]) & 0xff];
  return (value ^ -1) >>> 0;
};

const identityMatches = () => {
  const stat = fs.fstatSync(workerData.archiveFd);
  return stat.dev === workerData.expectedDevice
    && (stat.ino === 0 || workerData.expectedInode === 0 || stat.ino === workerData.expectedInode)
    && stat.size === workerData.expectedBytes
    && stat.mtimeMs === workerData.expectedMtimeMs
    && stat.ctimeMs === workerData.expectedCtimeMs;
};

const hashArchive = () => {
  const buffer = Buffer.allocUnsafe(Math.max(1, Math.min(1024 * 1024, workerData.expectedBytes)));
  const hash = crypto.createHash('sha256');
  let position = 0;
  while (position < workerData.expectedBytes) {
    const requested = Math.min(buffer.length, workerData.expectedBytes - position);
    const bytesRead = fs.readSync(workerData.archiveFd, buffer, 0, requested, position);
    if (bytesRead < 1) fail('archive_artifact_mismatch', 'The cua-driver archive changed during extraction.');
    hash.update(buffer.subarray(0, bytesRead));
    position += bytesRead;
  }
  return { bytes: position, sha256: hash.digest('hex') };
};

// Resolve strictly inside the destination. The plan was validated before it got
// here, but the write step re-proves containment rather than trusting it.
const resolveInside = (root, relative) => {
  const absolute = path.resolve(root, ...relative.split('/'));
  if (absolute !== root && !absolute.startsWith(root + path.sep)) {
    fail('archive_extract_failed', 'The cua-driver archive escaped its destination.');
  }
  return absolute;
};

const run = async () => {
  if (!identityMatches()) fail('archive_artifact_mismatch', 'The cua-driver archive changed during extraction.');
  const verified = hashArchive();
  if (verified.bytes !== workerData.expectedBytes || verified.sha256 !== workerData.expectedSha256 || !identityMatches()) {
    fail('archive_artifact_mismatch', 'The cua-driver archive changed during extraction.');
  }

  const planByArchivePath = new Map(workerData.plan.map((entry) => [entry.archivePath, entry]));
  const written = new Set();

  // Directories first, deepest last, so a file never races its parent.
  for (const entry of workerData.plan.filter((e) => e.type === 'directory').sort((a, b) => a.extractedPath.length - b.extractedPath.length)) {
    fs.mkdirSync(resolveInside(workerData.destination, entry.extractedPath), { recursive: true, mode: 0o700 });
  }

  const zipfile = await new Promise((resolve, reject) => {
    yauzl.fromFd(
      workerData.archiveFd,
      { lazyEntries: true, autoClose: false, decodeStrings: true, validateEntrySizes: true, strictFileNames: true },
      (error, file) => (error ? reject(error) : resolve(file)),
    );
  });

  await new Promise((resolve, reject) => {
    let settled = false;
    const done = (error) => {
      if (settled) return;
      settled = true;
      if (error) reject(error); else resolve();
    };
    zipfile.on('error', done);
    zipfile.on('end', () => done(null));
    zipfile.on('entry', (entry) => {
      let planned;
      try {
        const normalized = entry.fileName.replace(/\/+$/, '');
        planned = planByArchivePath.get(normalized);
        // Every member the central directory offered was accounted for during
        // inspection. One that is not in the plan means the two disagree.
        if (!planned) fail('archive_extract_failed', 'The cua-driver archive contains an unplanned member.');
        if (planned.type === 'directory') { zipfile.readEntry(); return; }
        if (written.has(planned.extractedPath)) fail('archive_extract_failed', 'The cua-driver archive repeated a member.');
      } catch (error) { done(error); return; }

      const absolute = resolveInside(workerData.destination, planned.extractedPath);
      fs.mkdirSync(path.dirname(absolute), { recursive: true, mode: 0o700 });
      zipfile.openReadStream(entry, (error, readStream) => {
        if (error) { done(error); return; }
        // 'wx' refuses to follow or clobber anything already at the path.
        const out = fs.createWriteStream(absolute, { flags: 'wx', mode: 0o600 });
        let bytes = 0;
        let crc = 0;
        readStream.on('data', (chunk) => { bytes += chunk.length; crc = crc32Update(crc, chunk); });
        readStream.on('error', done);
        out.on('error', done);
        out.on('close', () => {
          try {
            // Size and CRC can only be judged once the member is fully written,
            // so a rejected member exists on disk for an instant. Remove it
            // before failing: the caller discards staging anyway, but a failed
            // extraction must never leave a half-verified binary sitting at the
            // exact path a later step would look for.
            if (bytes !== planned.size || crc !== planned.crc32) {
              try { fs.unlinkSync(absolute); } catch (_) { /* the failure below is what matters */ }
              if (bytes !== planned.size) fail('archive_extract_failed', 'An extracted cua-driver file has an unexpected size.');
              fail('archive_extract_failed', 'An extracted cua-driver file failed its CRC-32 check.');
            }
            written.add(planned.extractedPath);
            zipfile.readEntry();
          } catch (err) { done(err); }
        });
        readStream.pipe(out);
      });
    });
    zipfile.readEntry();
  });

  const expectedFiles = workerData.plan.filter((entry) => entry.type === 'file');
  if (written.size !== expectedFiles.length) {
    fail('archive_extract_failed', 'The cua-driver archive did not yield every planned member.');
  }
  const extracted = hashArchive();
  if (extracted.bytes !== workerData.expectedBytes || extracted.sha256 !== workerData.expectedSha256 || !identityMatches()) {
    fail('archive_artifact_mismatch', 'The cua-driver archive changed during extraction.');
  }
  return extracted;
};

run().then(
  (extracted) => {
    parentPort.postMessage({ ok: true, archiveBytes: extracted.bytes, archiveSha256: extracted.sha256 });
    parentPort.close();
  },
  (error) => {
    const allowedCodes = new Set(['archive_artifact_mismatch', 'archive_extract_failed', 'archive_invalid']);
    const code = error && allowedCodes.has(error.cuaDriverCode) ? error.cuaDriverCode : 'archive_extract_failed';
    parentPort.postMessage({
      ok: false,
      code,
      message: error && error.message ? String(error.message) : 'The cua-driver archive could not be extracted.',
    });
    parentPort.close();
  },
);
`;

type ZipWorkerMessage =
  | { ok: true; archiveBytes: number; archiveSha256: string }
  | { ok: false; code: 'archive_artifact_mismatch' | 'archive_extract_failed' | 'archive_invalid'; message: string };

function isZipWorkerMessage(value: unknown): value is ZipWorkerMessage {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  if (record.ok === true) {
    return Object.keys(record).length === 3
      && Number.isSafeInteger(record.archiveBytes)
      && typeof record.archiveSha256 === 'string'
      && /^[a-f0-9]{64}$/.test(record.archiveSha256);
  }
  return record.ok === false
    && Object.keys(record).length === 3
    && (record.code === 'archive_artifact_mismatch' || record.code === 'archive_extract_failed' || record.code === 'archive_invalid')
    && typeof record.message === 'string';
}

export async function runZipExtractionWorker(options: {
  archiveFd: number;
  destination: string;
  plan: ZipPlanEntry[];
  expectedBytes: number;
  expectedSha256: string;
  expectedDevice: number;
  expectedInode: number;
  expectedMtimeMs: number;
  expectedCtimeMs: number;
  signal?: AbortSignal;
  timeoutMs: number;
}): Promise<{ archiveBytes: number; archiveSha256: string }> {
  if (options.signal?.aborted) {
    return zipError('The cua-driver archive operation was cancelled.', 'operation_cancelled');
  }
  return new Promise((resolve, reject) => {
    let message: ZipWorkerMessage | null = null;
    let messageCount = 0;
    let workerFailure: Error | null = null;
    let terminationCode: 'operation_cancelled' | 'archive_extract_timeout' | null = null;
    const worker = new Worker(ZIP_EXTRACTION_WORKER_SOURCE, {
      eval: true,
      workerData: {
        archiveFd: options.archiveFd,
        destination: path.resolve(options.destination),
        plan: options.plan,
        expectedBytes: options.expectedBytes,
        expectedSha256: options.expectedSha256,
        expectedDevice: options.expectedDevice,
        expectedInode: options.expectedInode,
        expectedMtimeMs: options.expectedMtimeMs,
        expectedCtimeMs: options.expectedCtimeMs,
        moduleSearchAnchor: ZIP_WORKER_MODULE_ANCHOR,
      },
      resourceLimits: { maxOldGenerationSizeMb: 256, maxYoungGenerationSizeMb: 32, stackSizeMb: 8 },
    });

    const terminate = (code: 'operation_cancelled' | 'archive_extract_timeout'): void => {
      if (terminationCode) return;
      terminationCode = code;
      void worker.terminate().catch((error: unknown) => {
        workerFailure = error instanceof Error ? error : new Error('The cua-driver extraction worker could not be terminated.');
      });
    };
    const onAbort = (): void => terminate('operation_cancelled');
    const timer = setTimeout(() => terminate('archive_extract_timeout'), options.timeoutMs);
    timer.unref?.();
    options.signal?.addEventListener('abort', onAbort, { once: true });
    if (options.signal?.aborted) onAbort();

    worker.on('message', (value: unknown) => {
      messageCount += 1;
      if (messageCount === 1 && isZipWorkerMessage(value)) message = value;
    });
    worker.once('error', (error) => { workerFailure = error; });
    worker.once('exit', (exitCode) => {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
      if (terminationCode === 'operation_cancelled') {
        reject(new CuaDriverZipError('The cua-driver archive operation was cancelled.', terminationCode));
        return;
      }
      if (terminationCode === 'archive_extract_timeout') {
        reject(new CuaDriverZipError('The cua-driver archive extraction timed out.', terminationCode));
        return;
      }
      if (workerFailure || exitCode !== 0 || messageCount !== 1 || !message) {
        reject(new CuaDriverZipError('The cua-driver archive extraction worker failed.', 'archive_extract_failed'));
        return;
      }
      if (!message.ok) {
        reject(new CuaDriverZipError(message.message, message.code));
        return;
      }
      resolve({ archiveBytes: message.archiveBytes, archiveSha256: message.archiveSha256 });
    });
  });
}

export type { CuaDriverArchivePolicy, CuaDriverArtifact };
