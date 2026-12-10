import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Engine } from '@/lib/engines/types';

export interface ResolvedChatLockFile {
  readonly id: string;
  readonly absolutePath: string;
  readonly mode: number;
  readonly mtimeMs: number;
  readonly size: number;
}

export interface ResolvedChatLockBundle {
  readonly directories: readonly string[];
  readonly files: readonly ResolvedChatLockFile[];
}

function within(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return relative === '' || (!!relative && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function addPath(candidate: string, directories: Set<string>, files: ResolvedChatLockFile[]): void {
  const leaf = fs.lstatSync(candidate);
  if (leaf.isSymbolicLink()) throw new Error('Chat lock refuses provider symlinks.');
  if (leaf.isFile()) {
    if (leaf.nlink !== 1) throw new Error('Chat lock refuses provider files with multiple hard links.');
    const absolutePath = fs.realpathSync.native(candidate);
    files.push({ id: crypto.createHash('sha256').update(absolutePath).digest('hex').slice(0, 32), absolutePath, mode: leaf.mode & 0o777, mtimeMs: leaf.mtimeMs, size: leaf.size });
    return;
  }
  if (!leaf.isDirectory()) throw new Error('Chat lock accepts only regular provider files and directories.');
  const root = fs.realpathSync.native(candidate);
  directories.add(root);
  const walk = (directory: string) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const nested = path.join(directory, entry.name);
      const nestedLeaf = fs.lstatSync(nested);
      if (nestedLeaf.isSymbolicLink()) throw new Error('Chat lock refuses provider symlinks.');
      const real = fs.realpathSync.native(nested);
      if (!within(root, real)) throw new Error('Chat lock artifact escaped its provider root.');
      if (nestedLeaf.isDirectory()) { directories.add(real); walk(real); }
      else if (nestedLeaf.isFile()) addPath(real, directories, files);
      else throw new Error('Chat lock accepts only regular provider files and directories.');
    }
  };
  walk(root);
}

export function resolveChatLockBundle(engine: Engine, slug: string, sessionId: string, extraPaths: readonly string[] = []): ResolvedChatLockBundle {
  const candidates = engine.getSessionArtifactPaths?.(slug, sessionId)
    ?? [engine.getSessionFilePath?.(slug, sessionId)].filter((value): value is string => !!value);
  candidates.push(...extraPaths);
  if (!candidates.length) throw Object.assign(new Error('The provider session files were not found.'), { status: 404 });
  const directories = new Set<string>(); const files: ResolvedChatLockFile[] = [];
  for (const candidate of [...new Set(candidates.map((value) => path.resolve(value)))]) {
    if (!path.isAbsolute(candidate) || !fs.existsSync(candidate)) continue;
    addPath(candidate, directories, files);
  }
  if (!files.length) throw Object.assign(new Error('The provider session has no lockable files.'), { status: 422 });
  files.sort((a, b) => a.absolutePath.localeCompare(b.absolutePath));
  return { directories: [...directories].sort(), files };
}
