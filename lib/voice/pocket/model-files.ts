import fs from 'fs';
import path from 'path';
import { POCKET_RELEASE_BYTES, pocketModelFiles, pocketModelDir, pocketProfilePath, voiceTtsRoot } from './manifest';

/**
 * Filesystem-only readback of the Pocket model: no network, no Python, no
 * hashing (a capability probe runs on every poll). Full sha256 verification
 * happens once at install time and again inside `scripts/tts_pocket.py` at load.
 */

/** True when model + tokenizer exist with their pinned byte sizes and are regular files. */
export function pocketModelOnDisk(dir: string = pocketModelDir()): boolean {
  for (const [name, { bytes }] of Object.entries(pocketModelFiles())) {
    try {
      const stat = fs.lstatSync(path.join(dir, name));
      if (!stat.isFile() || stat.size !== bytes) return false;
    } catch {
      return false;
    }
  }
  return true;
}

export function pocketProfileOnDisk(): boolean {
  try {
    const stat = fs.lstatSync(pocketProfilePath());
    return stat.isFile() && stat.size > 0;
  } catch {
    return false;
  }
}

/** The resumable archive transfer. It exists only while a download is unfinished. */
export function pocketArchivePath(): string {
  return path.join(voiceTtsRoot(), '.downloads', 'Pocket-English-model.tar.gz');
}

/** Bytes of an interrupted archive transfer (`<archive>.partial`); 0 when none. */
export function pocketPartialBytes(): number {
  try {
    const stat = fs.statSync(`${pocketArchivePath()}.partial`);
    return stat.isFile() ? Math.min(stat.size, POCKET_RELEASE_BYTES) : 0;
  } catch {
    return 0;
  }
}
