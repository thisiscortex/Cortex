import fs from 'fs';
import { codexSessionRolloutFile } from '@/lib/engines/codex';
import { findSlugForSession, resolveSessionPath } from '@/lib/sessions';
import type { EngineKind } from '@/lib/engines/types';
import { browserContextDedupeKey } from '@/lib/browser-context-dedupe';

/**
 * The recall block rides the user message, and Claude and Codex persist user
 * messages, so sending it unchanged on every turn adds one more copy of the same
 * beliefs to the context. This drops the beliefs the resumed conversation
 * already holds. Anything that cannot be established is sent again: a duplicate
 * costs tokens, a missing belief changes how the model behaves.
 */

const MAX_TRANSCRIPT_BYTES = 64 * 1024 * 1024;
const BLOCK_END = '</cortex_memory>';
const RECORD_START = '- [';

function parseRows(jsonl: string): any[] {
  const rows: any[] = [];
  for (const line of jsonl.split('\n')) {
    if (!line) continue;
    try {
      rows.push(JSON.parse(line));
    } catch {
      // A torn line says nothing about what the model holds.
    }
  }
  return rows;
}

function messageText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map((part) => (typeof part?.text === 'string' ? part.text : '')).join('\n');
}

/** User text on the active branch of a Claude transcript, back to the last compaction. */
export function claudeContextUserText(jsonl: string): string {
  const byUuid = new Map<string, any>();
  let row: any = null;
  for (const entry of parseRows(jsonl)) {
    if (typeof entry?.uuid !== 'string' || entry.isSidechain) continue;
    byUuid.set(entry.uuid, entry);
    row = entry;
  }
  const texts: string[] = [];
  // A rewind leaves abandoned turns in the file, so follow parents instead of file order.
  while (row && !(row.type === 'system' && row.subtype === 'compact_boundary')) {
    if (row.type === 'user' && !row.isCompactSummary) texts.push(messageText(row.message?.content));
    byUuid.delete(row.uuid);
    row = byUuid.get(row.parentUuid);
  }
  return texts.join('\n');
}

/** User text a Codex thread still holds according to its head rollout file. */
export function codexContextUserText(jsonl: string): string {
  const texts: string[] = [];
  const collect = (item: any) => {
    if (item?.type === 'message' && item.role === 'user') texts.push(messageText(item.content));
  };
  const rows = parseRows(jsonl);
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const row = rows[index];
    if (row?.type === 'event_msg' && row.payload?.type === 'thread_rolled_back') break;
    if (row?.type === 'compacted') {
      const history = row.payload?.replacement_history;
      if (Array.isArray(history)) history.forEach(collect);
      break;
    }
    if (row?.type === 'response_item') collect(row.payload);
  }
  return texts.join('\n');
}

/** `block` without the beliefs already present in `contextText`; '' when none are left. */
export function withoutHeldBeliefs(block: string, contextText: string): string {
  const lines = block.split('\n');
  const first = lines.findIndex((line) => line.startsWith(RECORD_START));
  const end = lines.lastIndexOf(BLOCK_END);
  if (first < 0 || end < first) return block;
  const records: string[] = [];
  for (const line of lines.slice(first, end)) {
    if (line.startsWith(RECORD_START) || !records.length) records.push(line);
    else records[records.length - 1] += `\n${line}`;
  }
  const missing = records.filter((record) => !contextText.includes(`${record}\n`));
  if (!missing.length) return '';
  return [...lines.slice(0, first), ...missing, ...lines.slice(end)].join('\n');
}

type ResumedSession = { provider: EngineKind; slug: string; sessionId: string };

/** User text the resumed conversation still holds, or null when that cannot be established. */
async function heldUserText(session: ResumedSession): Promise<string | null> {
  try {
    let file: string | null = null;
    let read: ((jsonl: string) => string) | null = null;
    if (session.provider === 'claude') {
      file = resolveSessionPath(findSlugForSession(session.sessionId) || session.slug, session.sessionId);
      read = claudeContextUserText;
    } else if (session.provider === 'codex') {
      file = codexSessionRolloutFile(session.slug, session.sessionId);
      read = codexContextUserText;
    }
    if (!file || !read || !file.endsWith('.jsonl')) return null;
    if ((await fs.promises.stat(file)).size > MAX_TRANSCRIPT_BYTES) return null;
    return read(await fs.promises.readFile(file, 'utf8'));
  } catch {
    return null;
  }
}

export async function memoryForResumedTurn(block: string, session: ResumedSession): Promise<string> {
  if (!block) return block;
  const held = await heldUserText(session);
  return held === null ? block : withoutHeldBeliefs(block, held);
}

/**
 * The renderer withholds browser context it already sent to this chat, but it
 * cannot see a compaction drop it. Returns that context when the conversation
 * no longer holds it. When that cannot be established the renderer's decision
 * stands, so providers without a readable transcript are unaffected.
 */
export async function browserContextForResumedTurn(withheld: string, session: ResumedSession): Promise<string> {
  if (!withheld) return '';
  const held = await heldUserText(session);
  if (held === null || browserContextDedupeKey(held).includes(browserContextDedupeKey(withheld))) return '';
  return withheld;
}
