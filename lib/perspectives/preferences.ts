import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { STATE_DIR } from '@/lib/paths';
import { listPerspectives } from './store';
import { PERSPECTIVE_ID_RE } from './types';

export interface BrainPreferences {
  version: 1;
  initialized: boolean;
  pinnedIds: string[];
  view: 'list' | 'categories';
}
export type BrainPreferencesPatch = Partial<Pick<BrainPreferences, 'pinnedIds' | 'view'>>;
const file = path.join(STATE_DIR, 'brain-preferences.json');

function validate(value: BrainPreferencesPatch): void {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid Brain preferences.');
  if (Object.keys(value).some((key) => key !== 'pinnedIds' && key !== 'view')) throw new Error('Unknown Brain preference.');
  if (value.pinnedIds !== undefined && (!Array.isArray(value.pinnedIds) || value.pinnedIds.length > 100 || value.pinnedIds.some((id) => typeof id !== 'string' || !PERSPECTIVE_ID_RE.test(id)))) throw new Error('pinnedIds must contain at most 100 valid Brain IDs.');
  if (value.view !== undefined && value.view !== 'list' && value.view !== 'categories') throw new Error('view must be list or categories.');
}

export function readBrainPreferences(): BrainPreferences {
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 16 * 1024) throw new Error('Invalid Brain preference file.');
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (raw.version !== 1 || raw.initialized !== true) throw new Error('Invalid Brain preference version.');
    validate({ pinnedIds: raw.pinnedIds, view: raw.view });
    if (!Array.isArray(raw.pinnedIds) || !raw.view) throw new Error('Incomplete Brain preferences.');
    return { version: 1, initialized: true, pinnedIds: [...new Set<string>(raw.pinnedIds)], view: raw.view };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return { version: 1, initialized: false, pinnedIds: listPerspectives().filter((brain) => !brain.builtIn).map((brain) => brain.id).slice(0, 100), view: 'list' };
  }
}

/** Migration only seeds an absent host file, never overwrites MCP/UI preferences. */
export function writeBrainPreferences(patch: BrainPreferencesPatch, migrateOnly = false): BrainPreferences {
  validate(patch);
  const current = readBrainPreferences();
  if (migrateOnly && current.initialized) return current;
  const next: BrainPreferences = { ...current, ...patch, initialized: true, pinnedIds: [...new Set(patch.pinnedIds ?? current.pinnedIds)] };
  fs.mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 });
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temporary, JSON.stringify(next), { mode: 0o600, flag: 'wx' });
    fs.renameSync(temporary, file);
  } finally {
    try { fs.unlinkSync(temporary); } catch { /* already renamed */ }
  }
  return next;
}
