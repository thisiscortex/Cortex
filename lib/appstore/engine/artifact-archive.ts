import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { Parser, type ReadEntry } from 'tar';
import type { AppArchivePolicy, AppArtifact } from '../artifact-descriptor';
import { ensureOwnerDirectory, isDirectoryEmpty, resolveInside } from './artifact-fs';

// The packaged Next server runs as an Electron utility process but only reads
// unpacked standalone files. Artifact payloads may themselves contain an
// app.asar file, which must remain an ordinary file during and after extraction.
if (process.versions.electron) {
  (process as NodeJS.Process & { noAsar?: boolean }).noAsar = true;
}

// Resolve worker-only dependencies from the real Node entrypoint at runtime.
// A literal `require.resolve('tar')` is rewritten by Next/Webpack to its numeric
// module ID, which is meaningless inside an eval worker using Node's require.
// Electron sets argv[1] to app.asar in packaged builds; createRequire treats
// that archive as package metadata and fails before extraction can begin.
export function archiveWorkerModuleAnchor(cwd = process.cwd()): string {
  return path.resolve(cwd, 'package.json');
}

const ARCHIVE_WORKER_MODULE_ANCHOR = archiveWorkerModuleAnchor();

type ExtractedEntryType = 'file' | 'directory' | 'symlink';

interface InspectedEntry {
  archivePath: string;
  extractedPath: string | null;
  type: ExtractedEntryType | 'metadata';
  size: number;
  mode: number;
  linkTarget: string | null;
}

export interface ArtifactArchiveInspection {
  entries: InspectedEntry[];
  extractedEntryCount: number;
  declaredUncompressedBytes: number;
  archiveBytes: number;
  archiveSha256: string;
}

type ExtractionWorkerMessage =
  | {
    ok: true;
    archiveBytes: number;
    archiveSha256: string;
  }
  | {
    ok: false;
    code: 'archive_artifact_mismatch' | 'archive_extract_failed' | 'archive_invalid';
    message: string;
  };

export class ArtifactArchiveError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
    this.name = 'ArtifactArchiveError';
  }
}

function archiveError(message: string, code: string): never {
  throw new ArtifactArchiveError(message, code);
}

function sameFileIdentity(left: fs.Stats, right: fs.Stats): boolean {
  if (left.dev !== right.dev) return false;
  if (left.ino !== 0 || right.ino !== 0) return left.ino === right.ino;
  return left.birthtimeMs === right.birthtimeMs && left.size === right.size;
}

