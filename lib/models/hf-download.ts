import fs from 'fs';
import path from 'path';
import { downloadVerified, ModelDownloadError, type ModelDigest } from './download';
import { hfHubCacheDir } from './stores';

/**
 * Fetch Hugging Face files straight into the shared hub cache, in the exact
 * layout `huggingface_hub` writes, so Python apps (Voicebox, video-use,
 * pyVideoTrans) find them with no download of their own:
 *
 *   <hub>/models--<org>--<name>/blobs/<etag>
 *   <hub>/models--<org>--<name>/snapshots/<commit>/<file> -> ../../blobs/<etag>
 *   <hub>/models--<org>--<name>/refs/<revision>            (commit hash)
 *
 * The etag is the file's sha256 for LFS files and its git blob sha1 for small
 * files, which doubles as the digest every download is verified against.
 */

const HF_BASE = 'https://huggingface.co';
// huggingface.co serves small files; LFS/Xet files redirect to CDN hosts under these.
const HF_ALLOWED_HOSTS = ['huggingface.co', '.huggingface.co', '.hf.co'];
const REPO_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}(\/[A-Za-z0-9][A-Za-z0-9._-]{0,95})?$/;
const REVISION = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const COMMIT = /^[0-9a-f]{40}$/;
const SEGMENT = /^[A-Za-z0-9_@+=,-][A-Za-z0-9._@+=,-]{0,199}$/;

export interface HfFileProgress {
  file: string;
  bytesDone: number;
  bytesTotal: number | null;
}

export interface HfEnsureResult {
  repoDir: string;
  snapshotDir: string;
  commit: string;
  downloadedBytes: number;
}

function fail(message: string, code: string): never {
  throw new ModelDownloadError(message, code);
}

export function assertHfRepoId(repo: string): void {
  if (!REPO_ID.test(repo) || repo.includes('..') || repo.includes('--')) fail('Invalid Hugging Face repo id.', 'hf_repo_invalid');
}

export function assertHfRevision(revision: string): void {
  if (!REVISION.test(revision) || revision.includes('..')) fail('Invalid Hugging Face revision.', 'hf_revision_invalid');
}

export function assertHfFilePath(file: string): void {
  const segments = file.split('/');
  if (segments.length > 8 || segments.some((segment) => !SEGMENT.test(segment))) {
    fail(`Invalid Hugging Face file path: ${file}`, 'hf_file_invalid');
  }
}

export function hfRepoDir(repo: string): string {
  return path.join(hfHubCacheDir(), `models--${repo.replace('/', '--')}`);
}

