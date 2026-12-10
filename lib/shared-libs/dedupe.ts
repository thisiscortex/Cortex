import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { acquireInstanceLock, tryAcquireInstanceLock } from '../voice/tts-lock';
import { sha256File } from './hash';
import { sharedLibsStoreDir } from './paths';
import { scanRoots, TEMP_MARK, type Candidate } from './scan';
import type { DedupeOptions, DedupePlanItem, DedupeResult, DedupeRoot, DedupeSkip } from './types';

const MIB = 1024 * 1024;
const STRAY_TEMP = new RegExp(`^\\..+${TEMP_MARK.replace(/\./g, '\\.')}\\d+-[0-9a-f]+$`);
const PRUNE_MIN_AGE_MS = 60_000;

type Extra = { wait?: boolean };

function nearestExisting(dir: string): string {
  let current = path.resolve(dir);
  for (;;) {
    if (fs.existsSync(current)) return current;
    const parent = path.dirname(current);
    if (parent === current) return current;
    current = parent;
  }
}

function sameFile(stat: fs.Stats, c: Candidate): boolean {
  return stat.isFile() && stat.ino === c.ino && stat.dev === c.dev && stat.size === c.size && stat.mtimeMs === c.mtimeMs;
}

function errorCode(error: unknown): string {
  return (error as NodeJS.ErrnoException).code ?? 'ERR';
}

function emptyResult(dryRun: boolean, storeDir: string): DedupeResult {
  return { status: 'done', dryRun, storeDir, filesScanned: 0, candidates: 0, filesHashed: 0, groups: [], relinked: 0, bytesSaved: 0, skipped: [], pruned: [] };
}

/**
 * Replace byte-identical native libraries / weights across `roots` with
 * hardlinks to ONE canonical file in a content-addressed store.
 *
 * Safety model:
 *  - identity is the sha256 of the bytes (+ the executable bit), nothing else;
 *    same size / same name / same package version never merges anything;
 *  - a path is replaced by `link(store, temp-in-same-dir)` then `rename(temp, path)`:
 *    rename is atomic, so every path always exists with either the old or the new
 *    (identical) bytes; a kill in between leaves at most an unreferenced temp link;
 *  - a process that has the old file open or mmapped keeps its inode alive;
 *  - the Mach-O code signature lives inside the bytes, so it stays valid;
 *  - regular files only, symlinks never followed, `*.app` bundles skipped;
 *  - a path changed since it was hashed (inode / size / mtime) is skipped;
 *  - a path on another volume cannot be hardlinked and is skipped and reported,
 *    never copied.
 * Two runs never overlap: a non-dry run holds a cross-process instance lock.
 */
export async function dedupeRoots(roots: readonly DedupeRoot[], options: DedupeOptions & Extra = {}): Promise<DedupeResult> {
  const dryRun = options.dryRun !== false;
  const storeDir = options.storeDir ?? sharedLibsStoreDir();
  if (dryRun) return await run(roots, options, dryRun, storeDir);
  const lockFile = path.join(path.dirname(storeDir), '.locks', 'dedupe.lock');
  if (options.wait) {
    const lock = await acquireInstanceLock(lockFile, { label: 'shared-libs-dedupe' });
    try { return await run(roots, options, dryRun, storeDir); } finally { lock.release(); }
  }
  const lock = tryAcquireInstanceLock(lockFile, 'shared-libs-dedupe');
  if (!lock.acquired) {
    return { ...emptyResult(false, storeDir), status: 'already-running', holder: { pid: lock.holder.pid, label: lock.holder.label } };
  }
  try { return await run(roots, options, dryRun, storeDir); } finally { lock.release(); }
}

