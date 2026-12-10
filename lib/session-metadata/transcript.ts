import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import { normalizeSessionCwd } from './path';

const cache = new Map<string, { signature: string; cwd: string | null }>();

function cwdFromLine(line: string): string | null {
  if (!/"(?:cwd|working_directory)"\s*:/.test(line)) return null;
  try {
    const entry = JSON.parse(line);
    const payload = entry?.payload && typeof entry.payload === 'object' ? entry.payload : null;
    // Only explicit session fields. Tool arguments and prompt text are not cwd authority.
    return normalizeSessionCwd(entry?.cwd) || normalizeSessionCwd(payload?.cwd)
      || normalizeSessionCwd(entry?.working_directory) || normalizeSessionCwd(payload?.working_directory);
  } catch { return null; }
}

function scan(file: string): string | null {
  const fd = fs.openSync(file, 'r');
  try {
    const decoder = new StringDecoder('utf8');
    const buffer = Buffer.alloc(64 * 1024);
    let pending = '';
    for (;;) {
      const read = fs.readSync(fd, buffer, 0, buffer.length, null);
      if (!read) break;
      pending += decoder.write(buffer.subarray(0, read));
      let newline: number;
      while ((newline = pending.indexOf('\n')) >= 0) {
        const cwd = cwdFromLine(pending.slice(0, newline));
        if (cwd) return cwd;
        pending = pending.slice(newline + 1);
      }
    }
    return cwdFromLine(pending + decoder.end());
  } finally { fs.closeSync(fd); }
}

/** Scan complete JSONL records to EOF, with no head-byte or record-count cutoff. */
export function transcriptSessionCwd(file: string): string | null {
  if (!/\.jsonl(?:\.zst)?$/.test(file)) return null;
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink()) return null;
    const signature = `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;
    const previous = cache.get(file);
    if (previous?.signature === signature) return previous.cwd;
    let cwd: string | null;
    if (file.endsWith('.zst')) {
      const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-cwd-'));
      try {
        const expanded = path.join(scratch, 'rollout.jsonl');
        const fd = fs.openSync(expanded, 'wx', 0o600);
        let result;
        try { result = spawnSync('zstd', ['-dc', '--', file], { stdio: ['ignore', fd, 'ignore'], timeout: 30_000 }); }
        finally { fs.closeSync(fd); }
        cwd = result.status === 0 ? scan(expanded) : null;
      } finally { fs.rmSync(scratch, { recursive: true, force: true }); }
    } else cwd = scan(file);
    if (cache.size >= 512) cache.delete(cache.keys().next().value!);
    cache.set(file, { signature, cwd });
    return cwd;
  } catch { return null; }
}