function openArchiveNoFollow(filePath: string): { fd: number; stat: fs.Stats } {
  let before: fs.Stats;
  try {
    before = fs.lstatSync(filePath);
  } catch {
    return archiveError('The App Store archive is not a safe regular file.', 'archive_file_invalid');
  }
  if (!before.isFile() || before.isSymbolicLink()) {
    return archiveError('The App Store archive is not a safe regular file.', 'archive_file_invalid');
  }
  let fd: number | undefined;
  let transferred = false;
  try {
    fd = fs.openSync(filePath, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    const opened = fs.fstatSync(fd);
    const after = fs.lstatSync(filePath);
    if (
      !opened.isFile()
      || !after.isFile()
      || after.isSymbolicLink()
      || !sameFileIdentity(before, opened)
      || !sameFileIdentity(opened, after)
    ) {
      return archiveError('The App Store archive changed while it was opened.', 'archive_file_invalid');
    }
    transferred = true;
    return { fd, stat: opened };
  } catch (error) {
    if (error instanceof ArtifactArchiveError) throw error;
    return archiveError('The App Store archive is not a safe regular file.', 'archive_file_invalid');
  } finally {
    if (fd !== undefined && !transferred) {
      try { fs.closeSync(fd); } catch { /* already closed */ }
    }
  }
}

function normalizeArchivePath(value: string): string {
  if (!value || value.includes('\u0000') || value.includes('\\') || path.posix.isAbsolute(value)) {
    return archiveError('The App Store archive contains an unsafe path.', 'archive_path_invalid');
  }
  const trimmed = value.replace(/\/+$/, '');
  if (!trimmed) return archiveError('The App Store archive contains an empty path.', 'archive_path_invalid');
  const parts = trimmed.split('/');
  if (parts.some((part) => !part || part === '.' || part === '..')) {
    return archiveError('The App Store archive contains path traversal.', 'archive_path_invalid');
  }
  return parts.join('/');
}

function strippedPath(archivePath: string, stripComponents: number): string | null {
  const parts = archivePath.split('/');
  if (parts.length <= stripComponents) return null;
  return parts.slice(stripComponents).join('/');
}

function entryType(entry: ReadEntry): ExtractedEntryType | 'metadata' {
  if (entry.meta) return 'metadata';
  if (entry.type === 'File' || entry.type === 'OldFile' || entry.type === 'ContiguousFile') return 'file';
  if (entry.type === 'Directory' || entry.type === 'GNUDumpDir') return 'directory';
  if (entry.type === 'SymbolicLink') return 'symlink';
  if (entry.type === 'Link') return archiveError('The App Store archive contains a hard link.', 'archive_hardlink');
  if (
    entry.type === 'CharacterDevice'
    || entry.type === 'BlockDevice'
    || entry.type === 'FIFO'
    || entry.type === 'SparseFile'
  ) {
    return archiveError('The App Store archive contains a special file.', 'archive_special_file');
  }
  return archiveError(`The App Store archive contains unsupported entry type ${entry.type}.`, 'archive_entry_unsupported');
}

function symlinkTargetInsideArchive(archivePath: string, target: string): boolean {
  if (!target || target.includes('\\') || path.posix.isAbsolute(target)) return false;
  const root = '/__appstore_archive_root__';
  const resolved = path.posix.resolve(root, path.posix.dirname(archivePath), target);
  return resolved.startsWith(`${root}/`);
}

function allowedSymlinkMap(policy: AppArchivePolicy): Map<string, string> {
  return new Map(policy.allowedSymlinks.map((entry) => [entry.path, entry.target]));
}

export async function inspectArtifactTarGz(
  archivePath: string,
  policy: AppArchivePolicy,
  options: { signal?: AbortSignal; archiveFd?: number } = {},
): Promise<ArtifactArchiveInspection> {
  if (options.signal?.aborted) {
    return archiveError('The App Store archive operation was cancelled.', 'operation_cancelled');
  }
  const owned = options.archiveFd === undefined ? openArchiveNoFollow(archivePath) : null;
  const archiveFd = options.archiveFd ?? owned!.fd;
  const stat = owned?.stat ?? fs.fstatSync(archiveFd);
  if (!stat.isFile() || stat.size < 1) {
    if (owned) fs.closeSync(archiveFd);
    return archiveError('The App Store archive is not a regular file.', 'archive_file_invalid');
  }
  try {
  const links = allowedSymlinkMap(policy);
  const seenLinks = new Set<string>();
  const extractedNames = new Set<string>();
  const caseFoldedNames = new Map<string, string>();
  const symlinkExtractedPaths = new Set<string>();
  const entries: InspectedEntry[] = [];
  let count = 0;
  let declaredUncompressedBytes = 0;
  let archiveBytes = 0;
  const archiveHash = crypto.createHash('sha256');

  const inspectEntry = (entry: ReadEntry): void => {
    count += 1;
    if (count > policy.maxEntries) {
      return archiveError('The App Store archive exceeds its member limit.', 'archive_member_limit');
    }
    if (!Number.isSafeInteger(entry.size) || entry.size < 0) {
      return archiveError('The App Store archive contains an invalid member size.', 'archive_invalid');
    }
    declaredUncompressedBytes += entry.size;
    if (!Number.isSafeInteger(declaredUncompressedBytes) || declaredUncompressedBytes > policy.maxUncompressedBytes) {
      return archiveError('The App Store archive exceeds its extraction size limit.', 'archive_size_limit');
    }
    const archivePath = normalizeArchivePath(entry.path);
    const type = entryType(entry);
    const extractedPath = type === 'metadata'
      ? null
      : strippedPath(archivePath, policy.stripComponents);
    if (extractedPath) {
      if (extractedNames.has(extractedPath)) {
        return archiveError('The App Store archive contains a duplicate path.', 'archive_duplicate_path');
      }
      const folded = extractedPath.toLocaleLowerCase('en-US');
      const collision = caseFoldedNames.get(folded);
      if (collision && collision !== extractedPath) {
        return archiveError('The App Store archive contains a case-folding path collision.', 'archive_case_collision');
      }
      extractedNames.add(extractedPath);
      caseFoldedNames.set(folded, extractedPath);
      for (const symlinkPath of symlinkExtractedPaths) {
        if (extractedPath.startsWith(`${symlinkPath}/`)) {
          return archiveError('The App Store archive writes through a symlink.', 'archive_symlink_traversal');
        }
      }
    }
    let linkTarget: string | null = null;
    if (type === 'symlink') {
      linkTarget = entry.linkpath || '';
      if (!extractedPath || !symlinkTargetInsideArchive(archivePath, linkTarget)) {
        return archiveError('The App Store archive contains an escaping symlink.', 'archive_symlink_escape');
      }
      if (links.get(archivePath) !== linkTarget) {
        return archiveError('The App Store archive contains an unapproved symlink.', 'archive_symlink_unapproved');
      }
      seenLinks.add(archivePath);
      symlinkExtractedPaths.add(extractedPath);
    }
    entries.push({
      archivePath,
      extractedPath,
      type,
      size: entry.size,
      mode: entry.mode || 0,
      linkTarget,
    });
  };

  // `tar.list({ file, onReadEntry })` invokes the callback from an event
  // listener. Throwing from that listener can escape the command's Promise,
  // so drive the parser explicitly and abort both streams on the first policy
  // violation. This also stops decompression as soon as a member or byte cap
  // is exceeded instead of scanning the rest of a hostile archive.
  await new Promise<void>((resolve, reject) => {
    let settled = false;
    let stopping = false;
    let pendingFailure: ArtifactArchiveError | null = null;
    let input: fs.ReadStream;
    let parser: Parser;

    const onAbort = (): void => {
      fail(new ArtifactArchiveError('The App Store archive operation was cancelled.', 'operation_cancelled'));
    };

    const fail = (error: unknown): void => {
      if (settled || stopping) return;
      stopping = true;
      options.signal?.removeEventListener('abort', onAbort);
      pendingFailure = error instanceof ArtifactArchiveError
        ? error
        : new ArtifactArchiveError('The App Store archive could not be inspected.', 'archive_invalid');
      // The descriptor is shared with the extraction pass. Do not reject (and
      // let the caller close/reuse it) until the read stream has fully stopped.
      input.once('close', () => {
        if (settled) return;
        settled = true;
        reject(pendingFailure!);
      });
      input.destroy();
      try {
        parser.abort(pendingFailure);
      } catch {
        // The parser may already be unwinding the event that reported the
        // error. The original policy error remains the authoritative result.
      }
    };

    parser = new Parser({
      strict: true,
      onReadEntry: (entry: ReadEntry) => {
        try {
          inspectEntry(entry);
        } catch (error) {
          fail(error);
        } finally {
          entry.resume();
        }
      },
    });
    input = fs.createReadStream(archivePath, {
      fd: archiveFd,
      autoClose: false,
      start: 0,
      end: stat.size - 1,
    });
    options.signal?.addEventListener('abort', onAbort, { once: true });
    if (options.signal?.aborted) onAbort();

    parser.on('warn', (_code: string, message: string) => {
      fail(new ArtifactArchiveError(`The App Store archive is invalid: ${String(message)}`, 'archive_invalid'));
    });
    parser.on('error', fail);
    parser.on('end', () => {
      if (settled) return;
      settled = true;
      options.signal?.removeEventListener('abort', onAbort);
      resolve();
    });
    input.on('error', fail);
    input.on('data', (chunk) => {
      if (settled) return;
      try {
        archiveBytes += chunk.length;
        archiveHash.update(chunk);
        if (!parser.write(chunk)) {
          input.pause();
          parser.once('drain', () => {
            if (!settled) input.resume();
          });
        }
      } catch (error) {
        fail(error);
      }
    });
    input.on('end', () => {
      if (settled) return;
      try {
        parser.end();
      } catch (error) {
        fail(error);
      }
    });
  });

  const finalStat = fs.fstatSync(archiveFd);
  if (
    archiveBytes !== stat.size
    || !sameFileIdentity(stat, finalStat)
    || finalStat.size !== stat.size
    || finalStat.mtimeMs !== stat.mtimeMs
    || finalStat.ctimeMs !== stat.ctimeMs
  ) {
    return archiveError('The App Store archive changed while it was inspected.', 'archive_artifact_mismatch');
  }

  if (seenLinks.size !== links.size || [...links.keys()].some((linkPath) => !seenLinks.has(linkPath))) {
    return archiveError('The App Store archive is missing an expected symlink.', 'archive_symlink_missing');
  }
  if (declaredUncompressedBytes !== policy.expectedUncompressedBytes) {
    return archiveError('The App Store archive does not match its exact expansion size.', 'archive_size_mismatch');
  }
  // A link declared after a child path is just as dangerous as one declared
  // before it; check the complete effective path set after the scan as well.
  for (const symlinkPath of symlinkExtractedPaths) {
    if ([...extractedNames].some((name) => name.startsWith(`${symlinkPath}/`))) {
      return archiveError('The App Store archive writes through a symlink.', 'archive_symlink_traversal');
    }
  }
  return {
    entries,
    extractedEntryCount: entries.filter((entry) => entry.extractedPath !== null && entry.type !== 'metadata').length,
    declaredUncompressedBytes,
    archiveBytes,
    archiveSha256: archiveHash.digest('hex'),
  };
  } finally {
    if (owned) {
      try { fs.closeSync(archiveFd); } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EBADF') throw error;
      }
    }
  }
}