async function run(roots: readonly DedupeRoot[], options: DedupeOptions, dryRun: boolean, storeDir: string): Promise<DedupeResult> {
  const minBytes = options.minBytes ?? MIB;
  const link = options.linkImpl ?? fs.linkSync;
  const result = emptyResult(dryRun, storeDir);
  if (!dryRun) {
    fs.mkdirSync(storeDir, { recursive: true, mode: 0o700 });
    sweepStoreTemps(storeDir);
  }
  const storeDev = fs.statSync(nearestExisting(storeDir)).dev;

  const scan = scanRoots(roots, minBytes, storeDir);
  result.filesScanned = scan.files;
  result.candidates = scan.candidates.length;
  result.skipped.push(...scan.skipped);
  if (!dryRun) {
    for (const stray of scan.strayTemps) {
      if (STRAY_TEMP.test(path.basename(stray))) fs.rmSync(stray, { force: true });
    }
  }

  const storeSizes = storeFileSizes(storeDir);
  const bySize = new Map<number, Candidate[]>();
  for (const c of scan.candidates) {
    const list = bySize.get(c.size);
    if (list) list.push(c); else bySize.set(c.size, [c]);
  }
  const hashByInode = new Map<string, string>();
  const groups = new Map<string, Candidate[]>();
  for (const same of bySize.values()) {
    // A size held by one path (and no store entry of that size to join) cannot match anything: skip hashing it.
    for (const c of same) {
      const id = `${c.dev}:${c.ino}`;
      let hash = hashByInode.get(id);
      if (!hash) {
        if (same.length < 2 && !storeSizes.has(c.size)) continue;
        try { hash = await sha256File(c.path); } catch { result.skipped.push({ path: c.path, reason: 'unreadable' }); continue; }
        hashByInode.set(id, hash);
        result.filesHashed += 1;
      }
      const key = `${hash}${c.mode & 0o111 ? 'x' : ''}`;
      const list = groups.get(key);
      if (list) list.push(c); else groups.set(key, [c]);
    }
  }

  let index = 0;
  for (const [key, members] of groups) {
    const sha = key.slice(0, 64);
    const executable = key.length > 64;
    const size = members[0].size;
    const storeFile = path.join(storeDir, sha.slice(0, 2), key);
    let storeStat = lstatOrNull(storeFile);
    const inodes = new Map<string, Candidate[]>();
    for (const m of members) {
      const id = `${m.dev}:${m.ino}`;
      const list = inodes.get(id);
      if (list) list.push(m); else inodes.set(id, [m]);
    }
    const storeId = storeStat ? `${storeStat.dev}:${storeStat.ino}` : null;
    const usable: Candidate[] = [];
    for (const m of members) {
      if (m.dev !== storeDev) result.skipped.push({ path: m.path, reason: 'cross-volume: not on the shared-libs volume' });
      else usable.push(m);
    }
    const usableInodes = new Set(usable.map((m) => `${m.dev}:${m.ino}`));
    if (usable.length === 0) continue;
    if (!storeStat && usableInodes.size < 2) continue;
    if (storeStat && usableInodes.size === 1 && usableInodes.has(storeId!)) continue;

    if (storeStat) {
      // Never trust an existing store entry blindly: it must still hold exactly these bytes.
      let ok = storeStat.isFile() && storeStat.size === size;
      if (ok && !hashByInode.has(`s:${storeId}`)) {
        try { ok = (await sha256File(storeFile)) === sha; hashByInode.set(`s:${storeId}`, sha); } catch { ok = false; }
      }
      if (!ok) { result.skipped.push({ path: storeFile, reason: 'store entry does not match its name; not used' }); continue; }
    }

    const item: DedupePlanItem = { sha256: sha, size, executable, paths: [], bytesSaved: 0, storeFile, createsStoreFile: !storeStat };
    const replaced = new Map<string, number>();
    const source = usable[0];
    let canonicalId = storeId;
    if (!storeStat) {
      if (!dryRun) {
        const made = await createStoreFile(source, storeFile, link, result.skipped);
        if (!made) continue;
        storeStat = fs.lstatSync(storeFile);
      }
      canonicalId = `${source.dev}:${source.ino}`;
    }
    for (const m of usable) {
      const id = `${m.dev}:${m.ino}`;
      if (id === canonicalId) continue;
      if (!dryRun) {
        await options.beforeReplace?.(m.path, index);
        index += 1;
        if (!(await replacePath(m, storeFile, link, result.skipped, options.afterTempLink))) continue;
        result.relinked += 1;
      }
      item.paths.push(m.path);
      replaced.set(id, (replaced.get(id) ?? 0) + 1);
    }
    for (const [id, count] of replaced) {
      const first = inodes.get(id)![0];
      if (first.nlink === count) item.bytesSaved += size;
    }
    if (item.paths.length > 0 || item.createsStoreFile) {
      result.groups.push(item);
      result.bytesSaved += item.bytesSaved;
    }
  }
  result.groups.sort((a, b) => b.bytesSaved - a.bytesSaved);
  result.pruned = pruneStore(storeDir, dryRun);
  return result;
}

