import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AppArtifact } from '../artifact-descriptor';
import { ensureOwnerDirectory, resolveInside, sha256File } from './artifact-fs';

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export class ArtifactDownloadError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
    this.name = 'ArtifactDownloadError';
  }
}
export interface ArtifactDownloadProgress {
  artifactId: string;
  bytesDownloaded: number;
  bytesExpected: number;
}

export interface ArtifactDownloadOptions {
  downloadsRoot: string;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  maxRedirects?: number;
  totalTimeoutMs?: number;
  idleTimeoutMs?: number;
  onProgress?: (progress: ArtifactDownloadProgress) => void;
}

export interface DownloadedArtifact {
  artifactId: string;
  filePath: string;
  bytes: number;
  sha256: string;
  cached: boolean;
}

function downloadError(message: string, code: string): never {
  throw new ArtifactDownloadError(message, code);
}

function cacheFileName(artifact: AppArtifact): string {
  const suffix = artifact.kind === 'tar.gz' ? '.tar.gz' : '.artifact';
  return `${artifact.id}-${artifact.sha256.slice(0, 20)}${suffix}`;
}

function cachedArtifactValid(filePath: string, artifact: AppArtifact): boolean {
  try {
    const stat = fs.lstatSync(filePath);
    return stat.isFile()
      && !stat.isSymbolicLink()
      && stat.size === artifact.bytes
      && sha256File(filePath) === artifact.sha256;
  } catch {
    return false;
  }
}

function timeout<T>(promise: Promise<T>, timeoutMs: number, onTimeout: () => void): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      onTimeout();
      reject(new ArtifactDownloadError('The App Store artifact download stopped responding.', 'download_idle_timeout'));
    }, timeoutMs);
    promise.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (error) => { clearTimeout(timer); reject(error); },
    );
  });
}

function fsyncDirectory(directory: string): void {
  if (process.platform === 'win32') return;
  let descriptor: number | undefined;
  try {
    descriptor = fs.openSync(directory, 'r');
    fs.fsyncSync(descriptor);
  } catch {
    // Directory fsync is not available on every filesystem.
  } finally {
    if (descriptor !== undefined) fs.closeSync(descriptor);
  }
}

async function fetchWithRedirectPolicy(
  artifact: AppArtifact,
  options: Required<Pick<ArtifactDownloadOptions, 'fetchImpl' | 'maxRedirects'>>,
  signal: AbortSignal,
): Promise<Response> {
  const original = new URL(artifact.url);
  const allowedHosts = new Set([
    original.hostname.toLowerCase(),
    ...artifact.allowedRedirectHosts.map((host) => host.toLowerCase()),
  ]);
  let current = original;
  for (let redirects = 0; redirects <= options.maxRedirects; redirects += 1) {
    const response = await options.fetchImpl(current, {
      method: 'GET',
      redirect: 'manual',
      signal,
      headers: {
        Accept: 'application/octet-stream',
        'Accept-Encoding': 'identity',
        'User-Agent': 'Cortex-AppStore-Installer/1',
      },
    });
    if (!REDIRECT_STATUSES.has(response.status)) return response;
    const location = response.headers.get('location');
    await response.body?.cancel().catch(() => {});
    if (!location) return downloadError(`App Store artifact ${artifact.id} returned an invalid redirect.`, 'download_redirect_invalid');
    if (redirects === options.maxRedirects) {
      return downloadError(`App Store artifact ${artifact.id} exceeded its redirect limit.`, 'download_redirect_limit');
    }
    let next: URL;
    try { next = new URL(location, current); } catch {
      return downloadError(`App Store artifact ${artifact.id} returned an invalid redirect.`, 'download_redirect_invalid');
    }
    if (
      next.protocol !== 'https:'
      || next.username
      || next.password
      || next.hash
      || !allowedHosts.has(next.hostname.toLowerCase())
    ) {
      return downloadError(`App Store artifact ${artifact.id} redirected outside its allowlist.`, 'download_redirect_rejected');
    }
    current = next;
  }
  return downloadError(`App Store artifact ${artifact.id} exceeded its redirect limit.`, 'download_redirect_limit');
}

