import fs from 'node:fs';
import path from 'node:path';
import { atomicWriteJson, readBoundedFile } from '../appstore/fs';

/**
 * The Gmail Auto-Reply thread journal: one JSON file per Gmail thread the
 * worker answered or held for review, in one folder like WhatsApp's and
 * Telegram's run directories (`<data>/gmail-autoreply/<threadId>.json`).
 *
 * Only handled mail is written: skipped mail (newsletters, mail no rule
 * matches, Cortex's own replies) never lands on disk, so the folder is not a
 * copy of the inbox. Incoming text is an excerpt, kept as data for the sidebar
 * thread view; it is never fed back to a model from here.
 */
export type GmailThreadStatus = 'sent' | 'drafted' | 'review' | 'unknown';

export interface GmailThreadEntry {
  messageId: string;
  receivedAt: number;
  handledAt: number;
  from: string | null;
  subject: string | null;
  excerpt: string;
  status: GmailThreadStatus;
  rule: string | null;
  reason: string | null;
  reply: string | null;
  /** When the user marked a held message as dealt with (they replied themselves). */
  resolvedAt?: number | null;
}

export interface GmailThreadFile {
  version: 1;
  threadId: string;
  account: string;
  subject: string | null;
  updatedAt: number;
  messages: GmailThreadEntry[];
}

export interface GmailThreadSummary {
  threadId: string;
  account: string;
  subject: string | null;
  from: string | null;
  status: GmailThreadStatus;
  updatedAt: number;
  count: number;
  /** A held message (review or unclear delivery) the user has not dealt with yet. */
  needsReview: boolean;
}

const THREAD_ID = /^[a-zA-Z0-9_-]{1,64}$/;
const STATUSES = new Set<GmailThreadStatus>(['sent', 'drafted', 'review', 'unknown']);
const MAX_MESSAGES = 50;
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_THREADS = 200;
const EXCERPT = 4_000;

const text = (value: unknown, max: number) => (typeof value === 'string' && value.trim() ? value.slice(0, max) : null);

function threadFile(dir: string, threadId: string) {
  if (!THREAD_ID.test(threadId)) throw new Error('invalid_thread_id');
  return path.join(dir, `${threadId}.json`);
}

function parse(raw: unknown, threadId: string): GmailThreadFile | null {
  const value = raw as Partial<GmailThreadFile> | null;
  if (!value || value.version !== 1 || value.threadId !== threadId || typeof value.account !== 'string' || !Array.isArray(value.messages)) return null;
  const messages = value.messages.filter((item): item is GmailThreadEntry => Boolean(item)
    && typeof item.messageId === 'string' && STATUSES.has(item.status) && Number.isFinite(item.handledAt));
  return {
    version: 1,
    threadId,
    account: value.account,
    subject: text(value.subject, 500),
    updatedAt: Number.isFinite(value.updatedAt) ? Number(value.updatedAt) : 0,
    messages,
  };
}

export function readGmailThread(dir: string, threadId: string): GmailThreadFile | null {
  try {
    const bytes = readBoundedFile(threadFile(dir, threadId), MAX_FILE_BYTES);
    return bytes ? parse(JSON.parse(bytes.toString('utf8')), threadId) : null;
  } catch {
    return null;
  }
}

/** Adds or updates one handled message in its thread file. */
export function recordGmailThreadEntry(dir: string, input: {
  account: string;
  threadId: string;
  entry: Omit<GmailThreadEntry, 'excerpt'> & { excerpt: string };
}): void {
  const file = threadFile(dir, input.threadId);
  const current = readGmailThread(dir, input.threadId);
  const entry: GmailThreadEntry = {
    ...input.entry,
    from: text(input.entry.from, 320),
    subject: text(input.entry.subject, 500),
    excerpt: input.entry.excerpt.slice(0, EXCERPT),
    rule: text(input.entry.rule, 2_000),
    reason: text(input.entry.reason, 500),
    reply: text(input.entry.reply, 8_000),
  };
  const messages = (current?.account === input.account ? current.messages : [])
    .filter((item) => item.messageId !== entry.messageId);
  messages.push(entry);
  messages.sort((a, b) => a.receivedAt - b.receivedAt);
  atomicWriteJson(file, {
    version: 1,
    threadId: input.threadId,
    account: input.account,
    subject: current?.subject ?? entry.subject,
    updatedAt: entry.handledAt,
    messages: messages.slice(-MAX_MESSAGES),
  } satisfies GmailThreadFile);
}

const needsAttention = (entry: GmailThreadEntry) => (entry.status === 'review' || entry.status === 'unknown') && !entry.resolvedAt;

/**
 * Marks one held message as dealt with — the user answered it in Gmail or
 * decided not to. Only clears the flag; nothing is sent. Returns false when
 * the thread, the message or a held status is not there.
 */
export function resolveGmailThreadMessage(dir: string, input: { account: string | null; threadId: string; messageId: string; at: number }): boolean {
  const thread = readGmailThread(dir, input.threadId);
  if (!thread || (input.account && thread.account !== input.account)) return false;
  const entry = thread.messages.find((item) => item.messageId === input.messageId);
  if (!entry || !(entry.status === 'review' || entry.status === 'unknown')) return false;
  entry.resolvedAt = input.at;
  atomicWriteJson(threadFile(dir, input.threadId), { ...thread, updatedAt: Math.max(thread.updatedAt, input.at) } satisfies GmailThreadFile);
  return true;
}

/** Newest first; files for another account are left out. */
export function listGmailThreads(dir: string, account: string | null): GmailThreadSummary[] {
  let names: string[];
  try {
    names = fs.readdirSync(dir).filter((name) => name.endsWith('.json'));
  } catch {
    return [];
  }
  const threads: GmailThreadSummary[] = [];
  for (const name of names) {
    const threadId = name.slice(0, -'.json'.length);
    if (!THREAD_ID.test(threadId)) continue;
    const thread = readGmailThread(dir, threadId);
    const last = thread?.messages.at(-1);
    if (!thread || !last || (account && thread.account !== account)) continue;
    threads.push({
      threadId,
      account: thread.account,
      subject: thread.subject,
      from: last.from,
      status: last.status,
      updatedAt: thread.updatedAt,
      count: thread.messages.length,
      needsReview: thread.messages.some(needsAttention),
    });
  }
  return threads.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_THREADS);
}
