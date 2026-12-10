import fs from 'fs/promises';
import path from 'path';
import { APPS_ROOT } from '../appstore/paths';
import { featureClaimsByModel } from './feature-consumers';
import { readModelLedger } from './ledger';
import { isHfHubDir, scanHfHub } from './scan-hf';
import { isOllamaModelsDir, scanOllamaModels } from './scan-ollama';
import { scanModelFiles } from './scan-files';
import { modelStoreRoots } from './stores';
import type {
  ModelConsumer,
  ModelInventory,
  ModelInventoryEntry,
  ModelLocation,
  ModelStoreSummary,
  ScannedModel,
} from './types';

/**
 * One read-only picture of every local model on the machine: the shared
 * stores, plus private copies inside App Store apps' `data/` dirs. The private
 * copies are what the shared store exists to eliminate, so they are reported
 * next to the shared copy of the same model as duplicates.
 */

const SAFE_APP_DIR = /^[a-z0-9][a-z0-9-]{0,63}$/;
const PRIVATE_SCAN_DEPTH = 4;
const PRIVATE_SCAN_MAX_DIRS = 4000;
// Big trees that never hold model stores; skipping them keeps the walk cheap.
const SKIP_DIRS = new Set(['node_modules', '.git', '.venv', 'venv', 'site-packages', '__pycache__', 'blobs', 'snapshots']);

async function exists(dir: string): Promise<boolean> {
  try {
    return (await fs.stat(dir)).isDirectory();
  } catch {
    return false;
  }
}

async function dirFilesBytes(dir: string): Promise<number> {
  let total = 0;
  let names: string[] = [];
  try {
    names = await fs.readdir(dir);
  } catch {
    return 0;
  }
  for (const name of names) {
    try {
      const stat = await fs.lstat(path.join(dir, name));
      if (stat.isFile()) total += stat.size;
    } catch {
      // Removed mid-scan.
    }
  }
  return total;
}

/** Disk this copy costs on its own: a hard link to bytes held elsewhere costs nothing. */
function locationBytes(location: ModelLocation): number {
  if (location.linked) return 0;
  return location.sizeBytes + (location.incompleteBytes ?? 0);
}

async function scanSharedStores(warnings: string[]): Promise<{ scanned: ScannedModel[]; stores: ModelStoreSummary[] }> {
  const scanned: ScannedModel[] = [];
  const stores: ModelStoreSummary[] = [];
  const shared = { scope: 'shared' as const };
  for (const { store, root, extraRoots } of modelStoreRoots()) {
    let found: ScannedModel[] = [];
    let totalBytes = 0;
    if (store === 'hf') {
      found = await scanHfHub(root, shared);
      totalBytes = found.reduce((sum, model) => sum + locationBytes(model.location), 0);
    } else if (store === 'ollama') {
      found = await scanOllamaModels(root, shared, warnings);
      // Blobs are shared between tags; the blobs dir is the real footprint.
      totalBytes = await dirFilesBytes(path.join(root, 'blobs'));
    } else {
      found = await scanModelFiles(store, [root, ...extraRoots]);
      totalBytes = found.reduce((sum, model) => sum + locationBytes(model.location), 0);
    }
    scanned.push(...found);
    stores.push({ store, root, exists: await exists(root), totalBytes });
  }
  return { scanned, stores };
}

/** Bounded walk of one app's `data/` dir for HF hub caches and Ollama model dirs. */
async function findPrivateStores(dataDir: string): Promise<Array<{ kind: 'hf' | 'ollama'; dir: string }>> {
  const found: Array<{ kind: 'hf' | 'ollama'; dir: string }> = [];
  const queue: Array<{ dir: string; depth: number }> = [{ dir: dataDir, depth: 0 }];
  let visited = 0;
  while (queue.length > 0 && visited < PRIVATE_SCAN_MAX_DIRS) {
    const { dir, depth } = queue.shift()!;
    visited += 1;
    if (await isHfHubDir(dir)) {
      found.push({ kind: 'hf', dir });
      continue;
    }
    if (await isOllamaModelsDir(dir)) {
      found.push({ kind: 'ollama', dir });
      continue;
    }
    if (depth >= PRIVATE_SCAN_DEPTH) continue;
    let entries: import('fs').Dirent[] = [];
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.isDirectory() && !entry.isSymbolicLink() && !SKIP_DIRS.has(entry.name)) {
        queue.push({ dir: path.join(dir, entry.name), depth: depth + 1 });
      }
    }
  }
  return found;
}