function lstatOrNull(file: string): fs.Stats | null {
  try { return fs.lstatSync(file); } catch { return null; }
}

function storeFileSizes(storeDir: string): Set<number> {
  const sizes = new Set<number>();
  let subs: string[];
  try { subs = fs.readdirSync(storeDir); } catch { return sizes; }
  for (const sub of subs) {
    let names: string[];
    try { names = fs.readdirSync(path.join(storeDir, sub)); } catch { continue; }
    for (const name of names) {
      if (name.startsWith('.')) continue;
      try { sizes.add(fs.statSync(path.join(storeDir, sub, name)).size); } catch { /* gone */ }
    }
  }
  return sizes;
}

function tempName(dir: string, base: string): string {
  return path.join(dir, `.${base}${TEMP_MARK}${process.pid}-${crypto.randomBytes(4).toString('hex')}`);
}

/** Publish a member's inode as the canonical file: link, drop write bits (keep exec), atomic rename. */
async function createStoreFile(source: Candidate, storeFile: string, link: (a: string, b: string) => void, skipped: DedupeSkip[]): Promise<boolean> {
  const dir = path.dirname(storeFile);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const temporary = path.join(dir, `.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`);
  try {
    const current = lstatOrNull(source.path);
    if (!current || !sameFile(current, source)) { skipped.push({ path: source.path, reason: 'changed while scanning' }); return false; }
    link(source.path, temporary);
    const linked = fs.lstatSync(temporary);
    if (linked.ino !== source.ino || linked.size !== source.size) throw new Error('store link does not match source');
    fs.chmodSync(temporary, linked.mode & 0o555);
    fs.renameSync(temporary, storeFile);
    return true;
  } catch (error) {
    fs.rmSync(temporary, { force: true });
    skipped.push({ path: source.path, reason: errorCode(error) === 'EXDEV' ? 'cross-volume: not on the shared-libs volume' : `could not publish to the store (${errorCode(error)})` });
    return false;
  }
}

/** link(store, temp in the same directory) + rename over the original: never a moment without the file. */
async function replacePath(member: Candidate, storeFile: string, link: (a: string, b: string) => void, skipped: DedupeSkip[], afterTempLink?: (target: string) => void | Promise<void>): Promise<boolean> {
  const current = lstatOrNull(member.path);
  if (!current || !sameFile(current, member)) { skipped.push({ path: member.path, reason: 'changed during the run' }); return false; }
  const temporary = tempName(path.dirname(member.path), path.basename(member.path));
  try {
    link(storeFile, temporary);
    await afterTempLink?.(member.path);
    fs.renameSync(temporary, member.path);
    return true;
  } catch (error) {
    fs.rmSync(temporary, { force: true });
    skipped.push({ path: member.path, reason: errorCode(error) === 'EXDEV' ? 'cross-volume: not on the shared-libs volume' : `not replaced (${errorCode(error)})` });
    return false;
  }
}

function sweepStoreTemps(storeDir: string): void {
  let subs: string[];
  try { subs = fs.readdirSync(storeDir); } catch { return; }
  for (const sub of subs) {
    const dir = path.join(storeDir, sub);
    let names: string[];
    try { names = fs.readdirSync(dir); } catch { continue; }
    for (const name of names) if (name.startsWith('.tmp-')) fs.rmSync(path.join(dir, name), { force: true });
  }
}

/** Store entries no path links to any more (nlink 1) are dead weight: remove them. */
function pruneStore(storeDir: string, dryRun: boolean): Array<{ path: string; bytes: number }> {
  const out: Array<{ path: string; bytes: number }> = [];
  let subs: string[];
  try { subs = fs.readdirSync(storeDir); } catch { return out; }
  for (const sub of subs) {
    const dir = path.join(storeDir, sub);
    let names: string[];
    try { names = fs.readdirSync(dir); } catch { continue; }
    for (const name of names) {
      if (name.startsWith('.')) continue;
      const file = path.join(dir, name);
      const stat = lstatOrNull(file);
      if (!stat?.isFile() || stat.nlink !== 1 || Date.now() - stat.mtimeMs < PRUNE_MIN_AGE_MS) continue;
      out.push({ path: file, bytes: stat.size });
      if (!dryRun) fs.rmSync(file, { force: true });
    }
    if (!dryRun) { try { fs.rmdirSync(dir); } catch { /* not empty */ } }
  }
  return out;
}