const EXTRACTION_WORKER_SOURCE = String.raw`
'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const { parentPort, workerData } = require('node:worker_threads');
// Electron patches fs to traverse *.asar paths. During extraction app.asar is
// an ordinary destination file and is temporarily incomplete, so that patch
// misreads it as an archive and aborts with "Invalid package".
process.noAsar = true;
if (typeof workerData.moduleSearchAnchor !== 'string' || !path.isAbsolute(workerData.moduleSearchAnchor)) {
  throw new Error('The App Store archive worker module anchor is invalid.');
}
const runtimeRequire = createRequire(workerData.moduleSearchAnchor);
const { UnpackSync } = runtimeRequire('tar');

const fail = (code, message) => {
  const error = new Error(message);
  error.capForgeCode = code;
  throw error;
};

try {
  const chunkSize = Math.max(1, Math.min(1024 * 1024, workerData.expectedBytes));
  const buffer = Buffer.allocUnsafe(chunkSize);
  const identityMatches = () => {
    const stat = fs.fstatSync(workerData.archiveFd);
    return stat.dev === workerData.expectedDevice
      && (stat.ino === 0 || workerData.expectedInode === 0 || stat.ino === workerData.expectedInode)
      && stat.size === workerData.expectedBytes
      && stat.mtimeMs === workerData.expectedMtimeMs
      && stat.ctimeMs === workerData.expectedCtimeMs;
  };
  const readPass = (consume) => {
    const hash = crypto.createHash('sha256');
    let position = 0;
    while (position < workerData.expectedBytes) {
      const requested = Math.min(buffer.length, workerData.expectedBytes - position);
      const bytesRead = fs.readSync(workerData.archiveFd, buffer, 0, requested, position);
      if (bytesRead < 1) {
        fail('archive_artifact_mismatch', 'The App Store archive changed during extraction.');
      }
      const chunk = buffer.subarray(0, bytesRead);
      position += bytesRead;
      hash.update(chunk);
      if (consume) consume(chunk);
    }
    return { bytes: position, sha256: hash.digest('hex') };
  };

  if (!identityMatches()) {
    fail('archive_artifact_mismatch', 'The App Store archive changed during extraction.');
  }
  // Do not create any output until the exact descriptor bytes have passed a
  // fresh worker-owned read and hash check.
  const verified = readPass(null);
  if (
    verified.bytes !== workerData.expectedBytes
    || verified.sha256 !== workerData.expectedSha256
    || !identityMatches()
  ) {
    fail('archive_artifact_mismatch', 'The App Store archive changed during extraction.');
  }

  let streamFailure = null;
  const unpack = new UnpackSync({
    cwd: workerData.destination,
    strict: true,
    preservePaths: false,
    preserveOwner: false,
    strip: workerData.stripComponents,
    noMtime: true,
    unlink: false,
  });
  unpack.on('error', (error) => {
    if (!streamFailure) {
      streamFailure = {
        code: 'archive_extract_failed',
        message: error && error.message
          ? String(error.message)
          : 'The App Store archive could not be extracted.',
      };
    }
  });
  unpack.on('warn', (_code, message) => {
    if (!streamFailure) {
      streamFailure = {
        code: 'archive_invalid',
        message: 'The App Store archive is invalid: ' + String(message),
      };
    }
  });
  const extracted = readPass((chunk) => {
    unpack.write(chunk);
    if (streamFailure) fail(streamFailure.code, streamFailure.message);
  });
  unpack.end();
  if (streamFailure) fail(streamFailure.code, streamFailure.message);

  if (
    extracted.bytes !== workerData.expectedBytes
    || extracted.sha256 !== workerData.expectedSha256
    || !identityMatches()
  ) {
    fail('archive_artifact_mismatch', 'The App Store archive changed during extraction.');
  }
  parentPort.postMessage({
    ok: true,
    archiveBytes: extracted.bytes,
    archiveSha256: extracted.sha256,
  });
} catch (error) {
  const allowedCodes = new Set([
    'archive_artifact_mismatch',
    'archive_extract_failed',
    'archive_invalid',
  ]);
  const code = error && allowedCodes.has(error.capForgeCode)
    ? error.capForgeCode
    : 'archive_extract_failed';
  parentPort.postMessage({
    ok: false,
    code,
    message: error && error.message
      ? String(error.message)
      : 'The App Store archive could not be extracted.',
  });
} finally {
  parentPort.close();
}
`;

