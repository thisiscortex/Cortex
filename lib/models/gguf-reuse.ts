import fs from 'fs';
import path from 'path';
import { ModelDownloadError } from './download';
import { assertHfFilePath, assertHfRepoId, assertHfRevision, ensureHfFiles, headFile, hfRepoDir } from './hf-download';
import { registerModelConsumer } from './ledger';
import { canonicalOllamaName } from './ollama-client';
import { lmStudioModelDirs, ollamaModelsDir } from './stores';

/**
 * Give llama.cpp a GGUF without downloading bytes that are already on disk.
 *
 * The same quantised file is often present under another runtime's name: in
 * the Hugging Face hub cache, as the model layer of an Ollama `hf.co/...`
 * pull (Ollama stores the GGUF verbatim, named by its sha256), or in LM
 * Studio's store. Any of those is hard-linked to the path llama.cpp already
 * scans, so it appears as an ordinary file there, costs no disk, and needs no
 * change to llama.cpp discovery. A fresh download goes into the shared HF
 * cache (sha256-verified), then gets linked the same way.
 *
 * Hard links, not symlinks or clones: llama.cpp discovery skips symlinks, and
 * a link (unlike a clone) is visible to the inventory as the same bytes.
 */

const HF_RESOLVE = /^\/([A-Za-z0-9][A-Za-z0-9._-]*)\/([A-Za-z0-9][A-Za-z0-9._-]*)\/resolve\/([A-Za-z0-9][A-Za-z0-9._-]*)\/(.+)$/;
const QUANT = /[-.]((?:I?Q\d[A-Za-z0-9_]*)|BF16|F16|F32)\.gguf$/i;
const GGUF_MAGIC = Buffer.from('GGUF');
const FEATURE = { kind: 'feature' as const, id: 'local-llm' };

export interface GgufSource {
  repo: string;
  revision: string;
  /** Path inside the repo (usually just the file name). */
  file: string;
}

export type GgufOrigin = 'hf-cache' | 'ollama' | 'lmstudio' | 'download';

export interface ProvidedGguf {
  origin: GgufOrigin;
  /** Where the bytes live (blob / store file) — the link target. */
  sourcePath: string;
  downloadedBytes: number;
  /** Set when the bytes are an Ollama model layer: that model's name. */
  ollamaName?: string;
}

export function ggufSourceFromUrl(url: string): GgufSource | null {
  let parsed: URL;
  try { parsed = new URL(url); } catch { return null; }
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'huggingface.co') return null;
  const match = HF_RESOLVE.exec(parsed.pathname);
  if (!match) return null;
  const [, org, name, revision, file] = match;
  const source = { repo: `${org}/${name}`, revision, file: decodeURIComponent(file) };
  try {
    assertHfRepoId(source.repo);
    assertHfRevision(source.revision);
    assertHfFilePath(source.file);
  } catch {
    return null;
  }
  return source.file.toLowerCase().endsWith('.gguf') ? source : null;
}

function isGgufFile(filePath: string): boolean {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size < 4) return false;
    const descriptor = fs.openSync(filePath, 'r');
    try {
      const head = Buffer.alloc(4);
      fs.readSync(descriptor, head, 0, 4, 0);
      return head.equals(GGUF_MAGIC);
    } finally {
      fs.closeSync(descriptor);
    }
  } catch {
    return false;
  }
}

function listDir(dir: string): string[] {
  try { return fs.readdirSync(dir); } catch { return []; }
}

/** Any cached revision of the file, resolved through its snapshot symlink to the blob. */
function findInHfCache(source: GgufSource): string | null {
  const snapshots = path.join(hfRepoDir(source.repo), 'snapshots');
  for (const revision of listDir(snapshots)) {
    const candidate = path.join(snapshots, revision, ...source.file.split('/'));
    try {
      const real = fs.realpathSync(candidate);
      if (isGgufFile(real)) return real;
    } catch {
      // Missing in this revision.
    }
  }
  return null;
}

interface OllamaLayer { mediaType?: string; digest?: string }

