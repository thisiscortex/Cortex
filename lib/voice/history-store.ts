import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { CORTEX_DATA_DIR } from '@/lib/paths';
import { ACTIVE_PRODUCT_ID } from '@/lib/product/profile';
import { sessionCatalogProviderHome } from '@/lib/session-catalog/provider-home';
import { iterateJsonlSnapshot } from '@/lib/session-transcripts/jsonl-source';
import type { EngineKind } from '@/lib/engines/types';
import type { VoiceHistoryTurn } from './history-types';

export function voiceHistoryHomeKey(provider: EngineKind): string {
  return `sch1_${createHash('sha256').update(`${provider}\0${sessionCatalogProviderHome(provider)}`).digest('base64url')}`;
}
export function voiceHistoryFile(provider: EngineKind, sessionId: string, homeKey = voiceHistoryHomeKey(provider)): string {
  const digest = createHash('sha256').update([ACTIVE_PRODUCT_ID, provider, homeKey, sessionId].join('\0')).digest('hex');
  return path.join(CORTEX_DATA_DIR, 'voice-history', digest + '.jsonl');
}
export function validVoiceHistoryTurn(value: unknown): value is VoiceHistoryTurn {
  const row = value as VoiceHistoryTurn;
  return !!row && typeof row === 'object' && typeof row.id === 'string' && row.id.length > 0 && row.id.length <= 200
    && (row.role === 'user' || row.role === 'assistant') && typeof row.text === 'string'
    && row.text.length > 0 && row.text.length <= 1_000_000 && Number.isSafeInteger(row.timestamp) && row.timestamp > 0;
}
function assertHistoryParent(file: string): void {
  const parent = path.dirname(file);
  if (fs.existsSync(parent)) {
    const leaf = fs.lstatSync(parent);
    if (!leaf.isDirectory() || leaf.isSymbolicLink()) throw new Error('Voice history parent must be a private directory');
  }
}
export function readVoiceHistoryFile(file: string): VoiceHistoryTurn[] {
  assertHistoryParent(file);
  if (!fs.existsSync(file)) return [];
  const leaf = fs.lstatSync(file);
  if (!leaf.isFile() || leaf.isSymbolicLink() || leaf.nlink !== 1) throw new Error('Voice history must be a private regular file');
  const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
  try {
    const stat = fs.fstatSync(fd);
    if (stat.dev !== leaf.dev || stat.ino !== leaf.ino) throw new Error('Voice history changed during open');
    const rows: VoiceHistoryTurn[] = [];
    const seen = new Set<string>();
    const lastByte = Buffer.alloc(1);
    if (stat.size) fs.readSync(fd, lastByte, 0, 1, stat.size-1);
    const accept = (line: string, final: boolean) => {
      if (!line.trim()) return;
      let row: unknown;
      try { row = JSON.parse(line); }
      catch (error) { if (final && lastByte[0] !== 10) return; throw error; }
      if (!validVoiceHistoryTurn(row)) throw new Error('Voice history contains an invalid record');
      if (!seen.has(row.id)) { rows.push(row); seen.add(row.id); }
    };
    let pending: string | null = null;
    for (const line of iterateJsonlSnapshot(fd, stat.size)) {
      if (pending !== null) accept(pending, false);
      pending = line;
    }
    if (pending !== null) accept(pending, true);
    return rows;
  } finally { fs.closeSync(fd); }
}
export function appendVoiceHistoryFile(file: string, row: VoiceHistoryTurn): void {
  if (!validVoiceHistoryTurn(row)) throw new Error('Invalid finalized voice history');
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  assertHistoryParent(file);
  const previous = readVoiceHistoryFile(file);
  if (previous.some(item => item.id === row.id)) return;
  const fd = fs.openSync(file, fs.constants.O_APPEND | fs.constants.O_CREAT | fs.constants.O_RDWR | (fs.constants.O_NOFOLLOW || 0), 0o600);
  try {
    if (!fs.fstatSync(fd).isFile() || fs.fstatSync(fd).nlink !== 1) throw new Error('Voice history is not a private regular file');
    // A killed append may leave only an uncommitted tail. Preserve all prior
    // records and either finish a valid final line or discard that torn tail.
    let size = fs.fstatSync(fd).size;
    if (size) {
      const tailSize = Math.min(size, 8 * 1024 * 1024), tail = Buffer.alloc(tailSize);
      fs.readSync(fd, tail, 0, tail.length, size - tailSize);
      if (tail[tail.length-1] !== 10) {
        const newline = tail.lastIndexOf(10);
        if (newline < 0 && tailSize < size) throw new Error('Voice history tail exceeds the record bound');
        const offset = size - tailSize + newline + 1;
        let complete = false;
        try { complete = validVoiceHistoryTurn(JSON.parse(tail.subarray(newline+1).toString('utf8'))); } catch {}
        if (complete) fs.writeSync(fd, '\n'); else fs.ftruncateSync(fd, offset);
      }
    }
    size = fs.fstatSync(fd).size;
    try { fs.writeFileSync(fd, JSON.stringify(row) + '\n'); fs.fsyncSync(fd); }
    catch (error) { fs.ftruncateSync(fd, size); throw error; }
  } finally { fs.closeSync(fd); }
}
/** A line still being spoken is written again as it grows; its place and time stay. */
export function upsertVoiceHistoryFile(file: string, row: VoiceHistoryTurn): void {
  const rows = readVoiceHistoryFile(file);
  const index = rows.findIndex(item => item.id === row.id);
  if (index < 0) return appendVoiceHistoryFile(file, row);
  if (rows[index].text === row.text) return;
  rows[index] = { ...rows[index], text: row.text };
  replaceVoiceHistoryFile(file, rows);
}
export function replaceVoiceHistoryFile(file: string, rows: readonly VoiceHistoryTurn[]): void {
  if (!rows.every(validVoiceHistoryTurn)) throw new Error('Invalid voice history snapshot');
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  assertHistoryParent(file);
  const staged = file + '.' + randomUUID() + '.tmp';
  try {
    fs.writeFileSync(staged, rows.map(row => JSON.stringify(row)).join('\n') + (rows.length ? '\n' : ''), { flag: 'wx', mode: 0o600 });
    fs.renameSync(staged, file);
  } finally { fs.rmSync(staged, { force: true }); }
}


export function removeVoiceHistory(provider: EngineKind, sessionId: string): void {
  const file = voiceHistoryFile(provider, sessionId);
  assertHistoryParent(file);
  fs.rmSync(file, { force: true });
}
