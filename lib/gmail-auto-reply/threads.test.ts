// @ts-expect-error Bun supplies this module only to the fixture runner.
import { expect, test } from 'bun:test';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { listGmailThreads, readGmailThread, recordGmailThreadEntry, resolveGmailThreadMessage } from './threads';
import { createGmailAutoReplyWorker, type GmailAutoReplyJournalEntry, type GmailAutoReplyMailbox } from './worker';

const account = 'owner@example.com';

function directory() {
  const dir = mkdtempSync(join(tmpdir(), 'cortex-gmail-threads-'));
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

test('the worker journals sent and held mail, never skipped mail', async () => {
  const env = directory();
  const journal: GmailAutoReplyJournalEntry[] = [];
  const decisions: Record<string, unknown> = {
    price: { outcome: 'match', ruleId: 'prices', reply: 'The price is $25.', reason: 'One rule matched.' },
    unsure: { outcome: 'review', reason: 'Two rules could apply.' },
    news: { outcome: 'skip', reason: 'No rule matched.' },
  };
  const gmail: GmailAutoReplyMailbox = {
    profile: async () => ({ email: account, historyId: '1' }),
    history: async () => ({ historyId: '2', messageIds: ['price', 'unsure', 'news'] }),
    recent: async () => [],
    message: async (id) => ({
      id, threadId: `thread-${id}`, labels: ['INBOX'], headers: { from: 'Ann <ann@example.com>', subject: id },
      body: `Body of ${id}`, receivedAt: Date.now(),
    }),
    reply: async () => ({ id: 'sent-1' }),
  };
  try {
    const worker = createGmailAutoReplyWorker({
      statePath: join(env.dir, 'state.json'),
      gmail,
      classify: async ({ message }) => decisions[message.id] as never,
      journal: (entry) => journal.push(entry),
    });
    await worker.saveRules([{ id: 'prices', text: 'Answer price questions.' }]);
    await worker.enable();
    await worker.tick();
    expect(journal.map((entry) => [entry.message.id, entry.status])).toEqual([['price', 'sent'], ['unsure', 'review']]);
    expect(journal[0]).toMatchObject({ rule: 'Answer price questions.', reply: 'The price is $25.', account });
    expect(journal[1]).toMatchObject({ rule: null, reply: null, reason: 'Two rules could apply.' });
  } finally {
    env.cleanup();
  }
});

test('a broken journal never stops a reply', async () => {
  const env = directory();
  let sends = 0;
  try {
    const worker = createGmailAutoReplyWorker({
      statePath: join(env.dir, 'state.json'),
      gmail: {
        profile: async () => ({ email: account, historyId: '1' }),
        history: async () => ({ historyId: '2', messageIds: ['price'] }),
        recent: async () => [],
        message: async (id) => ({ id, threadId: 't', labels: ['INBOX'], headers: { from: 'a@example.com' }, body: 'x', receivedAt: Date.now() }),
        reply: async () => { sends += 1; return { id: 'sent' }; },
      },
      classify: async () => ({ outcome: 'match', ruleId: 'r', reply: 'Hi', reason: 'ok' }) as never,
      journal: () => { throw new Error('disk full'); },
    });
    await worker.saveRules([{ id: 'r', text: 'Reply.' }]);
    await worker.enable();
    await worker.tick();
    expect(sends).toBe(1);
    expect((await worker.state()).activity[0].status).toBe('sent');
  } finally {
    env.cleanup();
  }
});

test('thread files upsert by message, list newest first and stay per account', () => {
  const env = directory();
  const entry = (messageId: string, at: number, status: 'sent' | 'review' = 'sent') => ({
    messageId, receivedAt: at, handledAt: at + 1, from: 'Ann <ann@example.com>', subject: 'Price?', excerpt: 'x'.repeat(9_000),
    status, rule: 'Answer price questions.', reason: 'One rule matched.', reply: status === 'sent' ? 'It is $25.' : null,
  });
  try {
    recordGmailThreadEntry(env.dir, { account, threadId: 'older', entry: entry('m1', 1_000) });
    recordGmailThreadEntry(env.dir, { account, threadId: 'newer', entry: entry('m2', 2_000, 'review') });
    recordGmailThreadEntry(env.dir, { account, threadId: 'newer', entry: entry('m2', 3_000) });
    recordGmailThreadEntry(env.dir, { account: 'other@example.com', threadId: 'foreign', entry: entry('m3', 4_000) });
    writeFileSync(join(env.dir, 'junk.json'), 'not json');

    expect(readdirSync(env.dir).sort()).toEqual(['foreign.json', 'junk.json', 'newer.json', 'older.json']);
    const listed = listGmailThreads(env.dir, account);
    expect(listed.map((thread) => [thread.threadId, thread.status, thread.count])).toEqual([['newer', 'sent', 1], ['older', 'sent', 1]]);
    expect(readGmailThread(env.dir, 'older')?.messages[0].excerpt.length).toBe(4_000);
    expect(readGmailThread(env.dir, '../escape')).toBeNull();
    expect(() => recordGmailThreadEntry(env.dir, { account, threadId: '../escape', entry: entry('m4', 5_000) })).toThrow();
  } finally {
    env.cleanup();
  }
});

test('a held message flags its thread until the user marks it handled', () => {
  const env = directory();
  const held = {
    messageId: 'm1', receivedAt: 1_000, handledAt: 1_001, from: 'a@example.com', subject: 'Help', excerpt: 'please answer',
    status: 'review' as const, rule: null, reason: 'The request is unclear.', reply: null,
  };
  try {
    recordGmailThreadEntry(env.dir, { account, threadId: 't1', entry: held });
    expect(listGmailThreads(env.dir, account)[0].needsReview).toBe(true);
    expect(resolveGmailThreadMessage(env.dir, { account: 'other@example.com', threadId: 't1', messageId: 'm1', at: 5_000 })).toBe(false);
    expect(resolveGmailThreadMessage(env.dir, { account, threadId: 't1', messageId: 'missing', at: 5_000 })).toBe(false);
    expect(resolveGmailThreadMessage(env.dir, { account, threadId: 't1', messageId: 'm1', at: 5_000 })).toBe(true);
    const [thread] = listGmailThreads(env.dir, account);
    expect(thread.needsReview).toBe(false);
    expect(thread.updatedAt).toBe(5_000);
    expect(readGmailThread(env.dir, 't1')?.messages[0].resolvedAt).toBe(5_000);

    recordGmailThreadEntry(env.dir, { account, threadId: 't2', entry: { ...held, status: 'sent', reply: 'Hi' } });
    expect(resolveGmailThreadMessage(env.dir, { account, threadId: 't2', messageId: 'm1', at: 6_000 })).toBe(false);
  } finally {
    env.cleanup();
  }
});
