import fs from 'node:fs/promises';
import path from 'node:path';

const READ_BYTES = 64 * 1024;

/** Metadata only, with the same newest-file ordering as the legacy scan. */
export async function newestClaudeTranscriptFiles(root: string, limit: number): Promise<string[]> {
  const newest: { file: string; mtime: number }[] = [];
  async function walk(directory: string): Promise<void> {
    const entries = await fs.readdir(directory, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) await walk(file);
      else if (entry.isFile() && file.endsWith('.jsonl')) {
        const stat = await fs.stat(file).catch(() => null);
        if (!stat) continue;
        newest.push({ file, mtime: stat.mtimeMs });
        newest.sort((a, b) => b.mtime - a.mtime);
        if (newest.length > limit) newest.pop();
      }
    }
  }
  await walk(root);
  return newest.map(entry => entry.file);
}

/** Read complete records backward; memory scales with the inspected record,
 * rather than the whole file.
 * Decode after joining byte fragments so a UTF-8 character split at a chunk
 * boundary is preserved. Stop as soon as the latest real model is found.
 */
export async function readLatestClaudeTranscriptModel(file: string): Promise<string | undefined> {
  const handle = await fs.open(file, 'r').catch(() => null);
  if (!handle) return undefined;
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) return undefined;
    let position = stat.size;
    let parts: Buffer[] = [];
    const consume = (): string | undefined => {
      const line = Buffer.concat(parts.reverse()).toString('utf8').trim();
      parts = [];
      if (!line.includes('"model"')) return undefined;
      const model = JSON.parse(line)?.message?.model;
      return typeof model === 'string' && model !== '<synthetic>' ? model : undefined;
    };
    while (position > 0) {
      const length = Math.min(position, READ_BYTES);
      position -= length;
      const chunk = Buffer.allocUnsafe(length);
      let filled = 0;
      while (filled < length) {
        const { bytesRead } = await handle.read(chunk, filled, length - filled, position + filled);
        if (!bytesRead) return undefined; // A concurrent truncation invalidated this read.
        filled += bytesRead;
      }
      let end = length;
      for (let newline = chunk.lastIndexOf(10); newline >= 0; newline = newline > 0 ? chunk.lastIndexOf(10, newline - 1) : -1) {
        parts.push(chunk.subarray(newline + 1, end));
        const model = consume();
        if (model !== undefined) return model;
        end = newline;
      }
      if (end) parts.push(chunk.subarray(0, end));
    }
    return parts.length ? consume() : undefined;
  } catch {
    // Keep the legacy missing/corrupt-file fallback rather than guess a model.
    return undefined;
  } finally {
    await handle.close();
  }
}
