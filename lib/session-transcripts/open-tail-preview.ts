import fs from 'node:fs';
import path from 'node:path';
import { normalizeCodexTranscriptLines } from './codex-parser';
import { codexParserMessageToChat, createCodexHostParserPolicy } from './codex-host-policy';
import type { ChatMessage } from '@/lib/types';
import { cwdToSlug } from '@/lib/sessions';

const MAX_TAIL_BYTES = 1024 * 1024;
const MAX_PREVIEW_BYTES = 512 * 1024;

async function tailSnapshotStillValid(input: {
  handle: fs.promises.FileHandle;
  filePath: string;
  before: fs.Stats;
  start: number;
  buffer: Buffer;
}): Promise<boolean> {
  const [afterHandle, afterPath] = await Promise.all([
    input.handle.stat(),
    fs.promises.stat(input.filePath),
  ]);
  if (!afterHandle.isFile() || !afterPath.isFile()
    || afterHandle.dev !== input.before.dev || afterHandle.ino !== input.before.ino
    || afterPath.dev !== input.before.dev || afterPath.ino !== input.before.ino
    || afterHandle.size < input.before.size || afterPath.size < input.before.size) return false;

  // An active provider may append after the opening stat. Re-read the exact
  // bounded range we parsed so append-only growth can paint immediately while
  // rewrites, truncation/regrowth and replacement remain preview-ineligible.
  const verification = Buffer.allocUnsafe(input.buffer.length);
  let read = 0;
  while (read < verification.length) {
    const next = await input.handle.read(verification, read, verification.length - read, input.start + read);
    if (!next.bytesRead) return false;
    read += next.bytesRead;
  }
  return verification.equals(input.buffer);
}

/** Optional display-only recent turn. Canonical worker read always follows.
 * The caller resolves/validates provider authority before passing this path.
 */
export async function readCodexOpeningTail(input: {
  filePath: string; fileRevision: string; cwd: string | null; sessionId: string;
}): Promise<ChatMessage[] | null> {
  if (!input.filePath.endsWith('.jsonl') || !input.cwd) return null;
  const handle = await fs.promises.open(input.filePath, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const before = await handle.stat();
    const [expectedDev, expectedIno, expectedSize] = input.fileRevision.split(':');
    if (!before.isFile() || String(before.dev) !== expectedDev || String(before.ino) !== expectedIno
      || !Number.isSafeInteger(Number(expectedSize)) || before.size < Number(expectedSize)) return null;
    const start = Math.max(0, before.size - MAX_TAIL_BYTES);
    const buffer = Buffer.alloc(before.size - start);
    let read = 0;
    while (read < buffer.length) {
      const next = await handle.read(buffer, read, buffer.length - read, start + read);
      if (!next.bytesRead) return null;
      read += next.bytesRead;
    }
    const lines = buffer.toString('utf8').split('\n');
    if (start > 0) lines.shift();
    if (buffer.length && buffer.at(-1) !== 10) lines.pop(); // Never publish a partial final record.
    const cwd = input.cwd;
    const parsed = normalizeCodexTranscriptLines([
      JSON.stringify({ type: 'session_meta', payload: { id: input.sessionId, cwd } }),
      ...lines,
    ], createCodexHostParserPolicy({
      titleResolver: () => '',
      projectResolver: () => ({ slug: cwdToSlug(cwd), label: path.basename(cwd) }),
      defaultCwd: () => cwd,
    }));
    if (parsed.sessionId !== input.sessionId || parsed.cwd !== cwd) return null;
    const messages = parsed.messages.map(codexParserMessageToChat);
    const lastUser = messages.findLastIndex((message) => message.role === 'user');
    // Long active turns can push their user boundary outside the bounded tail.
    // A complete standalone assistant text record is still safe display data;
    // never invent an orphan tool call/result or treat this as canonical history.
    const preview = lastUser >= 0 ? messages.slice(lastUser)
      : messages.filter(message => message.role === 'assistant' && message.text.trim()
        && !message.toolUses?.length && !message.images?.length).slice(-1);
    if (!preview.length) return null;
    if (Buffer.byteLength(JSON.stringify(preview)) > MAX_PREVIEW_BYTES) return null;
    if (!await tailSnapshotStillValid({ handle, filePath: input.filePath, before, start, buffer })) return null;
    return preview;
  } finally {
    await handle.close();
  }
}
