import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

/**
 * One verified download into a model store.
 *
 * Same guarantees as `lib/appstore/engine/artifact-download.ts`, without the artifact
 * types: https only, redirects only to allowlisted hosts, the bytes land in a
 * hidden `.part` file next to the destination, size and digest are checked
 * before an atomic rename, and nothing half-written is ever visible under the
 * final name. A digest is mandatory, because a model store is shared: a bad
 * file written once is read by every app afterwards.
 */

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 5;

export class ModelDownloadError extends Error {
  constructor(message: string, readonly code: string) {
    super(message);
    this.name = 'ModelDownloadError';
  }
}

export interface ModelDigest {
  /** Hex sha256 of the file bytes. */
  sha256?: string;
  /** Hex git blob sha1 (`blob <len>\0<bytes>`) — what Hugging Face reports for non-LFS files. */
  gitSha1?: string;
}

export interface VerifiedDownloadRequest {
  url: string;
  destination: string;
  /** Exact hosts, or `.suffix` entries matching any subdomain (`.hf.co`). */
  allowedHosts: string[];
  digest: ModelDigest;
  expectedBytes?: number;
  signal?: AbortSignal;
  onProgress?: (bytesDone: number, bytesTotal: number | null) => void;
  fetchImpl?: typeof fetch;
  idleTimeoutMs?: number;
  totalTimeoutMs?: number;
  /**
   * Keep the bytes of an interrupted transfer in `<destination>.partial` and
   * continue from them with an HTTP Range request. The caller must hold a
   * cross-process lock for the destination: a resumable partial has a fixed
   * name, so two writers would corrupt it.
   */
  resume?: boolean;
}

function fail(message: string, code: string): never {
  throw new ModelDownloadError(message, code);
}

export function hostAllowed(hostname: string, allowedHosts: string[]): boolean {
  const host = hostname.toLowerCase();
  return allowedHosts.some((rule) => {
    const normalized = rule.toLowerCase();
    return normalized.startsWith('.') ? host.endsWith(normalized) && host.length > normalized.length : host === normalized;
  });
}

function assertSafeUrl(url: URL, allowedHosts: string[]): void {
  if (url.protocol !== 'https:' || url.username || url.password || !hostAllowed(url.hostname, allowedHosts)) {
    fail(`Refusing to download from ${url.hostname}.`, 'download_host_rejected');
  }
}

function assertDigest(digest: ModelDigest, expectedBytes: number | undefined): void {
  if (digest.sha256 && /^[0-9a-f]{64}$/.test(digest.sha256)) return;
  if (digest.gitSha1 && /^[0-9a-f]{40}$/.test(digest.gitSha1) && expectedBytes !== undefined) return;
  fail('A model download needs a sha256, or a git sha1 with a known size.', 'download_digest_missing');
}

async function fetchFollowingAllowlist(
  request: VerifiedDownloadRequest,
  signal: AbortSignal,
  rangeStart = 0,
): Promise<Response> {
  const fetchImpl = request.fetchImpl ?? fetch;
  let current = new URL(request.url);
  assertSafeUrl(current, request.allowedHosts);
  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects += 1) {
    const response = await fetchImpl(current, {
      redirect: 'manual',
      signal,
      headers: {
        'Accept-Encoding': 'identity',
        'User-Agent': 'Cortex-Models/1',
        ...(rangeStart > 0 ? { Range: `bytes=${rangeStart}-` } : {}),
      },
    });
    if (!REDIRECT_STATUSES.has(response.status)) return response;
    await response.body?.cancel().catch(() => {});
    const location = response.headers.get('location');
    if (!location) fail('The model server returned an invalid redirect.', 'download_redirect_invalid');
    current = new URL(location, current);
    assertSafeUrl(current, request.allowedHosts);
  }
  return fail('The model download exceeded its redirect limit.', 'download_redirect_limit');
}

