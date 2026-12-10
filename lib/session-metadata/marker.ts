import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CORTEX_DATA_DIR, SESSION_METADATA_DIR } from '@/lib/paths';
import { normalizeSessionCwd, sessionCwdKey } from './path';
import { isTemporaryDirectory } from './temp-roots';

/**
 * A small file inside the project travels with a copy. When the original folder
 * is copied elsewhere and then deleted, its identity is gone but this ID is not.
 */
export const PROJECT_MARKER = '.config.cortex.json';

export interface ProjectMarker {
  readonly version: 1;
  readonly projectId: string;
  /** Folder this marker was written for; differs in a copy. */
  readonly path: string;
  readonly createdAt: string;
}

const NOTE = 'Cortex uses this file to find this folder again after it is moved or copied. Safe to delete.';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function readProjectMarker(dir: string): ProjectMarker | null {
  try {
    const file = path.join(dir, PROJECT_MARKER);
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 16 * 1024) return null;
    const value = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (value?.version !== 1 || typeof value.projectId !== 'string' || !UUID.test(value.projectId)
      || !normalizeSessionCwd(value.path) || typeof value.createdAt !== 'string') return null;
    return { version: 1, projectId: value.projectId.toLowerCase(), path: normalizeSessionCwd(value.path)!, createdAt: value.createdAt };
  } catch { return null; }
}

/** Home, a filesystem root, temp folders and app/provider state are never marked. */
function markable(dir: string): boolean {
  const home = normalizeSessionCwd(os.homedir());
  const key = sessionCwdKey(dir);
  if ((home && key === sessionCwdKey(home)) || path.parse(dir).root === dir || isTemporaryDirectory(dir)) return false;
  for (const owned of [CORTEX_DATA_DIR, SESSION_METADATA_DIR]) {
    const ownedKey = sessionCwdKey(owned);
    if (key === ownedKey || key.startsWith(`${ownedKey}${path.sep}`)) return false;
  }
  // Hidden folders directly under home are app/provider state (~/.codex, ~/.cortex-ai-sessions …).
  if (home) {
    const relative = path.relative(home, dir);
    if (relative && !relative.startsWith('..') && !path.isAbsolute(relative) && relative.startsWith('.')) return false;
  }
  return true;
}

function writeMarker(dir: string, marker: ProjectMarker): void {
  const file = path.join(dir, PROJECT_MARKER);
  const temp = path.join(dir, `.${PROJECT_MARKER}.${process.pid}.${Date.now()}.tmp`);
  try {
    fs.writeFileSync(temp, `${JSON.stringify({ _note: NOTE, ...marker }, null, 2)}\n`, { flag: 'wx', mode: 0o644 });
    fs.renameSync(temp, file);
  } finally { fs.rmSync(temp, { force: true }); }
}

/** The git exclude file for the repository containing `dir`, if any (worktrees use the common dir). */
function gitExcludeFile(dir: string): string | null {
  const home = normalizeSessionCwd(os.homedir());
  for (let current = dir; ; current = path.dirname(current)) {
    const dotGit = path.join(current, '.git');
    try {
      const stat = fs.lstatSync(dotGit);
      if (stat.isDirectory()) return path.join(dotGit, 'info', 'exclude');
      if (stat.isFile()) {
        const gitdir = fs.readFileSync(dotGit, 'utf8').match(/^gitdir:\s*(.+)\s*$/m)?.[1];
        if (!gitdir) return null;
        const resolved = path.resolve(current, gitdir);
        let common = resolved;
        try { common = path.resolve(resolved, fs.readFileSync(path.join(resolved, 'commondir'), 'utf8').trim()); } catch { /* Not a worktree. */ }
        return path.join(common, 'info', 'exclude');
      }
    } catch { /* No .git here. */ }
    const parent = path.dirname(current);
    if (parent === current || (home && sessionCwdKey(current) === sessionCwdKey(home))) return null;
  }
}

/** Keep the marker out of `git status` without editing the project's .gitignore. */
function excludeFromGit(dir: string): void {
  const exclude = gitExcludeFile(dir);
  if (!exclude) return;
  try {
    const existing = fs.existsSync(exclude) ? fs.readFileSync(exclude, 'utf8') : '';
    if (existing.split(/\r?\n/).some((line) => line.trim() === PROJECT_MARKER || line.trim() === `/${PROJECT_MARKER}`)) return;
    fs.mkdirSync(path.dirname(exclude), { recursive: true });
    fs.appendFileSync(exclude, `${existing && !existing.endsWith('\n') ? '\n' : ''}# Cortex project marker\n${PROJECT_MARKER}\n`);
  } catch { /* Read-only or unusual repository layout. */ }
}

/**
 * Make sure a folder Cortex runs sessions in carries a marker and return its
 * project ID. A copy made while the original still exists gets its own ID; a
 * copy whose original is gone inherits it.
 */
export function ensureProjectMarker(cwd: string): string | null {
  const dir = normalizeSessionCwd(cwd);
  if (!dir || !markable(dir)) return null;
  try {
    if (!fs.statSync(dir).isDirectory()) return null;
    const existing = readProjectMarker(dir);
    if (existing && sessionCwdKey(existing.path) === sessionCwdKey(dir)) {
      excludeFromGit(dir);
      return existing.projectId;
    }
    let projectId = existing?.projectId || randomUUID();
    if (existing && readProjectMarker(existing.path)?.projectId === existing.projectId) projectId = randomUUID();
    writeMarker(dir, { version: 1, projectId, path: dir, createdAt: existing && projectId === existing.projectId ? existing.createdAt : new Date().toISOString() });
    excludeFromGit(dir);
    return projectId;
  } catch {
    return null;
  }
}

/** Point a found copy's marker at its new location so later copies of it are told apart. */
export function adoptProjectMarker(dir: string): void {
  const marker = readProjectMarker(dir);
  if (!marker || sessionCwdKey(marker.path) === sessionCwdKey(dir)) return;
  try { writeMarker(dir, { ...marker, path: dir }); } catch { /* Read-only copy still resolves. */ }
}
