import fs from 'fs';
import path from 'path';
import { VISUALIZE_CACHE_DIR } from '../paths';
import { validVisualizeId } from './snapshot';
export function validateWidgetState(state: unknown): Record<string, unknown> {
  if (!state || typeof state !== 'object' || Array.isArray(state)) throw new Error('Widget state must be an object');
  const value = { modelContent: null, privateContent: null, ...state } as Record<string, unknown>;
  if ('imageIds' in value && (!Array.isArray(value.imageIds) || value.imageIds.length)) throw new Error('Images unsupported');
  const serialized = JSON.stringify(value, (_key, item) => {
    if ((typeof item === 'number' && !Number.isFinite(item)) || typeof item === 'undefined' || typeof item === 'function' || typeof item === 'symbol') throw new Error('Widget state must contain JSON values');
    return item;
  });
  if (Buffer.byteLength(serialized) > 16 * 1024) throw new Error('Widget state exceeds 16 KiB');
  return value;
}
export function readWidgetState(id: string, dir = VISUALIZE_CACHE_DIR): Record<string, unknown> | null {
  if (!validVisualizeId(id)) return null;
  try { return validateWidgetState(JSON.parse(fs.readFileSync(path.join(dir, id + '.state.json'), 'utf8'))); } catch { return null; }
}
export function writeWidgetState(id: string, state: unknown, dir = VISUALIZE_CACHE_DIR): void {
  if (!validVisualizeId(id)) throw new Error('Invalid visualization id');
  const value = validateWidgetState(state);
  fs.writeFileSync(path.join(dir, id + '.state.json'), JSON.stringify(value), { mode: 0o600 });
}