function isExtractionWorkerMessage(value: unknown): value is ExtractionWorkerMessage {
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
    && (
      record.code === 'archive_artifact_mismatch'
      || record.code === 'archive_extract_failed'
      || record.code === 'archive_invalid'
    )
    && typeof record.message === 'string';
}

async function runArchiveExtractionWorker(options: {
  archiveFd: number;
  destination: string;
  stripComponents: number;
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
    return archiveError('The App Store archive operation was cancelled.', 'operation_cancelled');
  }
  return new Promise((resolve, reject) => {
    let message: ExtractionWorkerMessage | null = null;
    let messageCount = 0;
    let workerFailure: Error | null = null;
    let terminationCode: 'operation_cancelled' | 'archive_extract_timeout' | null = null;
    const worker = new Worker(EXTRACTION_WORKER_SOURCE, {
      eval: true,
      workerData: {
        archiveFd: options.archiveFd,
        destination: options.destination,
        stripComponents: options.stripComponents,
        expectedBytes: options.expectedBytes,
        expectedSha256: options.expectedSha256,
        expectedDevice: options.expectedDevice,
        expectedInode: options.expectedInode,
        expectedMtimeMs: options.expectedMtimeMs,
        expectedCtimeMs: options.expectedCtimeMs,
        moduleSearchAnchor: ARCHIVE_WORKER_MODULE_ANCHOR,
      },
      resourceLimits: {
        maxOldGenerationSizeMb: 256,
        maxYoungGenerationSizeMb: 32,
        stackSizeMb: 8,
      },
    });

    const terminate = (code: 'operation_cancelled' | 'archive_extract_timeout'): void => {
      if (terminationCode) return;
      terminationCode = code;
      void worker.terminate().catch((error: unknown) => {
        workerFailure = error instanceof Error
          ? error
          : new Error('The App Store extraction worker could not be terminated.');
      });
    };
    const onAbort = (): void => terminate('operation_cancelled');
    const timer = setTimeout(() => terminate('archive_extract_timeout'), options.timeoutMs);
    timer.unref?.();
    options.signal?.addEventListener('abort', onAbort, { once: true });
    if (options.signal?.aborted) onAbort();

    worker.on('message', (value: unknown) => {
      messageCount += 1;
      if (messageCount === 1 && isExtractionWorkerMessage(value)) message = value;
    });
    worker.once('error', (error) => {
      workerFailure = error;
    });
    worker.once('exit', (exitCode) => {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
      if (terminationCode === 'operation_cancelled') {
        reject(new ArtifactArchiveError('The App Store archive operation was cancelled.', terminationCode));
        return;
      }
      if (terminationCode === 'archive_extract_timeout') {
        reject(new ArtifactArchiveError('The App Store archive extraction timed out.', terminationCode));
        return;
      }
      if (workerFailure || exitCode !== 0 || messageCount !== 1 || !message) {
        reject(new ArtifactArchiveError('The App Store archive extraction worker failed.', 'archive_extract_failed'));
        return;
      }
      if (!message.ok) {
        reject(new ArtifactArchiveError(message.message, message.code));
        return;
      }
      resolve({ archiveBytes: message.archiveBytes, archiveSha256: message.archiveSha256 });
    });
  });
}