function cleanEtag(value: string | null): string | null {
  if (!value) return null;
  const etag = value.replace(/^W\//, '').replace(/"/g, '').trim();
  return /^[0-9a-f]{40}$|^[0-9a-f]{64}$/.test(etag) ? etag : null;
}

interface HfFileMeta {
  commit: string;
  etag: string;
  size: number;
}

/**
 * HEAD the resolve URL the way huggingface_hub does: follow only *relative*
 * redirects (same host — small files go through `/api/resolve-cache/...`) and
 * stop at an absolute one (LFS/Xet CDN), whose `x-linked-*` headers already
 * carry the metadata. A redirect response's own content-length describes its
 * body, never the file, so size comes from `x-linked-size` or the final 200.
 */
export async function headFile(repo: string, revision: string, file: string, signal?: AbortSignal, fetchImpl: typeof fetch = fetch): Promise<HfFileMeta> {
  let url = new URL(`${HF_BASE}/${repo}/resolve/${encodeURIComponent(revision)}/${file.split('/').map(encodeURIComponent).join('/')}`);
  let commit = '';
  let etag: string | null = null;
  let size = NaN;
  for (let hop = 0; hop < 4; hop += 1) {
    const response = await fetchImpl(url, {
      method: 'HEAD',
      redirect: 'manual',
      signal,
      headers: { 'Accept-Encoding': 'identity', 'User-Agent': 'Cortex-Models/1' },
    });
    if (response.status === 401 || response.status === 403) fail(`${repo} is gated or private; Cortex does not send Hugging Face tokens.`, 'hf_gated');
    if (response.status === 404) fail(`${repo}@${revision} has no file ${file}.`, 'hf_not_found');
    if (response.status >= 400) fail(`Hugging Face returned HTTP ${response.status} for ${file}.`, 'hf_http_error');
    commit ||= response.headers.get('x-repo-commit') ?? '';
    etag ??= cleanEtag(response.headers.get('x-linked-etag')) ?? (response.status < 300 ? cleanEtag(response.headers.get('etag')) : null);
    const linkedSize = response.headers.get('x-linked-size');
    if (linkedSize && /^\d+$/.test(linkedSize)) size = Number(linkedSize);
    if (response.status < 300) {
      const length = response.headers.get('content-length');
      if (Number.isNaN(size) && length && /^\d+$/.test(length)) size = Number(length);
      break;
    }
    const location = response.headers.get('location');
    if (!location || /^[a-z][a-z0-9+.-]*:/i.test(location)) break;
    url = new URL(location, url);
    if (url.origin !== HF_BASE) break;
  }
  if (!COMMIT.test(commit) || !etag || !Number.isFinite(size)) fail(`Hugging Face metadata for ${file} is incomplete.`, 'hf_metadata_invalid');
  return { commit, etag, size };
}

function blobIsComplete(blobPath: string, size: number): boolean {
  try {
    const stat = fs.lstatSync(blobPath);
    return stat.isFile() && stat.size === size;
  } catch {
    return false;
  }
}

/** Point `snapshots/<commit>/<file>` at its blob, replacing a stale link. Copies where symlinks are unavailable. */
function linkSnapshot(repoDir: string, commit: string, file: string, etag: string): void {
  const linkPath = path.join(repoDir, 'snapshots', commit, ...file.split('/'));
  const blobPath = path.join(repoDir, 'blobs', etag);
  const target = path.relative(path.dirname(linkPath), blobPath);
  fs.mkdirSync(path.dirname(linkPath), { recursive: true });
  try {
    if (fs.readlinkSync(linkPath) === target) return;
  } catch {
    // Missing, or a regular file (copy fallback) — replaced below.
  }
  fs.rmSync(linkPath, { force: true });
  try {
    fs.symlinkSync(target, linkPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EPERM') throw error;
    fs.copyFileSync(blobPath, linkPath);
  }
}

function writeRef(repoDir: string, revision: string, commit: string): void {
  if (revision === commit) return;
  const refPath = path.join(repoDir, 'refs', revision);
  fs.mkdirSync(path.dirname(refPath), { recursive: true });
  const temporary = `${refPath}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, commit);
  fs.renameSync(temporary, refPath);
}

export async function ensureHfFiles(options: {
  repo: string;
  revision: string;
  files: string[];
  signal?: AbortSignal;
  onProgress?: (progress: HfFileProgress) => void;
  fetchImpl?: typeof fetch;
  /** Keep `blobs/<etag>.partial` across interruptions; the caller must hold a cross-process lock. */
  resume?: boolean;
}): Promise<HfEnsureResult> {
  const { repo, revision, files } = options;
  assertHfRepoId(repo);
  assertHfRevision(revision);
  if (files.length === 0 || files.length > 200) fail('Name between 1 and 200 files to fetch.', 'hf_files_invalid');
  files.forEach(assertHfFilePath);

  const repoDir = hfRepoDir(repo);
  let commit: string | null = null;
  let downloadedBytes = 0;
  for (const file of files) {
    const meta = await headFile(repo, revision, file, options.signal, options.fetchImpl);
    if (commit && meta.commit !== commit) fail(`${repo} changed while its files were being fetched; retry.`, 'hf_revision_moved');
    commit = meta.commit;
    const blobPath = path.join(repoDir, 'blobs', meta.etag);
    if (!blobIsComplete(blobPath, meta.size)) {
      const digest: ModelDigest = meta.etag.length === 64 ? { sha256: meta.etag } : { gitSha1: meta.etag };
      const { bytes } = await downloadVerified({
        url: `${HF_BASE}/${repo}/resolve/${commit}/${file.split('/').map(encodeURIComponent).join('/')}`,
        destination: blobPath,
        allowedHosts: HF_ALLOWED_HOSTS,
        digest,
        expectedBytes: meta.size,
        signal: options.signal,
        fetchImpl: options.fetchImpl,
        resume: options.resume,
        onProgress: (bytesDone, bytesTotal) => options.onProgress?.({ file, bytesDone, bytesTotal }),
      });
      downloadedBytes += bytes;
    } else {
      options.onProgress?.({ file, bytesDone: meta.size, bytesTotal: meta.size });
    }
    linkSnapshot(repoDir, commit, file, meta.etag);
  }
  writeRef(repoDir, revision, commit!);
  return { repoDir, snapshotDir: path.join(repoDir, 'snapshots', commit!), commit: commit!, downloadedBytes };
}