/** Hash an existing file the same way a download is checked. */
export function fileMatchesDigest(filePath: string, digest: ModelDigest, expectedBytes?: number): boolean {
  try {
    const stat = fs.lstatSync(filePath);
    if (!stat.isFile() || stat.isSymbolicLink()) return false;
    if (expectedBytes !== undefined && stat.size !== expectedBytes) return false;
    const sha256 = crypto.createHash('sha256');
    const gitSha1 = crypto.createHash('sha1').update(`blob ${stat.size}\0`);
    const descriptor = fs.openSync(filePath, 'r');
    try {
      const buffer = Buffer.allocUnsafe(1024 * 1024);
      let read: number;
      while ((read = fs.readSync(descriptor, buffer, 0, buffer.length, null)) > 0) {
        const chunk = buffer.subarray(0, read);
        sha256.update(chunk);
        gitSha1.update(chunk);
      }
    } finally {
      fs.closeSync(descriptor);
    }
    if (digest.sha256) return sha256.digest('hex') === digest.sha256;
    if (digest.gitSha1) return gitSha1.digest('hex') === digest.gitSha1;
    return false;
  } catch {
    return false;
  }
}

function fsyncDirectory(directory: string): void {
  // The completed file was already flushed through its writable descriptor
  // before rename.  Flushing the containing directory makes the rename durable
  // on filesystems that expose directory descriptors, but Windows does not.
  if (process.platform === 'win32') return;
  let descriptor: number | undefined;
  try {
    descriptor = fs.openSync(directory, 'r');
    fs.fsyncSync(descriptor);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== 'EPERM' && code !== 'EINVAL') throw error;
  } finally {
    if (descriptor !== undefined) fs.closeSync(descriptor);
  }
}

/**
 * Download `url` to `destination` after verification. Resolves with the byte
 * count. If another writer finished the same destination meanwhile, its file
 * is kept when it verifies, and ours is discarded.
 */
