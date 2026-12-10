import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ChildProcess } from 'node:child_process';

const state = fs.mkdtempSync(path.join(os.tmpdir(), 'whatsapp-provider-broker-'));
process.env.CORTEX_PROJECT_DIR = state;
process.env.CORTEX_DATA_DIR = state;
Object.assign(process.env, { NODE_ENV: 'development' });

try {
  const accounts = await import('../lib/messengers/whatsapp-accounts');
  const { contactDir } = await import('../lib/messengers/contact-space');
  const config = await import('../lib/accountant-config');
  const { accountantScope } = await import('../lib/accountant-scope');
  const { createWhatsAppProviderBroker } = await import('../lib/messengers/provider-broker');
  const { readMessengerSessions, writeMessengerSessions } = await import('../lib/messengers/session-map');

  const second = accounts.createWhatsAppAccount('Test 2');
  const accountId = second.id;
  const sessionsFile = accounts.whatsappAccountPaths(accountId).sessionsFile;
  const contactKey = accounts.whatsappSessionKey(accountId, '84901234567@c.us');

  type Reply = Record<string, unknown>;
  const replies: Reply[] = [];
  const child = {
    connected: true,
    send(message: Reply, callback?: (error?: Error | null) => void) {
      replies.push(message);
      callback?.(null);
      return true;
    },
  } as unknown as ChildProcess;
  const waitReply = async (requestId: string) => {
    for (let index = 0; index < 100; index += 1) {
      const found = replies.find((reply) => reply.requestId === requestId);
      if (found) return found;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error(`No broker reply for ${requestId}`);
  };
  const request = (requestId: string, prompt: string, provider = 'grok') => ({
    type: 'messenger-provider-turn', requestId, accountId, scope: 'contact', key: contactKey,
    provider, prompt, name: 'Test sender', phone: '84901234567',
  });

  const seen: Array<Record<string, unknown>> = [];
  const broker = createWhatsAppProviderBroker({
    run: async (input) => {
      seen.push(input as unknown as Record<string, unknown>);
      return { sessionId: input.sessionId || `session-${seen.length}`, slug: 'fixture-slug', reply: `reply-${seen.length}` };
    },
    timeoutMs: 500,
  });
  assert.equal(broker.handle(child, accountId, request('fresh', 'hello')), true);
  assert.equal((await waitReply('fresh')).ok, true);
  const first = seen[0]!;
  assert.equal(first.provider, 'grok');
  assert.equal(first.scope, 'contact');
  assert.equal(first.sessionId, null);
  assert.equal(first.cwd, fs.realpathSync(contactDir('whatsapp', contactKey, readMessengerSessions(sessionsFile), accountId)));
  assert.match(String(first.systemPrompt), /friendly and helpful support assistant/);
  let sessions = readMessengerSessions(sessionsFile) as Record<string, Record<string, unknown>>;
  assert.equal(sessions[contactKey]?.provider, 'grok');
  assert.equal(sessions[contactKey]?.sessionId, 'session-1');

  assert.equal(broker.handle(child, accountId, request('resume', 'again')), true);
  assert.equal((await waitReply('resume')).ok, true);
  assert.equal(seen[1]?.sessionId, 'session-1');

  let releaseLate!: () => void;
  const lateBroker = createWhatsAppProviderBroker({
    run: async () => {
      await new Promise<void>((resolve) => { releaseLate = resolve; });
      return { sessionId: 'late-session', slug: 'fixture', reply: 'late reply' };
    },
    timeoutMs: 500,
  });
  assert.equal(lateBroker.handle(child, accountId, request('late', 'hold')), true);
  for (let index = 0; index < 100 && !releaseLate; index += 1) await new Promise((resolve) => setTimeout(resolve, 2));
  sessions = readMessengerSessions(sessionsFile) as Record<string, Record<string, unknown>>;
  sessions[contactKey] = { ...sessions[contactKey], provider: 'antigravity', sessionId: null };
  writeMessengerSessions(sessionsFile, sessions);
  releaseLate();
  assert.equal((await waitReply('late')).error, 'mapping_changed');
  assert.equal((readMessengerSessions(sessionsFile)[contactKey] as Record<string, unknown>).provider, 'antigravity');

  const cancelled = createWhatsAppProviderBroker({
    run: (input) => new Promise((_resolve, reject) => {
      input.signal.addEventListener('abort', () => reject(input.signal.reason), { once: true });
    }),
    timeoutMs: 500,
  });
  assert.equal(cancelled.handle(child, accountId, request('cancelled', 'wait', 'antigravity')), true);
  assert.equal(cancelled.pending(child), 1);
  cancelled.abort(child, 'worker_stopped');
  assert.equal((await waitReply('cancelled')).error, 'worker_stopped');
  assert.equal(cancelled.pending(child), 0);

  const timedOut = createWhatsAppProviderBroker({
    run: (input) => new Promise((_resolve, reject) => {
      input.signal.addEventListener('abort', () => reject(input.signal.reason), { once: true });
    }),
    timeoutMs: 20,
  });
  assert.equal(timedOut.handle(child, accountId, request('timeout', 'wait', 'antigravity')), true);
  assert.equal((await waitReply('timeout')).error, 'turn_timeout');
  assert.equal(timedOut.pending(child), 0);

  const company = {
    groupId: '120363000000000000@g.us', slug: 'fixture-company', companyName: 'Fixture Company',
    language: 'en', employeePhones: [], reminderCron: '0 9 * * 1-5', reminderPrompt: 'Ask for receipts',
    respondToMentions: true, reportTemplateUrl: '', provider: 'meta',
  };
  config.upsertAccountantCompany(company, undefined, accountId);
  const companyKey = accounts.whatsappSessionKey(accountId, company.groupId);
  const companySeen: Array<Record<string, unknown>> = [];
  const companyBroker = createWhatsAppProviderBroker({
    run: async (input) => {
      companySeen.push(input as unknown as Record<string, unknown>);
      return { sessionId: 'muse-company-session', slug: 'company-slug', reply: 'recorded' };
    },
  });
  const companyRequest = {
    type: 'messenger-provider-turn', requestId: 'company', accountId, scope: 'company', key: companyKey,
    provider: 'meta', prompt: 'record this receipt', name: company.companyName,
  };
  assert.equal(companyBroker.handle(child, accountId, companyRequest), true);
  assert.equal((await waitReply('company')).ok, true);
  const expectedCompanyDir = path.join(accountantScope(accountId).companiesDir, company.slug);
  assert.equal(fs.statSync(String(companySeen[0]?.cwd)).ino, fs.statSync(expectedCompanyDir).ino);
  assert.match(String(companySeen[0]?.systemPrompt), /accountant/i);
  const companyEntry = readMessengerSessions(sessionsFile)[companyKey] as Record<string, unknown>;
  assert.equal(companyEntry.provider, 'meta');
  assert.equal(companyEntry.companySlug, company.slug);

  const invalid = { ...request('invalid', 'hello'), accountId: 'legacy-default' };
  assert.equal(broker.handle(child, accountId, invalid), true);
  assert.equal((await waitReply('invalid')).error, 'invalid_request');

  console.log('WhatsApp provider broker verified: derived workspaces, resume, host CAS, late-result rejection, timeout and Stop cancellation.');
} finally {
  fs.rmSync(state, { recursive: true, force: true });
}
