import fs from 'fs/promises';
import path from 'path';
import type { ModelStoreKind, ScannedModel } from './types';

/**
 * Read-only scan of the single-file model formats: openai-whisper `.pt`,
 * loose GGUF (llama.cpp / LM Studio), and GGML (whisper.cpp).
 *
 * The key is the file name, not the path, so the same GGUF sitting in
 * `~/models` and in LM Studio's store is reported as one model with two
 * copies. Same name with different bytes is possible in theory; the location
 * list keeps both paths visible so the user can tell.
 */

interface FileFormat {
  store: ModelStoreKind;
  extension: string;
  /** How deep below the root model files may sit (LM Studio: publisher/repo/file). */
  maxDepth: number;
}

const FORMATS: Record<'whisper-pt' | 'gguf' | 'ggml', FileFormat> = {
  'whisper-pt': { store: 'whisper-pt', extension: '.pt', maxDepth: 0 },
  gguf: { store: 'gguf', extension: '.gguf', maxDepth: 3 },
  ggml: { store: 'ggml', extension: '.bin', maxDepth: 1 },
};

async function collect(dir: string, format: FileFormat, depth: number, out: string[]): Promise<void> {
  let entries: import('fs').Dirent[];
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    // Never follow symlinks: they point into another store we already scan,
    // or somewhere outside the model roots entirely.
    if (entry.isSymbolicLink() || entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isFile() && entry.name.toLowerCase().endsWith(format.extension)) out.push(full);
    else if (entry.isDirectory() && depth < format.maxDepth) await collect(full, format, depth + 1, out);
  }
}

function keyId(store: ModelStoreKind, fileName: string): string {
  if (store === 'whisper-pt') return fileName.replace(/\.pt$/i, '');
  return fileName.toLowerCase();
}

export async function scanModelFiles(
  kind: keyof typeof FORMATS,
  roots: string[],
): Promise<ScannedModel[]> {
  const format = FORMATS[kind];
  const out: ScannedModel[] = [];
  const seen = new Set<string>();
  for (const root of roots) {
    const files: string[] = [];
    await collect(root, format, 0, files);
    for (const file of files) {
      const resolved = path.resolve(file);
      if (seen.has(resolved)) continue;
      seen.add(resolved);
      try {
        const stat = await fs.lstat(resolved);
        const name = path.basename(resolved);
        const id = keyId(format.store, name);
        out.push({
          key: `${format.store}:${id}`,
          displayName: format.store === 'whisper-pt' ? `whisper ${id}` : name,
          location: {
            store: format.store,
            path: resolved,
            sizeBytes: stat.size,
            scope: 'shared',
            modifiedAt: Math.round(stat.mtimeMs),
            ...(stat.nlink > 1 ? { linked: true } : {}),
          },
        });
      } catch {
        // Removed mid-scan.
      }
    }
  }
  return out;
}