interface ActualEntry {
  relative: string;
  type: ExtractedEntryType;
  size: number;
  linkTarget: string | null;
}

function listExtractedTree(root: string): ActualEntry[] {
  const entries: ActualEntry[] = [];
  const visit = (directory: string): void => {
    for (const name of fs.readdirSync(directory).sort()) {
      const absolute = path.join(directory, name);
      const relative = path.relative(root, absolute).split(path.sep).join('/');
      const stat = fs.lstatSync(absolute);
      if (stat.isSymbolicLink()) {
        entries.push({ relative, type: 'symlink', size: 0, linkTarget: fs.readlinkSync(absolute) });
      } else if (stat.isDirectory()) {
        entries.push({ relative, type: 'directory', size: 0, linkTarget: null });
        visit(absolute);
      } else if (stat.isFile()) {
        if (stat.nlink > 1) return archiveError('The extracted app runtime contains a hard link.', 'archive_hardlink');
        entries.push({ relative, type: 'file', size: stat.size, linkTarget: null });
      } else {
        return archiveError('The extracted app runtime contains a special file.', 'archive_special_file');
      }
    }
  };
  visit(root);
  return entries;
}

function expectedExtractedEntries(inspection: ArtifactArchiveInspection): Map<string, InspectedEntry> {
  const expected = new Map<string, InspectedEntry>();
  for (const entry of inspection.entries) {
    if (!entry.extractedPath || entry.type === 'metadata') continue;
    expected.set(entry.extractedPath, entry);
    const parts = entry.extractedPath.split('/');
    for (let index = 1; index < parts.length; index += 1) {
      const parent = parts.slice(0, index).join('/');
      if (!expected.has(parent)) {
        expected.set(parent, {
          archivePath: parent,
          extractedPath: parent,
          type: 'directory',
          size: 0,
          mode: 0o700,
          linkTarget: null,
        });
      }
    }
  }
  return expected;
}

