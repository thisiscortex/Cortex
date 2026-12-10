// Pure-module proof for agent-initiated messages and the do-not-reply lists:
// phone/contact normalization, list changes, the Telegram send module against a
// fake client, the outbound note, and the worker settings reader. Nothing here
// touches the user's state or a real messenger account.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import {
  ContactError, changeBlacklist, normalizeBlacklist, normalizeCountryCode, normalizePhone, parseTelegramRef,
} from '../lib/messengers/contacts';

const require = createRequire(import.meta.url);
let passed = 0;
const check = (name: string, run: () => void | Promise<void>) => Promise.resolve(run()).then(() => { passed += 1; console.log(`ok - ${name}`); });

await check('phone normalization', () => {
  assert.equal(normalizePhone('+84 918-548-000'), '84918548000');
  assert.equal(normalizePhone('0084918548000'), '84918548000');
  assert.equal(normalizePhone('84918548000'), '84918548000');
  assert.equal(normalizePhone('0918548000', '84'), '84918548000');
  assert.equal(normalizePhone('(0918) 548 000', '84'), '84918548000');
  assert.throws(() => normalizePhone('0918548000', null), (error: unknown) => error instanceof ContactError && error.code === 'country_code_required');
  for (const bad of ['', 'abc', '12', '+1234567890123456', '09abc', 5, null]) assert.throws(() => normalizePhone(bad as any, '84'), ContactError, String(bad));
  assert.equal(normalizeCountryCode('+84'), '84'); assert.equal(normalizeCountryCode(undefined), null);
  assert.throws(() => normalizeCountryCode('zz'), ContactError);
});

await check('telegram references', () => {
  assert.deepEqual(parseTelegramRef('@Some_User'), { kind: 'username', value: '@some_user' });
  assert.deepEqual(parseTelegramRef('some_user'), { kind: 'username', value: '@some_user' });
  assert.deepEqual(parseTelegramRef('id:12345'), { kind: 'id', value: 'id:12345' });
  assert.deepEqual(parseTelegramRef('+84 901 234 567'), { kind: 'phone', value: '+84901234567' });
  assert.deepEqual(parseTelegramRef('0901234567', '84'), { kind: 'phone', value: '+84901234567' });
  assert.throws(() => parseTelegramRef('@ab'), ContactError, 'too short to be a username or phone');
});

await check('list changes', () => {
  assert.deepEqual(changeBlacklist('whatsapp', [], { add: ['0757123456', '+84757123456'], countryCode: '84' }), ['84757123456']);
  assert.deepEqual(changeBlacklist('whatsapp', ['84757123456', '84918548000'], { remove: ['0757123456'], countryCode: '84' }), ['84918548000']);
  assert.deepEqual(changeBlacklist('whatsapp', ['1'], { set: ['+84757123456'] }), ['84757123456']);
  assert.deepEqual(changeBlacklist('telegram', [], { add: ['@A_user', 'id:9', '+84901234567'] }), ['@a_user', 'id:9', '+84901234567']);
  assert.throws(() => changeBlacklist('whatsapp', [], { add: 'nope' as any }), ContactError);
  assert.throws(() => changeBlacklist('whatsapp', [], { add: Array.from({ length: 201 }, (_, i) => `+8490000${String(i).padStart(4, '0')}`) }), ContactError);
  assert.deepEqual(normalizeBlacklist('whatsapp', ['84757123456', 'junk', 5, '84757123456', '0757123456']), ['84757123456'], 'invalid and national entries are dropped on read');
  assert.deepEqual(normalizeBlacklist('telegram', 'x' as any), []);
});

