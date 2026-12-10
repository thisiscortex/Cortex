// @ts-expect-error Bun supplies this module only to the fixture runner.
import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createGmailAutoReplyWorker,
  type GmailAutoReplyDecision,
  type GmailAutoReplyMailbox,
  type GmailAutoReplyMessage,
} from './worker';

const account = 'owner@example.com';
const rule = { id: 'prices', match: 'Asks about price', reply: 'Reply with the price' };
const match = { outcome: 'match', ruleId: rule.id, reply: 'The price is $25.', reason: 'Price question' } as const;

function fixture() {
  const directory = mkdtempSync(join(tmpdir(), 'cortex-gmail-worker-'));
  const statePath = join(directory, 'worker.json');
  function message(id: string): GmailAutoReplyMessage {
    return {
      id, threadId: `thread-${id}`, labels: ['INBOX'],
      headers: id === 'auto' ? { From: 'a@example.com', 'Auto-Submitted': 'auto-replied' } : { From: 'a@example.com' },
      body: 'How much is this?', receivedAt: Date.now(),
    };
  }
  return {
    statePath, message, cleanup: () => rmSync(directory, { recursive: true, force: true }),
  };
}

test('views selected rules, baselines on enable and holds an uncertain send across restart', async () => {
  const env = fixture();
  let sends = 0;
  let accepted = false;
  let outbound = '';
  const cursors: string[] = [];
  const gmail: GmailAutoReplyMailbox = {
    profile: async () => ({ email: account, historyId: '100' }),
    history: async (cursor) => {
      cursors.push(cursor);
      return { historyId: '101', messageIds: ['price', 'price', 'auto'] };
    },
    recent: async () => [],
    message: async (id) => env.message(id),
    reply: async (input) => {
      sends += 1;
      outbound = input.outboundMessageId;
      expect(input.body).toBe('The price is $25.');
      expect(input.expectedEmail).toBe(account);
      throw new Error('Response lost after request submission');
    },
    findSent: async (id) => accepted && id === outbound ? 'sent-price' : null,
  };

  try {
    const options = { statePath: env.statePath, gmail, classify: async () => match };
    const first = createGmailAutoReplyWorker(options);
    await first.saveRules([rule]);
    expect(await first.preview('price')).toMatchObject({ outcome: 'match', body: 'The price is $25.' });
    expect(await first.preview('auto')).toMatchObject({ outcome: 'skip' });
    await first.tick();
    expect(sends).toBe(0);
    await first.enable();
    await Promise.all([first.tick(), first.tick()]);
    expect(cursors).toEqual(['100']);
    expect((await first.state()).activity[0].status).toBe('unknown');

    const restarted = createGmailAutoReplyWorker(options);
    await restarted.tick();
    expect(sends).toBe(1);
    accepted = true;
    await restarted.tick();
    expect((await restarted.state()).activity[0]).toMatchObject({ status: 'sent', sentId: 'sent-price' });
  } finally {
    env.cleanup();
  }
});

test('stopping while classification is in flight cancels dispatch', async () => {
  const env = fixture();
  let sends = 0;
  let begin!: () => void;
  let resolve!: (decision: GmailAutoReplyDecision) => void;
  const started = new Promise<void>((done) => { begin = done; });
  const result = new Promise<GmailAutoReplyDecision>((done) => { resolve = done; });
  const gmail: GmailAutoReplyMailbox = {
    profile: async () => ({ email: account, historyId: '100' }),
    history: async () => ({ historyId: '101', messageIds: ['price'] }),
    recent: async () => [],
    message: async (id) => env.message(id),
    reply: async () => { sends += 1; return { id: 'sent-price' }; },
  };

  try {
    const worker = createGmailAutoReplyWorker({
      statePath: env.statePath, gmail, classify: () => { begin(); return result; },
    });
    await worker.saveRules([rule]);
    await worker.enable();
    const ticking = worker.tick();
    await started;
    const stopping = worker.stop();
    resolve(match);
    await ticking;
    await stopping;
    expect(sends).toBe(0);
    expect((await worker.state()).enabled).toBe(false);
  } finally {
    env.cleanup();
  }
});