export async function downloadVerifiedArtifact(
  artifact: AppArtifact,
  options: ArtifactDownloadOptions,
): Promise<DownloadedArtifact> {
  const downloadsRoot = path.resolve(options.downloadsRoot);
  if (!path.isAbsolute(options.downloadsRoot)) {
    return downloadError('The App Store download cache path must be absolute.', 'download_path_invalid');
  }
  ensureOwnerDirectory(downloadsRoot);
  const filePath = resolveInside(downloadsRoot, cacheFileName(artifact));
  if (cachedArtifactValid(filePath, artifact)) {
    options.onProgress?.({
      artifactId: artifact.id,
      bytesDownloaded: artifact.bytes,
      bytesExpected: artifact.bytes,
    });
    return {
      artifactId: artifact.id,
      filePath,
      bytes: artifact.bytes,
      sha256: artifact.sha256,
      cached: true,
    };
  }
  try {
    const existing = fs.lstatSync(filePath);
    if (!existing.isFile() || existing.isSymbolicLink()) {
      return downloadError(`App Store artifact ${artifact.id} has an unsafe cache entry.`, 'download_cache_unsafe');
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }

  const temporary = resolveInside(
    downloadsRoot,
    `.${path.basename(filePath)}.${process.pid}.${crypto.randomUUID()}.part`,
  );
  const controller = new AbortController();
  let totalTimedOut = false;
  const abortFromCaller = (): void => controller.abort(options.signal?.reason);
  if (options.signal?.aborted) abortFromCaller();
  else options.signal?.addEventListener('abort', abortFromCaller, { once: true });
  const totalTimer = setTimeout(() => {
    totalTimedOut = true;
    controller.abort(new Error('download total timeout'));
  }, options.totalTimeoutMs ?? 60 * 60_000);

  let descriptor: number | undefined;
  try {
    const response = await fetchWithRedirectPolicy(artifact, {
      fetchImpl: options.fetchImpl ?? fetch,
      maxRedirects: options.maxRedirects ?? 4,
    }, controller.signal);
    if (!response.ok) {
      return downloadError(`App Store artifact ${artifact.id} returned HTTP ${response.status}.`, 'download_http_error');
    }
    const contentLength = response.headers.get('content-length');
    if (contentLength !== null && Number(contentLength) !== artifact.bytes) {
      await response.body?.cancel().catch(() => {});
      return downloadError(`App Store artifact ${artifact.id} has an unexpected size.`, 'download_size_mismatch');
    }
    if (!response.body) {
      return downloadError(`App Store artifact ${artifact.id} returned no data.`, 'download_empty');
    }

    descriptor = fs.openSync(temporary, 'wx', 0o600);
    const hash = crypto.createHash('sha256');
    const reader = response.body.getReader();
    let bytes = 0;
    while (true) {
      const result = await timeout(
        reader.read(),
        options.idleTimeoutMs ?? 30_000,
        () => controller.abort(new Error('download idle timeout')),
      );
      if (result.done) break;
      const chunk = Buffer.from(result.value);
      bytes += chunk.length;
      if (bytes > artifact.bytes) {
        controller.abort(new Error('download too large'));
        return downloadError(`App Store artifact ${artifact.id} exceeded its expected size.`, 'download_size_mismatch');
      }
      fs.writeSync(descriptor, chunk);
      hash.update(chunk);
      options.onProgress?.({
        artifactId: artifact.id,
        bytesDownloaded: bytes,
        bytesExpected: artifact.bytes,
      });
    }
    if (bytes !== artifact.bytes) {
      return downloadError(`App Store artifact ${artifact.id} has an unexpected size.`, 'download_size_mismatch');
    }
    if (hash.digest('hex') !== artifact.sha256) {
      return downloadError(`App Store artifact ${artifact.id} failed checksum verification.`, 'download_hash_mismatch');
    }
    fs.fsyncSync(descriptor);
    fs.closeSync(descriptor);
    descriptor = undefined;
    fs.rmSync(filePath, { force: true });
    fs.renameSync(temporary, filePath);
    if (process.platform !== 'win32') fs.chmodSync(filePath, 0o600);
    fsyncDirectory(downloadsRoot);
    return {
      artifactId: artifact.id,
      filePath,
      bytes,
      sha256: artifact.sha256,
      cached: false,
    };
  } catch (error) {
    if (error instanceof ArtifactDownloadError) throw error;
    if (options.signal?.aborted) {
      return downloadError(`App Store artifact ${artifact.id} download was cancelled.`, 'download_cancelled');
    }
    if (totalTimedOut) {
      return downloadError(`App Store artifact ${artifact.id} exceeded its total timeout.`, 'download_total_timeout');
    }
    if ((error as Error).name === 'AbortError') {
      return downloadError(`App Store artifact ${artifact.id} download was interrupted.`, 'download_interrupted');
    }
    return downloadError(`App Store artifact ${artifact.id} could not be downloaded.`, 'download_failed');
  } finally {
    clearTimeout(totalTimer);
    options.signal?.removeEventListener('abort', abortFromCaller);
    if (descriptor !== undefined) {
      try { fs.closeSync(descriptor); } catch { /* best effort */ }
    }
    try { fs.rmSync(temporary, { force: true }); } catch { /* best effort */ }
  }
}