const send = require('../scripts/telegram-autoreply/worker-update/telegram-send.js');
class FakeApi {
  static contacts = {
    ImportContacts: class { constructor(readonly args: any) {} },
    DeleteContacts: class { constructor(readonly args: any) {} },
  };
  static InputPhoneContact = class { constructor(readonly args: any) {} };
}
function fakeClient(opts: { known?: Set<string>; users?: any[]; sendError?: any } = {}) {
  const log: any = { sent: [], invoked: [] };
  return {
    log,
    async getInputEntity(target: any) {
      const key = typeof target === 'bigint' ? `id:${target}` : typeof target === 'string' ? target : 'user';
      if (typeof target === 'object' && target !== null && !(target instanceof String)) return target;
      if (!opts.known?.has(key)) throw new Error(`Cannot find any entity corresponding to "${key}"`);
      return { userId: 4242n };
    },
    async invoke(request: any) {
      log.invoked.push(request.constructor === FakeApi.contacts.ImportContacts ? 'import' : 'delete');
      return request.constructor === FakeApi.contacts.ImportContacts ? { users: opts.users ?? [] } : {};
    },
    async sendMessage(entity: any, message: any) {
      if (opts.sendError) throw opts.sendError;
      log.sent.push({ entity, message });
      return { peerId: { userId: 4242n } };
    },
  };
}

await check('telegram send: username, contact phone, id', async () => {
  const records: any[] = [];
  const base = { Api: FakeApi, record: (key: string, text: string) => records.push([key, text]), log: () => {} };
  const client = fakeClient({ known: new Set(['@some_user', '+84901234567', 'id:4242']) });
  for (const recipient of [{ kind: 'username', value: '@some_user' }, { kind: 'phone', value: '+84901234567' }, { kind: 'id', value: 'id:4242' }]) {
    const result = await send.sendTelegramDirect({ client, recipient, text: 'hello', ...base });
    assert.deepEqual(result, { ok: true, contactId: 'telegram:4242' });
  }
  assert.equal(client.log.sent.length, 3); assert.deepEqual(client.log.invoked, [], 'a known contact is not imported');
  assert.deepEqual(records[0], ['telegram:4242', 'hello']);
});

await check('telegram send: a stranger by phone is imported, messaged and removed', async () => {
  const client = fakeClient({ users: [{ id: 99n }] });
  const result = await send.sendTelegramDirect({ client, Api: FakeApi, recipient: { kind: 'phone', value: '+84999999999' }, text: 'hi', record: () => {}, log: () => {} });
  assert.equal(result.ok, true);
  assert.deepEqual(client.log.invoked, ['import', 'delete'], 'the temporary contact is deleted after the send');
  const none = await send.sendTelegramDirect({ client: fakeClient({ users: [] }), Api: FakeApi, recipient: { kind: 'phone', value: '+84999999999' }, text: 'hi', record: () => {}, log: () => {} });
  assert.deepEqual([none.ok, none.code], [false, 'not_on_telegram']);
});

await check('telegram send: failures are explained, bad input never reaches the client', async () => {
  const known = new Set(['@a_user']);
  const run = (opts: any, recipient: any = { kind: 'username', value: '@a_user' }, text = 'hi') =>
    send.sendTelegramDirect({ client: fakeClient({ known, ...opts }), Api: FakeApi, recipient, text, record: () => {}, log: () => {} });
  assert.equal((await run({ sendError: { errorMessage: 'PEER_FLOOD' } })).code, 'peer_flood');
  assert.equal((await run({ sendError: { errorMessage: 'FLOOD_WAIT_30' } })).code, 'flood_wait');
  assert.equal((await run({ sendError: { errorMessage: 'USER_PRIVACY_RESTRICTED' } })).code, 'not_allowed');
  assert.equal((await run({}, { kind: 'username', value: '@nobody' })).code, 'unknown_peer');
  assert.equal((await run({}, { kind: 'bogus', value: 'x' })).code, 'invalid_recipient');
  assert.equal((await run({}, null)).code, 'invalid_recipient');
  assert.equal((await run({}, undefined, '   ')).code, 'invalid_text');
  assert.equal((await run({}, undefined, 'x'.repeat(4001))).code, 'invalid_text');
  const client = fakeClient({ known });
  await send.sendTelegramDirect({ client, Api: FakeApi, recipient: { kind: 'bogus', value: 'x' }, text: 'hi', record: () => {}, log: () => {} });
  assert.equal(client.log.sent.length, 0);
});

