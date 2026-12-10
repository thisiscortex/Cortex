import fs from 'fs';
import path from 'path';
import { createHash } from 'crypto';
import { VISUALIZE_CACHE_DIR } from '../paths';
import { resolveVisualizePath, validateFragment } from './resolve';
const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
export const validVisualizeId = (id: string) => /^[a-f0-9]{64}$/.test(id);
export const visualizationStateKey = (rawPath: string, identity: string) => hash(identity + '\0' + rawPath);
export function validStateReference(id: string, key: string, dir = VISUALIZE_CACHE_DIR): boolean {
  if (!validVisualizeId(id) || !validVisualizeId(key)) return false;
  try { return fs.readFileSync(path.join(dir, key + '.ref'), 'utf8') === id && readSnapshot(id, dir) !== null; } catch { return false; }
}
export function readSnapshot(id: string, dir = VISUALIZE_CACHE_DIR): string | null {
  if (!validVisualizeId(id)) return null;
  try { return fs.readFileSync(path.join(dir, id + '.html'), 'utf8'); } catch { return null; }
}
/** Stable message references retain their first snapshot even after source changes. */
export function registerVisualization(rawPath: string, identity: string, dir = VISUALIZE_CACHE_DIR, roots?: readonly string[]): string {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const pointer = path.join(dir, visualizationStateKey(rawPath, identity) + '.ref');
  try {
    const prior = fs.readFileSync(pointer, 'utf8');
    if (readSnapshot(prior, dir) !== null) return prior;
  } catch { /* First registration. */ }
  const target = resolveVisualizePath(rawPath, roots);
  const bytes = fs.readFileSync(target);
  const fragment = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  validateFragment(fragment);
  const id = hash(bytes);
  try { fs.writeFileSync(path.join(dir, id + '.html'), bytes, { flag: 'wx', mode: 0o600 }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  // Exclusive pointer creation makes the first registration win concurrent requests.
  try { fs.writeFileSync(pointer, id, { flag: 'wx', mode: 0o600 }); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    const prior = fs.readFileSync(pointer, 'utf8');
    if (readSnapshot(prior, dir) !== null) return prior;
    fs.writeFileSync(pointer, id, { mode: 0o600 });
  }
  cleanupVisualizations(dir);
  return id;
}
/** Bound cached snapshots to 128 MiB; remove oldest entries and their state together. */
export function cleanupVisualizations(dir = VISUALIZE_CACHE_DIR): void {
  try {
    const entries = fs.readdirSync(dir).filter(n => /^[a-f0-9]{64}\.html$/.test(n)).map(name => ({name, ...fs.statSync(path.join(dir, name))})).sort((a,b) => b.mtimeMs-a.mtimeMs);
    let total = 0;
    for (const entry of entries) {
      total += entry.size;
      if (total <= 128 * 1024 * 1024) continue;
      fs.unlinkSync(path.join(dir, entry.name));
      try { fs.unlinkSync(path.join(dir, entry.name.replace('.html', '.state.json'))); } catch { /* No state. */ }
    }
    const refs = fs.readdirSync(dir).filter(n => /^[a-f0-9]{64}\.ref$/.test(n)).sort((a,b) => fs.statSync(path.join(dir,b)).mtimeMs - fs.statSync(path.join(dir,a)).mtimeMs);
    for (const [index, name] of refs.entries()) {
      if (index < 4096 && readSnapshot(fs.readFileSync(path.join(dir, name), 'utf8'), dir) !== null) continue;
      fs.unlinkSync(path.join(dir, name));
      try { fs.unlinkSync(path.join(dir, name.replace('.ref', '.state.json'))); } catch { /* No state. */ }
    }
  } catch { /* Cache cleanup must never prevent display. */ }
}
