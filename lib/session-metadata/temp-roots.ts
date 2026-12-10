import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cwdToSlug } from '@/lib/sessions';
import { normalizeSessionCwd, sessionCwdKey } from './path';

function realOrSelf(value: string): string {
  try { return fs.realpathSync(value); } catch { return value; }
}

/** OS temp roots, in both spellings where macOS symlinks /tmp and /var into /private. */
function temporaryRoots(): string[] {
  const roots = process.platform === 'win32'
    ? [process.env.TEMP, process.env.TMP, process.env.LOCALAPPDATA && path.win32.join(process.env.LOCALAPPDATA, 'Temp'), os.tmpdir()]
    : ['/tmp', '/private/tmp', '/var/tmp', '/private/var/tmp', '/var/folders', '/private/var/folders', os.tmpdir(), realOrSelf(os.tmpdir())];
  const normalized = roots.map((root) => normalizeSessionCwd(root)).filter((root): root is string => !!root);
  return [...new Map(normalized.map((root) => [sessionCwdKey(root), root])).values()];
}

let cachedRoots: { roots: string[]; slugs: string[] } | null = null;
function roots() {
  if (!cachedRoots) {
    const list = temporaryRoots();
    cachedRoots = { roots: list, slugs: list.map((root) => cwdToSlug(root)) };
  }
  return cachedRoots;
}

export function isTemporaryDirectory(cwd: string): boolean {
  const key = sessionCwdKey(cwd);
  const separator = process.platform === 'win32' ? '\\' : '/';
  return roots().roots.some((root) => {
    const rootKey = sessionCwdKey(root);
    return key === rootKey || key.startsWith(rootKey.endsWith(separator) ? rootKey : `${rootKey}${separator}`);
  });
}

export function temporaryRootSlugs(): string[] {
  return roots().slugs;
}