export async function downloadVerified(request: VerifiedDownloadRequest): Promise<{ bytes: number }> {
  assertDigest(request.digest, request.expectedBytes);
  const destination = path.resolve(request.destination);
  const directory = path.dirname(destination);
  fs.mkdirSync(directory, { recursive: true });
  const temporary = request.resume
    ? `${destination}.partial`
    : path.join(directory, `.${path.basename(destination)}.${process.pid}.${crypto.randomUUID()}.part`);
  let keepPartial = !!request.resume;

  const controller = new AbortController();
  const abort = (): void => controller.abort(request.signal?.reason);
  if (request.signal?.aborted) abort();
  else request.signal?.addEventListener('abort', abort, { once: true });
  let timedOut = false;
  const totalTimer = setTimeout(() => { timedOut = true; controller.abort(); }, request.totalTimeoutMs ?? 2 * 60 * 60_000);
  let idleTimer: NodeJS.Timeout | undefined;
  const armIdle = (): void => {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => { timedOut = true; controller.abort(); }, request.idleTimeoutMs ?? 120_000);
  };

  let descriptor: number | undefined;
  try {
    armIdle();
    const sha256 = crypto.createHash('sha256');
    const gitSha1 = request.digest.gitSha1 ? crypto.createHash('sha1').update(`blob ${request.expectedBytes}\0`) : null;
    let bytes = 0;
    if (request.resume) {
      // Re-hash the surviving prefix so the final digest still covers every byte.
      let prefix = 0;
      try { prefix = fs.statSync(temporary).size; } catch { prefix = 0; }
      if (request.expectedBytes !== undefined && prefix > request.expectedBytes) {
        fs.rmSync(temporary, { force: true });
        prefix = 0;
      }
      if (prefix > 0) {
        const reader = fs.openSync(temporary, 'r');
        try {
          const buffer = Buffer.allocUnsafe(1024 * 1024);
          let read: number;
          while ((read = fs.readSync(reader, buffer, 0, buffer.length, null)) > 0) {
            sha256.update(buffer.subarray(0, read));
            gitSha1?.update(buffer.subarray(0, read));
          }
        } finally { fs.closeSync(reader); }
        bytes = prefix;
      }
    }
    let response = await fetchFollowingAllowlist(request, controller.signal, bytes);
    if (bytes > 0 && response.status === 200) {
      // The server ignored Range and is sending the whole file: start over.
      await response.body?.cancel().catch(() => {});
      fs.rmSync(temporary, { force: true });
      return fail('The model server did not honour a resume request; retry to restart the file.', 'download_resume_unsupported');
    }
    if (bytes > 0 && response.status === 416) {
      await response.body?.cancel().catch(() => {});
      fs.rmSync(temporary, { force: true });
      return fail('The partial download no longer matches the server; retry to restart the file.', 'download_resume_unsupported');
    }
    if (!response.ok || !response.body) fail(`The model server returned HTTP ${response.status}.`, 'download_http_error');
    const lengthHeader = response.headers.get('content-length');
    const reportedBytes = lengthHeader !== null && /^\d+$/.test(lengthHeader) ? Number(lengthHeader) : null;
    const resumedFrom = bytes;
    if (request.expectedBytes !== undefined && reportedBytes !== null && reportedBytes !== request.expectedBytes - resumedFrom) {
      await response.body.cancel().catch(() => {});
      keepPartial = false;
      fail('The model file has an unexpected size.', 'download_size_mismatch');
    }
    const totalBytes = request.expectedBytes ?? (reportedBytes !== null ? reportedBytes + resumedFrom : null);

    descriptor = fs.openSync(temporary, request.resume ? 'a' : 'wx', 0o644);
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      armIdle();
      bytes += value.byteLength;
      if (request.expectedBytes !== undefined && bytes > request.expectedBytes) {
        await reader.cancel().catch(() => {});
        keepPartial = false;
        fail('The model file is larger than expected.', 'download_size_mismatch');
      }
      sha256.update(value);
      gitSha1?.update(value);
      fs.writeSync(descriptor, value);
      request.onProgress?.(bytes, totalBytes);
    }
    fs.fsyncSync(descriptor);
    fs.closeSync(descriptor);
    descriptor = undefined;

    if (request.expectedBytes !== undefined && bytes !== request.expectedBytes) {
      fail('The model download ended early.', 'download_truncated');
    }
    const verified = request.digest.sha256
      ? sha256.digest('hex') === request.digest.sha256
      : gitSha1!.digest('hex') === request.digest.gitSha1;
    if (!verified) {
      keepPartial = false;
      fail('The downloaded model failed its checksum.', 'download_digest_mismatch');
    }

    if (fs.existsSync(destination) && fileMatchesDigest(destination, request.digest, request.expectedBytes)) {
      fs.rmSync(temporary, { force: true });
      return { bytes: bytes - resumedFrom };
    }
    fs.renameSync(temporary, destination);
    keepPartial = false;
    fsyncDirectory(directory);
    return { bytes: bytes - resumedFrom };
  } catch (error) {
    if (error instanceof ModelDownloadError) throw error;
    if (request.signal?.aborted) fail('The model download was cancelled.', 'download_cancelled');
    if (timedOut) fail('The model download stopped responding.', 'download_timeout');
    throw new ModelDownloadError(error instanceof Error ? error.message : 'The model download failed.', 'download_failed');
  } finally {
    clearTimeout(totalTimer);
    clearTimeout(idleTimer);
    request.signal?.removeEventListener('abort', abort);
    if (descriptor !== undefined) {
      try { fs.closeSync(descriptor); } catch { /* already closed */ }
    }
    // A resumable transfer keeps its partial on interruption or cancel; every
    // other outcome (and every non-resumable download) leaves nothing behind.
    if (!keepPartial) fs.rmSync(temporary, { force: true });
  }
}
