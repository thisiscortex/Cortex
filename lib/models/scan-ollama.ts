import fs from 'fs/promises';
import path from 'path';
import type { ModelLocation, ScannedModel } from './types';

/**
 * Read-only scan of an Ollama models dir, straight from disk so it works
 * whether or not an Ollama server is running.
 *
 * Layout: `<root>/manifests/<host>/<namespace>/<model>/<tag>` (OCI-style JSON)
 * and `<root>/blobs/sha256-<hex>`. Blobs are content-addressed and shared
 * between tags, so a model's size is the sum of its manifest's layers, while
 * the store's real size is the blobs dir.
 */

const DEFAULT_HOST = 'registry.ollama.ai';
const DEFAULT_NAMESPACE = 'library';
const MAX_MANIFEST_BYTES = 256 * 1024;

interface OllamaManifest {
  config?: { size?: unknown };
  layers?: Array<{ size?: unknown }>;
}

async function listDir(dir: string): Promise<string[]> {
  try {
    return await fs.readdir(dir);
  } catch {
    return [];
  }
}

/** `registry.ollama.ai/library/qwen2.5` + `7b` → `qwen2.5:7b`; other hosts keep their full path. */
export function ollamaModelName(host: string, namespace: string, model: string, tag: string): string {
  if (host === DEFAULT_HOST && namespace === DEFAULT_NAMESPACE) return `${model}:${tag}`;
  if (host === DEFAULT_HOST) return `${namespace}/${model}:${tag}`;
  return `${host}/${namespace}/${model}:${tag}`;
}

function manifestSize(manifest: OllamaManifest): number {
  const sizes = [manifest.config?.size, ...(manifest.layers ?? []).map((layer) => layer.size)];
  return sizes.reduce<number>((sum, size) => sum + (typeof size === 'number' && size > 0 ? size : 0), 0);
}

async function readManifest(file: string): Promise<{ manifest: OllamaManifest; mtimeMs: number } | null> {
  try {
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.size > MAX_MANIFEST_BYTES) return null;
    const manifest = JSON.parse(await fs.readFile(file, 'utf8')) as OllamaManifest;
    return { manifest, mtimeMs: stat.mtimeMs };
  } catch {
    return null;
  }
}

export async function scanOllamaModels(
  root: string,
  scope: Pick<ModelLocation, 'scope' | 'ownerAppId'>,
  warnings: string[],
): Promise<ScannedModel[]> {
  const manifestsDir = path.join(root, 'manifests');
  const out: ScannedModel[] = [];
  for (const host of await listDir(manifestsDir)) {
    for (const namespace of await listDir(path.join(manifestsDir, host))) {
      for (const model of await listDir(path.join(manifestsDir, host, namespace))) {
        const modelDir = path.join(manifestsDir, host, namespace, model);
        for (const tag of await listDir(modelDir)) {
          const file = path.join(modelDir, tag);
          const read = await readManifest(file);
          if (!read) {
            warnings.push(`Unreadable Ollama manifest: ${file}`);
            continue;
          }
          const name = ollamaModelName(host, namespace, model, tag);
          out.push({
            key: `ollama:${name}`,
            displayName: name,
            location: {
              store: 'ollama',
              path: file,
              sizeBytes: manifestSize(read.manifest),
              ...scope,
              revisions: [tag],
              modifiedAt: Math.round(read.mtimeMs),
            },
          });
        }
      }
    }
  }
  return out;
}

/** True when `dir` has Ollama's `manifests/` + `blobs/` pair. */
export async function isOllamaModelsDir(dir: string): Promise<boolean> {
  const names = await listDir(dir);
  return names.includes('manifests') && names.includes('blobs');
}
