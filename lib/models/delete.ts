import fs from 'fs';
import path from 'path';
import { ModelDownloadError } from './download';
import { isModelBusy, withModelLock } from './ensure';
import { buildModelInventory } from './inventory';
import { forgetModel, isValidModelKey } from './ledger';
import { deleteOllamaModel } from './ollama-client';
import { hfRepoIdFromDirName } from './scan-hf';
import { cortexModelsDir, hfHubCacheDir, llamaCppLegacyDirs, whisperPtDir } from './stores';
import type { ModelConsumer, ModelKey, ModelLocation } from './types';

/**
 * User-confirmed deletion of a model from the shared stores.
 *
 * Policy (plans/shared-model-store): nothing is ever deleted automatically.
 * A model some app or feature still claims is refused unless the caller passes
 * `force` after showing the user who uses it. Copies private to an app are
 * never touched — they belong to that app's data dir, and removing them is
 * the app's migration (phase 5), not the store's.
 */

export class ModelInUseError extends ModelDownloadError {
  constructor(readonly consumers: ModelConsumer[]) {
    super('This model is still used. Confirm again to delete it anyway.', 'model_in_use');
  }
}

export interface ModelDeleteResult {
  key: ModelKey;
  freedBytes: number;
  deletedPaths: string[];
  /** App-private copies left in place. */
  skippedPaths: string[];
}

function fail(message: string, code: string): never {
  throw new ModelDownloadError(message, code);
}

function isInside(root: string, target: string): boolean {
  const base = path.resolve(root);
  const resolved = path.resolve(target);
  return resolved.startsWith(`${base}${path.sep}`);
}

/**
 * Roots the store may delete loose files from. LM Studio's own store is
 * deliberately absent: LM Studio indexes it, so removal belongs in LM Studio.
 */
function deletableFileRoots(store: ModelLocation['store']): string[] {
  if (store === 'whisper-pt') return [whisperPtDir()];
  if (store === 'ggml') return [path.join(cortexModelsDir(), 'ggml')];
  if (store === 'gguf') return [path.join(cortexModelsDir(), 'gguf'), ...llamaCppLegacyDirs()];
  return [];
}

/** Bytes that leave the disk when `dir`'s files go: blobs also linked elsewhere stay. */
function unlinkedBytes(dir: string): number {
  let total = 0;
  for (const name of fs.readdirSync(dir)) {
    try {
      const stat = fs.lstatSync(path.join(dir, name));
      if (stat.isFile() && stat.nlink === 1) total += stat.size;
    } catch {
      // Removed meanwhile.
    }
  }
  return total;
}

/**
 * Estimate what Ollama frees: its layers' blobs that no hard link (e.g. a
 * llama.cpp GGUF) also holds. Layers another tag shares are still counted —
 * Ollama keeps those, so this is an upper bound.
 */
function ollamaUnlinkedBytes(manifestPath: string): number {
  try {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as { layers?: Array<{ digest?: string }>; config?: { digest?: string } };
    const blobs = path.join(path.dirname(manifestPath).split(`${path.sep}manifests${path.sep}`)[0], 'blobs');
    let total = 0;
    for (const digest of [manifest.config?.digest, ...(manifest.layers ?? []).map((layer) => layer.digest)]) {
      const hex = /^sha256:([0-9a-f]{64})$/.exec(digest ?? '')?.[1];
      if (!hex) continue;
      try {
        const stat = fs.lstatSync(path.join(blobs, `sha256-${hex}`));
        if (stat.isFile() && stat.nlink === 1) total += stat.size;
      } catch {
        // Blob already gone.
      }
    }
    return total;
  } catch {
    return 0;
  }
}

