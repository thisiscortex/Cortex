import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_LOCAL_SESSION_CWD } from '@/lib/paths';

/** Resolve only an existing directory, except for Cortex's one owned draft cwd. */
export function validRealtimeDirectory(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const cwd = path.resolve(value.trim().replace(/^~(?=$|\/)/, process.env.HOME || ''));
  try {
    return fs.statSync(cwd).isDirectory() ? cwd : null;
  } catch {
    if (cwd !== DEFAULT_LOCAL_SESSION_CWD) return null;
    try {
      fs.mkdirSync(cwd, { recursive: true });
      return fs.statSync(cwd).isDirectory() ? cwd : null;
    } catch {
      return null;
    }
  }
}
