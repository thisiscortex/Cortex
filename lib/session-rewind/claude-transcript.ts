/**
 * Pure cut of a Claude CLI session JSONL at a user record. Claude resumes the
 * chain ending at the last message record, so dropping the selected user record
 * and everything after it makes the previous turn the new leaf. Verified
 * against `claude --resume` (the model only remembers the kept turns).
 */

// Rename records are "last wins" metadata, not conversation; keep them so a
// rewind never resets a user-chosen title.
const PRESERVED_TAIL_TYPES = new Set(['custom-title', 'ai-title']);
const MESSAGE_TYPES = new Set(['user', 'assistant']);

export type ClaudeRewindCutResult =
  | { readonly ok: true; readonly kept: string[]; readonly removed: string[] }
  | { readonly ok: false; readonly reason: 'not_found' | 'ambiguous' | 'first_message' };

function recordType(line: string): { type?: unknown; uuid?: unknown } | null {
  try {
    const value: unknown = JSON.parse(line);
    return value && typeof value === 'object' ? value as { type?: unknown; uuid?: unknown } : null;
  } catch {
    return null;
  }
}

export function cutClaudeTranscriptBeforeUser(lines: readonly string[], userUuid: string): ClaudeRewindCutResult {
  const records = lines.map(recordType);
  const matches = records.flatMap((record, index) => record?.type === 'user' && record.uuid === userUuid ? [index] : []);
  if (matches.length === 0) return { ok: false, reason: 'not_found' };
  if (matches.length > 1) return { ok: false, reason: 'ambiguous' };
  let cut = matches[0];
  // The CLI writes enqueue/dequeue records just before the user record of the
  // same prompt; they belong to the removed turn.
  while (cut > 0 && records[cut - 1]?.type === 'queue-operation') cut -= 1;
  // Claude cannot resume a session with no message records left.
  if (!records.slice(0, cut).some((record) => MESSAGE_TYPES.has(String(record?.type)))) {
    return { ok: false, reason: 'first_message' };
  }
  const tail = lines.slice(cut);
  const tailRecords = records.slice(cut);
  const preserved = tail.filter((_, index) => PRESERVED_TAIL_TYPES.has(String(tailRecords[index]?.type)));
  const removed = tail.filter((_, index) => !PRESERVED_TAIL_TYPES.has(String(tailRecords[index]?.type)));
  return { ok: true, kept: [...lines.slice(0, cut), ...preserved], removed };
}