export async function extractVerifiedArtifactArchive(options: {
  artifact: AppArtifact;
  archivePath: string;
  stagingRoot: string;
  destination: string;
  signal?: AbortSignal;
  workerTimeoutMs?: number;
  onInspected?: (inspection: ArtifactArchiveInspection) => void | Promise<void>;
}): Promise<ArtifactArchiveInspection> {
  if (options.artifact.kind !== 'tar.gz' || !options.artifact.archivePolicy) {
    return archiveError('The App Store artifact is not an extractable archive.', 'archive_policy_missing');
  }
  const openedArchive = openArchiveNoFollow(options.archivePath);
  const archiveFd = openedArchive.fd;
  const archiveStat = openedArchive.stat;
  try {
    if (archiveStat.size !== options.artifact.bytes) {
      return archiveError('The App Store archive failed artifact verification.', 'archive_artifact_mismatch');
    }
    const stagingRoot = path.resolve(options.stagingRoot);
    const destination = path.resolve(options.destination);
    if (destination === stagingRoot || !destination.startsWith(`${stagingRoot}${path.sep}`)) {
      return archiveError('The App Store archive destination escaped staging.', 'archive_destination_invalid');
    }
    if (!isDirectoryEmpty(destination)) {
      return archiveError('The App Store archive destination is not empty.', 'archive_destination_not_empty');
    }
    // Inspect and extract through the same O_NOFOLLOW descriptor. Each pass
    // hashes the exact bytes fed to tar, so a pathname swap or in-place
    // safe→malicious→safe mutation can never bless different extracted bytes.
    const inspection = await inspectArtifactTarGz(
      options.archivePath,
      options.artifact.archivePolicy,
      { signal: options.signal, archiveFd },
    );
    if (
      inspection.archiveBytes !== options.artifact.bytes
      || inspection.archiveSha256 !== options.artifact.sha256
    ) {
      return archiveError('The App Store archive failed artifact verification.', 'archive_artifact_mismatch');
    }
    await options.onInspected?.(inspection);
    if (options.signal?.aborted) {
      return archiveError('The App Store archive operation was cancelled.', 'operation_cancelled');
    }
    ensureOwnerDirectory(destination);
    const workerTimeoutMs = options.workerTimeoutMs ?? 60 * 60 * 1_000;
    if (!Number.isSafeInteger(workerTimeoutMs) || workerTimeoutMs < 1) {
      return archiveError('The App Store archive extraction timeout is invalid.', 'archive_policy_missing');
    }
    // Extraction runs in a killable worker using synchronous tar writes. The
    // parent only continues after the worker exits, so cancellation, timeout,
    // or a terminal tar error cannot leave background writers mutating staging.
    const extracted = await runArchiveExtractionWorker({
      archiveFd,
      destination,
      stripComponents: options.artifact.archivePolicy.stripComponents,
      expectedBytes: options.artifact.bytes,
      expectedSha256: options.artifact.sha256,
      expectedDevice: archiveStat.dev,
      expectedInode: archiveStat.ino,
      expectedMtimeMs: archiveStat.mtimeMs,
      expectedCtimeMs: archiveStat.ctimeMs,
      signal: options.signal,
      timeoutMs: workerTimeoutMs,
    });
    if (
      extracted.archiveBytes !== options.artifact.bytes
      || extracted.archiveSha256 !== options.artifact.sha256
    ) {
      return archiveError('The App Store archive changed during extraction.', 'archive_artifact_mismatch');
    }
    const finalArchiveStat = fs.fstatSync(archiveFd);
    if (
      finalArchiveStat.dev !== archiveStat.dev
      || finalArchiveStat.ino !== archiveStat.ino
      || finalArchiveStat.size !== archiveStat.size
      || finalArchiveStat.mtimeMs !== archiveStat.mtimeMs
      || finalArchiveStat.ctimeMs !== archiveStat.ctimeMs
    ) {
      return archiveError('The App Store archive changed during extraction.', 'archive_artifact_mismatch');
    }
    const expected = expectedExtractedEntries(inspection);
    const actual = listExtractedTree(destination);
    const realDestination = fs.realpathSync(destination);
    if (actual.length !== expected.size) {
      return archiveError('The extracted app runtime has unexpected entries.', 'archive_output_mismatch');
    }
    for (const entry of actual) {
      const expectedEntry = expected.get(entry.relative);
      if (!expectedEntry || expectedEntry.type !== entry.type) {
        return archiveError('The extracted app runtime has an unexpected entry.', 'archive_output_mismatch');
      }
      const absolute = resolveInside(destination, ...entry.relative.split('/'));
      if (entry.type === 'file') {
        if (entry.size !== expectedEntry.size) {
          return archiveError('An extracted app file has an unexpected size.', 'archive_output_mismatch');
        }
        if (process.platform !== 'win32') {
          fs.chmodSync(absolute, (expectedEntry.mode & 0o111) === 0 ? 0o600 : 0o700);
        }
      } else if (entry.type === 'directory') {
        if (process.platform !== 'win32') fs.chmodSync(absolute, 0o700);
      } else {
        if (entry.linkTarget !== expectedEntry.linkTarget) {
          return archiveError('An extracted app symlink target changed.', 'archive_output_mismatch');
        }
        const resolved = fs.realpathSync(absolute);
        if (resolved !== realDestination && !resolved.startsWith(`${realDestination}${path.sep}`)) {
          return archiveError('An extracted app symlink escaped staging.', 'archive_symlink_escape');
        }
      }
    }
    return inspection;
  } catch (error) {
    // Preserve failed extraction evidence below operation staging. Electron's
    // native handle-based cleaner owns recursive deletion; pathname recursion
    // here would be vulnerable to a parent-swap race.
    if (error instanceof ArtifactArchiveError) throw error;
    return archiveError('The App Store archive could not be extracted.', 'archive_extract_failed');
  } finally {
    try { fs.closeSync(archiveFd); } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EBADF') throw error;
    }
  }
}