/** Shared-store blobs (huggingface_hub's `<hub>/blobs/<shard>/<sha>`) that `repoDir` links to. */
function repoSharedBlobs(hub: string, repoDir: string): string[] {
  const out = new Set<string>();
  const root = path.join(fs.realpathSync(hub), 'blobs') + path.sep;
  let names: string[] = [];
  try { names = fs.readdirSync(path.join(repoDir, 'blobs')); } catch { return []; }
  for (const name of names) {
    try {
      const entry = path.join(repoDir, 'blobs', name);
      if (!fs.lstatSync(entry).isSymbolicLink()) continue;
      const real = fs.realpathSync(entry);
      if (real.startsWith(root) && fs.statSync(real).isFile()) out.add(real);
    } catch { /* dangling link: nothing to free */ }
  }
  return [...out];
}

function deleteHfRepo(location: ModelLocation): number {
  const hub = hfHubCacheDir();
  const dirName = path.basename(location.path);
  if (path.dirname(path.resolve(location.path)) !== path.resolve(hub) || !hfRepoIdFromDirName(dirName)) {
    fail('Refusing to delete outside the Hugging Face hub cache.', 'delete_path_rejected');
  }
  let freed = 0;
  try { freed = unlinkedBytes(path.join(location.path, 'blobs')); } catch { /* no blobs dir */ }
  const shared = repoSharedBlobs(hub, location.path);
  fs.rmSync(location.path, { recursive: true, force: true });
  fs.rmSync(path.join(hub, '.locks', dirName), { recursive: true, force: true });
  if (shared.length > 0) {
    // Another repo may link the same content: only blobs no remaining repo links are removed.
    const stillLinked = new Set<string>();
    for (const other of fs.readdirSync(hub)) {
      if (hfRepoIdFromDirName(other)) for (const real of repoSharedBlobs(hub, path.join(hub, other))) stillLinked.add(real);
    }
    for (const real of shared) {
      if (stillLinked.has(real)) continue;
      try {
        freed += fs.statSync(real).size;
        for (const suffix of ['', '.lock', '.refs']) fs.rmSync(real + suffix, { force: true });
        const shard = path.dirname(real);
        if (fs.readdirSync(shard).length === 0) fs.rmdirSync(shard);
      } catch { /* already removed */ }
    }
  }
  return freed;
}

function deleteModelFile(location: ModelLocation): number {
  if (!deletableFileRoots(location.store).some((root) => isInside(root, location.path))) {
    fail(`Delete ${path.basename(location.path)} from the app that manages it.`, 'delete_path_rejected');
  }
  const stat = fs.lstatSync(location.path);
  if (!stat.isFile() || stat.isSymbolicLink()) fail('Refusing to delete a non-regular file.', 'delete_path_rejected');
  fs.unlinkSync(location.path);
  return stat.nlink === 1 ? stat.size : 0;
}

export async function deleteModel(
  key: ModelKey,
  options: { force?: boolean; fetchImpl?: typeof fetch } = {},
): Promise<ModelDeleteResult> {
  if (!isValidModelKey(key)) fail('Invalid model key.', 'spec_invalid');
  if (isModelBusy(key)) fail('This model is being downloaded; try again when it finishes.', 'model_busy');
  return withModelLock(key, async () => {
    const entry = (await buildModelInventory()).models.find((model) => model.key === key);
    if (!entry) fail('That model is not on disk.', 'model_not_found');
    if (entry.consumers.length > 0 && !options.force) throw new ModelInUseError(entry.consumers);

    const result: ModelDeleteResult = { key, freedBytes: 0, deletedPaths: [], skippedPaths: [] };
    for (const location of entry.locations) {
      if (location.scope !== 'shared') {
        result.skippedPaths.push(location.path);
        continue;
      }
      if (location.store === 'hf') result.freedBytes += deleteHfRepo(location);
      else if (location.store === 'ollama') {
        const freed = ollamaUnlinkedBytes(location.path);
        await deleteOllamaModel(key.slice('ollama:'.length), options.fetchImpl);
        result.freedBytes += freed;
      } else result.freedBytes += deleteModelFile(location);
      result.deletedPaths.push(location.path);
    }
    if (result.deletedPaths.length === 0) fail('Only copies private to an app exist; remove them from that app.', 'delete_nothing_shared');
    if (result.skippedPaths.length === 0) await forgetModel(key);
    return result;
  });
}