test('shutdown while authorization is in flight leaves an unsent reply eligible on resume', async () => {
  const env = fixture();
  let sends = 0;
  let begin!: () => void;
  let resolve!: () => void;
  const started = new Promise<void>((done) => { begin = done; });
  const authorized = new Promise<void>((done) => { resolve = done; });
  const gmail: GmailAutoReplyMailbox = {
    profile: async () => ({ email: account, historyId: '100' }),
    history: async () => ({ historyId: '101', messageIds: ['price'] }),
    recent: async () => [],
    message: async (id) => env.message(id),
    reply: async ({ beforeSend }) => {
      begin();
      await authorized;
      beforeSend();
      sends += 1;
      return { id: 'sent-price' };
    },
  };

  try {
    const options = { statePath: env.statePath, gmail, classify: async () => match };
    const worker = createGmailAutoReplyWorker(options);
    await worker.saveRules([rule]);
    await worker.enable();
    const ticking = worker.tick();
    await started;
    worker.shutdown();
    resolve();
    await ticking;
    expect(sends).toBe(0);
    expect((await worker.state()).activity).toEqual([]);
    expect((await worker.state()).enabled).toBe(true);

    const reopened = createGmailAutoReplyWorker(options);
    await reopened.tick();
    expect(sends).toBe(1);
  } finally {
    env.cleanup();
  }
});

test('disconnect invalidates automation even if the same mailbox reconnects before a poll', async () => {
  const env = fixture();
  let connectionRevision: string | null = null;
  let polls = 0;
  const mailbox: GmailAutoReplyMailbox = {
    profile: async () => ({ email: account, historyId: '500', connectionRevision }),
    history: async () => { polls++; return { historyId: '501', messageIds: [] }; },
    recent: async () => [],
    message: async (id) => env.message(id),
    reply: async () => { throw new Error('A disconnected worker must not send'); },
  };
  try {
    const worker = createGmailAutoReplyWorker({ statePath: env.statePath, gmail: mailbox, classify: async () => match });
    await worker.saveRules([rule]);
    await worker.enable(account);
    connectionRevision = 'new-revision';
    await worker.tick();
    expect(await worker.state()).toMatchObject({ enabled: false, error: 'gmail_disconnected' });
    expect(polls).toBe(0);
    await worker.enable(account);
    await worker.tick();
    expect(await worker.state()).toMatchObject({ enabled: true, error: null });
    expect(polls).toBe(1);
  } finally {
    env.cleanup();
  }
});

test('persists the provider choice and hands it to the classifier', async () => {
  const env = fixture();
  const seen: unknown[] = [];
  const gmail: GmailAutoReplyMailbox = {
    profile: async () => ({ email: account, historyId: '100' }),
    history: async () => ({ historyId: '101', messageIds: ['price'] }),
    recent: async () => [],
    message: async (id) => env.message(id),
    reply: async () => ({ id: 'sent-1' }),
  };
  try {
    const options = {
      statePath: env.statePath, gmail,
      classify: async ({ provider }: { provider: unknown }) => { seen.push(provider); return match; },
    };
    const worker = createGmailAutoReplyWorker(options);
    expect((await worker.state()).provider).toBeNull();
    await expect(worker.setProvider('meta')).rejects.toMatchObject({ code: 'invalid_provider' });
    expect((await worker.setProvider('codex')).provider).toBe('codex');
    await worker.saveRules([rule]);
    await worker.enable();
    await worker.tick();
    expect(seen).toEqual(['codex']);
    // A restart reads the choice back from the ledger.
    expect((await createGmailAutoReplyWorker(options).state()).provider).toBe('codex');
    expect((await worker.setProvider(null)).provider).toBeNull();
  } finally {
    env.cleanup();
  }
});

test('does nothing while the Gmail Auto-Reply app is not installed', async () => {
  const env = fixture();
  let installed = true;
  let sends = 0;
  const gmail: GmailAutoReplyMailbox = {
    profile: async () => ({ email: account, historyId: '100' }),
    history: async () => ({ historyId: '101', messageIds: ['price'] }),
    recent: async () => [],
    message: async (id) => env.message(id),
    reply: async () => { sends += 1; return { id: 'sent-1' }; },
  };
  try {
    const worker = createGmailAutoReplyWorker({
      statePath: env.statePath, gmail, classify: async () => match, installed: () => installed,
    });
    await worker.saveRules([rule]);
    await worker.enable();
    installed = false;
    await worker.tick();
    expect(sends).toBe(0);
    expect((await worker.state()).error).toBe('app_not_installed');
    await worker.stop();
    await expect(worker.enable()).rejects.toMatchObject({ code: 'app_not_installed' });
    // Reinstalling resumes from the saved cursor: the message is answered once.
    installed = true;
    await worker.enable();
    await worker.tick();
    expect(sends).toBe(1);
  } finally {
    env.cleanup();
  }
});