async function scanAppPrivateStores(warnings: string[]): Promise<{ scanned: ScannedModel[]; bytes: number }> {
  const scanned: ScannedModel[] = [];
  let bytes = 0;
  let appIds: string[] = [];
  try {
    appIds = (await fs.readdir(APPS_ROOT)).filter((name) => SAFE_APP_DIR.test(name));
  } catch {
    return { scanned, bytes };
  }
  for (const appId of appIds) {
    const scope = { scope: 'app-private' as const, ownerAppId: appId };
    for (const store of await findPrivateStores(path.join(APPS_ROOT, appId, 'data'))) {
      if (store.kind === 'hf') {
        const found = await scanHfHub(store.dir, scope);
        scanned.push(...found);
        bytes += found.reduce((sum, model) => sum + locationBytes(model.location), 0);
      } else {
        scanned.push(...await scanOllamaModels(store.dir, scope, warnings));
        bytes += await dirFilesBytes(path.join(store.dir, 'blobs'));
      }
    }
  }
  return { scanned, bytes };
}

function mergeConsumers(lists: ModelConsumer[][]): ModelConsumer[] {
  const seen = new Map<string, ModelConsumer>();
  for (const consumer of lists.flat()) seen.set(`${consumer.kind}:${consumer.id}`, { kind: consumer.kind, id: consumer.id });
  return [...seen.values()];
}

export function groupScannedModels(scanned: ScannedModel[]): ModelInventoryEntry[] {
  const ledger = readModelLedger();
  const featureClaims = featureClaimsByModel();
  const groups = new Map<string, ScannedModel[]>();
  for (const model of scanned) groups.set(model.key, [...(groups.get(model.key) ?? []), model]);

  const entries: ModelInventoryEntry[] = [];
  for (const [key, models] of groups) {
    const locations = models.map((model) => model.location);
    const sizes = locations.map(locationBytes);
    const totalBytes = sizes.reduce((sum, size) => sum + size, 0);
    const consumers = mergeConsumers([
      ledger[key] ?? [],
      (featureClaims.get(key) ?? []).map((id) => ({ kind: 'feature' as const, id })),
      locations.flatMap((location) => (location.ownerAppId ? [{ kind: 'app' as const, id: location.ownerAppId }] : [])),
    ]);
    entries.push({
      key,
      displayName: models[0].displayName,
      store: locations[0].store,
      locations,
      totalBytes,
      duplicateBytes: locations.length > 1 ? totalBytes - Math.max(...sizes) : 0,
      consumers,
      claim: consumers.length > 0 ? 'claimed' : 'unclaimed',
    });
  }
  return entries.sort((a, b) => b.totalBytes - a.totalBytes || a.key.localeCompare(b.key));
}

export async function buildModelInventory(): Promise<ModelInventory> {
  const warnings: string[] = [];
  const shared = await scanSharedStores(warnings);
  const appPrivate = await scanAppPrivateStores(warnings);
  const models = groupScannedModels([...shared.scanned, ...appPrivate.scanned]);
  const sharedBytes = shared.stores.reduce((sum, store) => sum + store.totalBytes, 0);
  return {
    scannedAt: Date.now(),
    stores: shared.stores,
    models,
    totals: {
      bytes: sharedBytes + appPrivate.bytes,
      duplicateBytes: models.reduce((sum, model) => sum + model.duplicateBytes, 0),
      appPrivateBytes: appPrivate.bytes,
    },
    warnings,
  };
}
