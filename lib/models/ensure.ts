import fs from 'fs';
import path from 'path';
import { downloadVerified, fileMatchesDigest, ModelDownloadError } from './download';
import { assertHfFilePath, assertHfRepoId, assertHfRevision, ensureHfFiles } from './hf-download';
import { registerModelConsumer } from './ledger';
import { assertOllamaModelName, canonicalOllamaName, ollamaManifestPath, ollamaModelPresent, pullOllamaModel } from './ollama-client';
import { cortexModelsDir, whisperPtDir } from './stores';
import type { ModelConsumer, ModelKey } from './types';

/**
 * The one way Cortex puts a model into a shared store.
 *
 * Idempotent: a model already present (downloaded by anyone — an app, the
 * user's own Python, an earlier ensure) is returned without network traffic
 * beyond Hugging Face's metadata check. Calls for the same model key are
 * serialised, so two apps asking at once download it once. The caller is
 * recorded in the ledger only after the model is verifiably on disk.
 */

export type ModelSpec =
  | { store: 'hf'; repo: string; revision?: string; files: string[] }
  | { store: 'ollama'; name: string }
  | { store: 'gguf' | 'ggml' | 'whisper-pt'; url: string; fileName: string; sha256: string; bytes?: number };

export interface ModelEnsureProgress {
  key: ModelKey;
  /** File currently transferring, when the store has several per model. */
  file?: string;
  bytesDone: number;
  bytesTotal: number | null;
}

export interface ModelEnsureResult {
  key: ModelKey;
  /** Directory (HF snapshot) or file the consumer should load. */
  path: string;
  alreadyPresent: boolean;
  downloadedBytes: number;
}

const FILE_STORES = {
  gguf: { extension: '.gguf', hosts: ['huggingface.co', '.huggingface.co', '.hf.co'] },
  ggml: { extension: '.bin', hosts: ['huggingface.co', '.huggingface.co', '.hf.co'] },
  // openai-whisper's own checkpoint host (whisper/__init__.py _MODELS).
  'whisper-pt': { extension: '.pt', hosts: ['openaipublic.azureedge.net'] },
} as const;
const SAFE_FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._@+-]{0,199}$/;

function fail(message: string, code: string): never {
  throw new ModelDownloadError(message, code);
}

function fileStoreRoot(store: keyof typeof FILE_STORES): string {
  return store === 'whisper-pt' ? whisperPtDir() : path.join(cortexModelsDir(), store);
}

function fileKeyId(store: keyof typeof FILE_STORES, fileName: string): string {
  return store === 'whisper-pt' ? fileName.replace(/\.pt$/i, '') : fileName.toLowerCase();
}

/** Validate a spec from any caller (route, host bridge) before it touches disk. */
export function validateModelSpec(spec: ModelSpec): void {
  if (!spec || typeof spec !== 'object') fail('Invalid model spec.', 'spec_invalid');
  if (spec.store === 'hf') {
    assertHfRepoId(spec.repo);
    assertHfRevision(spec.revision ?? 'main');
    if (!Array.isArray(spec.files) || spec.files.length === 0) fail('An HF model spec must name its files.', 'spec_invalid');
    spec.files.forEach(assertHfFilePath);
    return;
  }
  if (spec.store === 'ollama') {
    assertOllamaModelName(spec.name);
    return;
  }
  const format = FILE_STORES[spec.store as keyof typeof FILE_STORES];
  if (!format) fail('Unknown model store.', 'spec_invalid');
  if (!SAFE_FILE_NAME.test(spec.fileName) || spec.fileName.includes('..') || !spec.fileName.toLowerCase().endsWith(format.extension)) {
    fail(`A ${spec.store} model file must be a plain *${format.extension} name.`, 'spec_invalid');
  }
  if (!/^[0-9a-f]{64}$/.test(spec.sha256)) fail('A file model spec needs a hex sha256.', 'spec_invalid');
  if (spec.bytes !== undefined && (!Number.isSafeInteger(spec.bytes) || spec.bytes <= 0)) fail('Invalid model size.', 'spec_invalid');
}

export function modelKeyForSpec(spec: ModelSpec): ModelKey {
  if (spec.store === 'hf') return `hf:${spec.repo}`;
  if (spec.store === 'ollama') return `ollama:${canonicalOllamaName(spec.name)}`;
  return `${spec.store}:${fileKeyId(spec.store, spec.fileName)}`;
}