/** The model layer of `hf.co/<repo>:<quant>`, matching the quant tag case-insensitively. */
function findInOllama(source: GgufSource): { blob: string; sha256: string; name: string } | null {
  const quant = QUANT.exec(path.basename(source.file))?.[1];
  if (!quant) return null;
  const tagsDir = path.join(ollamaModelsDir(), 'manifests', 'hf.co', ...source.repo.split('/'));
  const tag = listDir(tagsDir).find((name) => name.toLowerCase() === quant.toLowerCase());
  if (!tag) return null;
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(tagsDir, tag), 'utf8')) as { layers?: OllamaLayer[] };
    const layer = manifest.layers?.find((item) => item.mediaType === 'application/vnd.ollama.image.model');
    const sha256 = /^sha256:([0-9a-f]{64})$/.exec(layer?.digest ?? '')?.[1];
    if (!sha256) return null;
    const blob = path.join(ollamaModelsDir(), 'blobs', `sha256-${sha256}`);
    return isGgufFile(blob) ? { blob, sha256, name: canonicalOllamaName(`hf.co/${source.repo}:${tag}`) } : null;
  } catch {
    return null;
  }
}

function findInLmStudio(source: GgufSource): string | null {
  for (const dir of lmStudioModelDirs()) {
    const candidate = path.join(dir, ...source.repo.split('/'), path.basename(source.file));
    if (isGgufFile(candidate)) return candidate;
  }
  return null;
}

/**
 * Find the GGUF already on disk. An Ollama blob is only trusted when its
 * digest matches Hugging Face's sha256 for the file; offline, a GGUF header
 * under the exact `hf.co/<repo>:<quant>` name is accepted.
 */
export async function findExistingGguf(source: GgufSource, fetchImpl?: typeof fetch): Promise<ProvidedGguf | null> {
  const hf = findInHfCache(source);
  if (hf) return { origin: 'hf-cache', sourcePath: hf, downloadedBytes: 0 };
  const ollama = findInOllama(source);
  if (ollama) {
    const etag = await headFile(source.repo, source.revision, source.file, AbortSignal.timeout(10_000), fetchImpl)
      .then((meta) => meta.etag)
      .catch(() => null);
    if (!etag || etag === ollama.sha256) return { origin: 'ollama', sourcePath: ollama.blob, downloadedBytes: 0, ollamaName: ollama.name };
  }
  const lmstudio = findInLmStudio(source);
  if (lmstudio) return { origin: 'lmstudio', sourcePath: lmstudio, downloadedBytes: 0 };
  return null;
}

/** Hard-link `sourcePath` to `targetPath`. False when the filesystem refuses (other volume, no links). */
export function linkGguf(sourcePath: string, targetPath: string): boolean {
  if (fs.existsSync(targetPath)) {
    throw new ModelDownloadError(`${targetPath} already exists.`, 'model_conflict');
  }
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  try {
    fs.linkSync(sourcePath, targetPath);
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'EXDEV' || code === 'EPERM' || code === 'ENOTSUP' || code === 'EMLINK') return false;
    throw error;
  }
}

/**
 * Put `source` at `targetPath` for llama.cpp: reuse an existing copy, else
 * download it into the shared HF cache. Returns null when the bytes are on
 * another volume and cannot be linked — the caller then keeps its old path.
 */
export async function provideGgufForLlamaCpp(options: {
  source: GgufSource;
  targetPath: string;
  signal?: AbortSignal;
  onProgress?: (bytesDone: number, bytesTotal: number | null) => void;
  fetchImpl?: typeof fetch;
}): Promise<ProvidedGguf | null> {
  const { source } = options;
  let provided = await findExistingGguf(source, options.fetchImpl);
  if (!provided) {
    const fetched = await ensureHfFiles({
      repo: source.repo,
      revision: source.revision,
      files: [source.file],
      signal: options.signal,
      fetchImpl: options.fetchImpl,
      onProgress: ({ bytesDone, bytesTotal }) => options.onProgress?.(bytesDone, bytesTotal),
    });
    const blob = fs.realpathSync(path.join(fetched.snapshotDir, ...source.file.split('/')));
    provided = { origin: 'download', sourcePath: blob, downloadedBytes: fetched.downloadedBytes };
  }
  if (!linkGguf(provided.sourcePath, options.targetPath)) return null;

  const claims = [registerModelConsumer(`gguf:${path.basename(options.targetPath).toLowerCase()}`, FEATURE)];
  if (provided.origin === 'hf-cache' || provided.origin === 'download') claims.push(registerModelConsumer(`hf:${source.repo}`, FEATURE));
  if (provided.ollamaName) claims.push(registerModelConsumer(`ollama:${provided.ollamaName}`, FEATURE));
  await Promise.all(claims);
  return provided;
}
