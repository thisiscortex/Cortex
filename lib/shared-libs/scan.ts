import fs from 'node:fs';
import path from 'node:path';
import type { DedupeRoot, DedupeSkip } from './types';

export const NATIVE_EXTENSIONS = new Set(['.dylib', '.so', '.node', '.pyd']);
export const WEIGHT_EXTENSIONS = new Set(['.safetensors', '.bin', '.gguf', '.pt']);
export const LARGE_IN_SITE_PACKAGES = 8 * 1024 * 1024;
/** Left-behind link-to-temp names of an interrupted run. */
export const TEMP_MARK = '.cortex-dedupe-';

export interface Candidate {
  path: string;
  size: number;
  dev: number;
  ino: number;
  nlink: number;
  mode: number;
  mtimeMs: number;
  uid: number;
}

export interface ScanResult { candidates: Candidate[]; files: number; skipped: DedupeSkip[]; strayTemps: string[] }

function isInside(child: string, parent: string): boolean {
  return child === parent || child.startsWith(parent + path.sep);
}

/**
 * Regular files only. Symlinks are never followed (not even to directories),
 * a root is resolved once and nothing outside it is visited, `*.app` bundles
 * (signed third-party code), `__pycache__` and the store itself are skipped.
 */
export function scanRoots(roots: readonly DedupeRoot[], minBytes: number, storeDir: string): ScanResult {
  const out: ScanResult = { candidates: [], files: 0, skipped: [], strayTemps: [] };
  const seen = new Set<string>();
  const uid = typeof process.getuid === 'function' ? process.getuid() : -1;
  const realStore = (() => { try { return fs.realpathSync(storeDir); } catch { return path.resolve(storeDir); } })();
  for (const root of roots) {
    let real: string;
    try { real = fs.realpathSync(root.path); } catch { out.skipped.push({ path: root.path, reason: 'root missing' }); continue; }
    const stack = [real];
    while (stack.length) {
      const dir = stack.pop()!;
      let entries: fs.Dirent[];
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { out.skipped.push({ path: dir, reason: 'unreadable directory' }); continue; }
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (isInside(full, realStore)) continue;
        let stat: fs.Stats;
        try { stat = fs.lstatSync(full); } catch { continue; }
        if (stat.isSymbolicLink()) continue;
        if (stat.isDirectory()) {
          if (entry.name.endsWith('.app')) { out.skipped.push({ path: full, reason: 'signed app bundle' }); continue; }
          if (entry.name === '__pycache__') continue;
          stack.push(full);
          continue;
        }
        if (!stat.isFile()) continue;
        out.files += 1;
        if (entry.name.includes(TEMP_MARK)) { out.strayTemps.push(full); continue; }
        if (stat.size < minBytes || seen.has(full)) continue;
        const ext = path.extname(entry.name).toLowerCase();
        const inSite = full.includes(`${path.sep}site-packages${path.sep}`);
        const wanted = NATIVE_EXTENSIONS.has(ext)
          || (root.kinds !== 'native' && WEIGHT_EXTENSIONS.has(ext))
          || (inSite && stat.size >= LARGE_IN_SITE_PACKAGES);
        if (!wanted) continue;
        if (uid !== -1 && stat.uid !== uid) { out.skipped.push({ path: full, reason: 'owned by another user' }); continue; }
        seen.add(full);
        out.candidates.push({ path: full, size: stat.size, dev: stat.dev, ino: stat.ino, nlink: stat.nlink, mode: stat.mode, mtimeMs: stat.mtimeMs, uid: stat.uid });
      }
    }
  }
  return out;
}