// Per-key serialisation inside this server process (the only writer).
const inFlight = new Map<ModelKey, Promise<unknown>>();

export function isModelBusy(key: ModelKey): boolean {
  return inFlight.has(key);
}

function withKeyLock<T>(key: ModelKey, run: () => Promise<T>): Promise<T> {
  const previous = inFlight.get(key) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(run);
  // The caller handles `next`'s failure; this bookkeeping copy must never
  // surface it again as an unhandled rejection.
  const tracked: Promise<unknown> = next.then(() => undefined, () => undefined).finally(() => {
    if (inFlight.get(key) === tracked) inFlight.delete(key);
  });
  inFlight.set(key, tracked);
  return next;
}

async function ensureFileModel(
  spec: Extract<ModelSpec, { store: 'gguf' | 'ggml' | 'whisper-pt' }>,
  key: ModelKey,
  options: EnsureOptions,
): Promise<ModelEnsureResult> {
  const destination = path.join(fileStoreRoot(spec.store), spec.fileName);
  const digest = { sha256: spec.sha256 };
  if (fs.existsSync(destination)) {
    if (fileMatchesDigest(destination, digest, spec.bytes)) {
      return { key, path: destination, alreadyPresent: true, downloadedBytes: 0 };
    }
    // Never overwrite a different file someone else put under this name.
    fail(`${destination} exists with different contents; remove it first.`, 'model_conflict');
  }
  const url = new URL(spec.url);
  const { bytes } = await downloadVerified({
    url: url.toString(),
    destination,
    allowedHosts: [...FILE_STORES[spec.store].hosts],
    digest,
    expectedBytes: spec.bytes,
    signal: options.signal,
    fetchImpl: options.fetchImpl,
    onProgress: (bytesDone, bytesTotal) => options.onProgress?.({ key, bytesDone, bytesTotal }),
  });
  return { key, path: destination, alreadyPresent: false, downloadedBytes: bytes };
}

export interface EnsureOptions {
  signal?: AbortSignal;
  onProgress?: (progress: ModelEnsureProgress) => void;
  fetchImpl?: typeof fetch;
  /** HF models only: resume an interrupted transfer. Needs the caller's cross-process lock. */
  resume?: boolean;
}

export function ensureModel(spec: ModelSpec, consumer: ModelConsumer | null, options: EnsureOptions = {}): Promise<ModelEnsureResult> {
  let key: ModelKey;
  try {
    validateModelSpec(spec);
    key = modelKeyForSpec(spec);
  } catch (error) {
    // Always settle through the promise, so `.catch()` callers see bad specs too.
    return Promise.reject(error);
  }
  return withKeyLock(key, async () => {
    let result: ModelEnsureResult;
    if (spec.store === 'hf') {
      const hf = await ensureHfFiles({
        repo: spec.repo,
        revision: spec.revision ?? 'main',
        files: spec.files,
        signal: options.signal,
        fetchImpl: options.fetchImpl,
        resume: options.resume,
        onProgress: ({ file, bytesDone, bytesTotal }) => options.onProgress?.({ key, file, bytesDone, bytesTotal }),
      });
      result = { key, path: hf.snapshotDir, alreadyPresent: hf.downloadedBytes === 0, downloadedBytes: hf.downloadedBytes };
    } else if (spec.store === 'ollama') {
      const present = ollamaModelPresent(spec.name);
      if (!present) {
        await pullOllamaModel({
          name: spec.name,
          signal: options.signal,
          fetchImpl: options.fetchImpl,
          onProgress: (bytesDone, bytesTotal) => options.onProgress?.({ key, bytesDone, bytesTotal }),
        });
      }
      result = { key, path: ollamaManifestPath(spec.name), alreadyPresent: present, downloadedBytes: 0 };
    } else {
      result = await ensureFileModel(spec, key, options);
    }
    if (consumer) await registerModelConsumer(key, consumer);
    return result;
  });
}

/** Run `task` while holding `key`'s lock — how delete keeps out a concurrent ensure. */
export function withModelLock<T>(key: ModelKey, task: () => Promise<T>): Promise<T> {
  return withKeyLock(key, task);
}
