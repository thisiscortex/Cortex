import fs from 'fs/promises';
import path from 'path';
import type { ModelLocation, ScannedModel } from './types';

/**
 * Read-only scan of a Hugging Face hub cache.
 *
 * Layout (huggingface_hub): `<hub>/<type>s--<org>--<name>/{blobs,refs,snapshots}`.
 * Files under `snapshots/<rev>/` are symlinks into `blobs/`, so size is counted
 * from `blobs/` only — counting snapshots too would double every model.
 *
 * Newer huggingface_hub (marker file `<hub>/blobs/.huggingface-shared-blobs`)
 * keeps the big files once, content-addressed, in `<hub>/blobs/<shard>/<sha>`;
 * the per-repo `blobs/<sha>` entry is then a symlink to it. Those symlinks are
 * followed here so a model is not reported as a few kilobytes of metadata.
 */

const REPO_DIR = /^(models|datasets|spaces)--(.+)$/;

export function hfRepoIdFromDirName(dirName: string): { type: string; repoId: string } | null {
  const match = REPO_DIR.exec(dirName);
  if (!match) return null;
  const [, type, rest] = match;
  // Repo names cannot contain `--`, so the first `--` is the org separator.
  const sep = rest.indexOf('--');
  const repoId = sep === -1 ? rest : `${rest.slice(0, sep)}/${rest.slice(sep + 2)}`;
  if (!repoId || repoId.includes('..')) return null;
  return { type, repoId };
}

async function listDir(dir: string): Promise<string[]> {
  try {
    return await fs.readdir(dir);
  } catch {
    return [];
  }
}

/** Where a per-repo blob symlink lands inside the hub's shared blob store, or null. */
export async function sharedBlobTarget(hubDir: string, entry: string): Promise<{ real: string; bytes: number } | null> {
  try {
    if (!(await fs.lstat(entry)).isSymbolicLink()) return null;
    const real = await fs.realpath(entry);
    const root = path.join(await fs.realpath(hubDir), 'blobs') + path.sep;
    if (!real.startsWith(root)) return null;
    const stat = await fs.stat(real);
    return stat.isFile() ? { real, bytes: stat.size } : null;
  } catch {
    return null;
  }
}

async function blobUsage(
  blobsDir: string,
  hubDir: string,
  claimed: Set<string>,
): Promise<{ bytes: number; incomplete: number; newest: number }> {
  let bytes = 0;
  let incomplete = 0;
  let newest = 0;
  for (const name of await listDir(blobsDir)) {
    try {
      const entry = path.join(blobsDir, name);
      const stat = await fs.lstat(entry);
      if (stat.isSymbolicLink()) {
        const shared = await sharedBlobTarget(hubDir, entry);
        // A blob two repos link to is counted once, for the first repo that reaches it.
        if (shared && !claimed.has(shared.real)) {
          claimed.add(shared.real);
          bytes += shared.bytes;
          newest = Math.max(newest, stat.mtimeMs);
        }
        continue;
      }
      if (!stat.isFile()) continue;
      if (name.endsWith('.incomplete') || name.endsWith('.partial')) incomplete += stat.size;
      else bytes += stat.size;
      newest = Math.max(newest, stat.mtimeMs);
    } catch {
      // A blob removed mid-scan is simply not counted.
    }
  }
  return { bytes, incomplete, newest };
}

export async function scanHfHub(
  hubDir: string,
  scope: Pick<ModelLocation, 'scope' | 'ownerAppId'>,
): Promise<ScannedModel[]> {
  const out: ScannedModel[] = [];
  const claimed = new Set<string>();
  for (const dirName of await listDir(hubDir)) {
    const parsed = hfRepoIdFromDirName(dirName);
    if (!parsed) continue;
    const repoDir = path.join(hubDir, dirName);
    const usage = await blobUsage(path.join(repoDir, 'blobs'), hubDir, claimed);
    const revisions = await listDir(path.join(repoDir, 'snapshots'));
    const id = parsed.type === 'models' ? parsed.repoId : `${parsed.type}/${parsed.repoId}`;
    out.push({
      key: `hf:${id}`,
      displayName: id,
      location: {
        store: 'hf',
        path: repoDir,
        sizeBytes: usage.bytes,
        ...scope,
        revisions,
        ...(usage.incomplete > 0 ? { incompleteBytes: usage.incomplete } : {}),
        ...(usage.newest > 0 ? { modifiedAt: Math.round(usage.newest) } : {}),
      },
    });
  }
  return out;
}

/** True when `dir` looks like a hub cache (holds at least one `models--*` dir). */
export async function isHfHubDir(dir: string): Promise<boolean> {
  return (await listDir(dir)).some((name) => REPO_DIR.test(name));
}