await check('telegram blacklist matching', () => {
  const list = ['@spam_bot', 'id:777', '+84901234567'];
  assert.equal(send.isTelegramBlacklisted(list, '777', null), true);
  assert.equal(send.isTelegramBlacklisted(list, '1', { username: 'Spam_Bot' }), true);
  assert.equal(send.isTelegramBlacklisted(list, '1', { phone: '84901234567' }), true);
  assert.equal(send.isTelegramBlacklisted(list, '1', { username: 'friend', phone: '84111111111' }), false);
  assert.equal(send.isTelegramBlacklisted([], '777', null), false);
  assert.equal(send.isTelegramBlacklisted(undefined, '777', null), false);
});

await check('outbound note: once, then forgotten, and it expires', () => {
  const { recordOutbound, withOutboundNote } = require('../bot/shared/outbound.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'outbound-'));
  assert.equal(withOutboundNote(root, 'a@c.us', 'yes'), 'yes', 'no note, no change');
  recordOutbound(root, 'a@c.us', 'Are you coming at 5?');
  const first = withOutboundNote(root, 'a@c.us', 'yes');
  assert.match(first, /Are you coming at 5\?/); assert.ok(first.endsWith('\nyes'));
  assert.equal(withOutboundNote(root, 'a@c.us', 'ok'), 'ok', 'the note is used once');
  recordOutbound(root, 'b@c.us', 'old');
  const file = path.join(root, '.outbound-notes.json');
  const notes = JSON.parse(fs.readFileSync(file, 'utf8')); notes['b@c.us'].at = Date.now() - 49 * 3600_000; fs.writeFileSync(file, JSON.stringify(notes));
  assert.equal(withOutboundNote(root, 'b@c.us', 'hi'), 'hi', 'an old note is dropped');
  fs.rmSync(root, { recursive: true, force: true });
});

await check('worker settings reader carries the list', () => {
  const { createSettingsReader } = require('../bot/shared/settings.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'settings-reader-'));
  const settingsFile = path.join(root, 'settings.json');
  const reader = (blacklistKey?: string) => createSettingsReader({ settingsFile, sessionsFile: path.join(root, 's.json'), promptKey: 'p', providersKey: 'autoReplyProviders', defaultPrompt: 'd', blacklistKey });
  fs.writeFileSync(settingsFile, JSON.stringify({ whatsappBlacklist: ['84757123456', 5, '84918548000'], p: 'persona' }));
  assert.deepEqual(reader('whatsappBlacklist').loadSettings().blacklist, ['84757123456', '84918548000']);
  assert.deepEqual(reader().loadSettings().blacklist, [], 'no key configured, no list');
  fs.writeFileSync(settingsFile, '{ broken');
  assert.deepEqual(reader('whatsappBlacklist').loadSettings().blacklist, [], 'unreadable settings fall back to an empty list');
  fs.rmSync(root, { recursive: true, force: true });
});

await check('send RPC settles on a result, on exit and on a failed send', async () => {
  const { EventEmitter } = await import('node:events');
  const { requestMessengerSend, handleMessengerSendResult } = await import('../lib/messengers/send-rpc');
  const makeChild = (onSend: (message: any, child: any) => void, failSend = false) => {
    const child: any = new EventEmitter();
    child.send = (message: any, callback?: (error: Error | null) => void) => {
      if (failSend) { callback?.(new Error('channel closed')); return true; }
      callback?.(null); setImmediate(() => onSend(message, child)); return true;
    };
    return child;
  };
  const ok = makeChild((message, child) => child.emit('message', { type: 'messenger-send-result', requestId: message.requestId, ok: true, contactId: 'a@c.us' }));
  ok.on('message', (message: unknown) => handleMessengerSendResult(ok, message));
  assert.deepEqual(await requestMessengerSend(ok, 'WhatsApp', { kind: 'phone', value: '84918548000' }, 'hi'), { ok: true, contactId: 'a@c.us' });
  const refused = makeChild((message, child) => child.emit('message', { type: 'messenger-send-result', requestId: message.requestId, ok: false, code: 'not_on_whatsapp', error: 'nope' }));
  refused.on('message', (message: unknown) => handleMessengerSendResult(refused, message));
  assert.deepEqual(await requestMessengerSend(refused, 'WhatsApp', { kind: 'phone', value: '84918548000' }, 'hi'), { ok: false, code: 'not_on_whatsapp', error: 'nope' });
  const dies = makeChild((_message, child) => child.emit('exit', 1));
  const died = await requestMessengerSend(dies, 'Telegram', { kind: 'username', value: '@a_user' }, 'hi');
  assert.equal(died.ok, false); assert.equal((died as any).code, 'worker_stopped');
  const broken = makeChild(() => {}, true);
  assert.equal(((await requestMessengerSend(broken, 'Telegram', { kind: 'username', value: '@a_user' }, 'hi')) as any).code, 'worker_unreachable');
  const stranger: any = new EventEmitter();
  assert.equal(handleMessengerSendResult(stranger, { type: 'messenger-send-result', requestId: 'unknown', ok: true }), true, 'a late result for an unknown request is swallowed');
  assert.equal(handleMessengerSendResult(stranger, { type: 'something-else' }), false);
});

const installedRuntime = path.join(os.homedir(), '.cortex-ai-sessions', 'appstore', 'telegram-autoreply', 'current', 'runtime');
if (fs.existsSync(path.join(installedRuntime, 'bot', 'telegram', 'index.js'))) {
  await check('worker update applies to the installed Telegram runtime (idempotent, valid syntax)', () => {
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'tg-runtime-'));
    fs.cpSync(path.join(installedRuntime, 'bot'), path.join(copy, 'bot'), { recursive: true });
    const apply = path.join(path.dirname(fileURLToPath(import.meta.url)), 'telegram-autoreply', 'worker-update', 'apply.mjs');
    for (let round = 0; round < 2; round += 1) execFileSync('node', [apply, copy], { stdio: 'pipe' });
    for (const file of ['telegram/index.js', 'shared/settings.js', 'shared/outbound.js', 'shared/telegram-send.js', 'shared/reply-guard.js']) {
      execFileSync('node', ['--check', path.join(copy, 'bot', file)]);
    }
    const index = fs.readFileSync(path.join(copy, 'bot', 'telegram', 'index.js'), 'utf8');
    assert.equal(index.split("'cortex-send'").length - 1, 1, 'applied once');
    assert.ok(index.includes("blacklistKey: 'telegramBlacklist'") && index.includes('isTelegramBlacklisted(loadSettings().blacklist'));
    assert.equal(index.split('replyLimiter.tryAcquire(').length - 1, 1, 'the reply cap is applied once');
    assert.ok(index.includes("maxRepliesKey: 'telegramMaxReplies'"));
    const { createSettingsReader: readPatched } = require(path.join(copy, 'bot', 'shared', 'settings.js'));
    const settingsFile = path.join(copy, 'settings.json');
    fs.writeFileSync(settingsFile, JSON.stringify({ telegramMaxReplies: 3, telegramReplyWindowMinutes: 5 }));
    const patched = readPatched({ settingsFile, sessionsFile: path.join(copy, 's.json'), promptKey: 'p', providersKey: 'telegramAutoReplyProviders', defaultPrompt: 'd', maxRepliesKey: 'telegramMaxReplies', replyWindowKey: 'telegramReplyWindowMinutes' });
    assert.deepEqual(patched.loadSettings().replyLimit, { max: 3, windowMs: 300000 });
    fs.rmSync(copy, { recursive: true, force: true });
  });
} else {
  console.log('skip - no installed Telegram runtime to apply the worker update to');
}

console.log(`${passed} checks passed`);
