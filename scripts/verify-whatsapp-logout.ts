// WhatsApp account logout: the saved session is removed, the previous account's
// groups stop being offered, and nothing is removed while the worker runs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatsapp-logout-'));
process.env.CORTEX_PROJECT_DIR = stateDir;

const { clearWhatsAppSession, isWhatsAppLinked, logoutBot } = await import('../lib/bot-manager');
const { getAccountantConfigSnapshot } = await import('../lib/accountant-config');
const { POST, GET } = await import('../app/api/bot/route');

const sessionDir = path.join(stateDir, '.wwebjs_auth', 'session');
const eventLog = path.join(stateDir, 'bot.log');
const group = (id: string, name: string, ts: string) => JSON.stringify({ ts, event: 'group_observed', groupId: id, name, members: [] });

try {
  // Linked means an account finished linking, not merely that a profile exists.
  assert.equal(isWhatsAppLinked(), false);
  const indexedDb = path.join(sessionDir, 'Default', 'IndexedDB', 'https_web.whatsapp.com_0.indexeddb.leveldb');
  fs.mkdirSync(indexedDb, { recursive: true });
  fs.writeFileSync(path.join(indexedDb, '000003.log'), Buffer.alloc(380 * 1024));
  fs.writeFileSync(path.join(sessionDir, 'Default', 'Cookies'), 'x');
  assert.equal(isWhatsAppLinked(), false, 'a profile that only loaded the QR page is not a linked account');
  fs.writeFileSync(path.join(indexedDb, '000005.ldb'), Buffer.alloc(3 * 1024 * 1024));
  assert.equal(isWhatsAppLinked(), true, 'a profile with synced WhatsApp Web data (an older link) is linked');
  fs.rmSync(path.join(indexedDb, '000005.ldb'));
  assert.equal(isWhatsAppLinked(), false);
  fs.writeFileSync(path.join(stateDir, '.wwebjs_auth', '.account-linked'), 'now');
  assert.equal(isWhatsAppLinked(), true, 'the worker marker proves a finished link');
  assert.equal((await (await GET(new Request('http://localhost/api/bot'))).json() as any).linked, true, 'GET /api/bot reports the linked account');

  // The previous account's groups are known, then logout starts a new account.
  fs.writeFileSync(eventLog, [group('111@g.us', 'Old account group', '2026-11-12T01:00:00Z'), ''].join('\n'));
  assert.deepEqual(getAccountantConfigSnapshot().groups.map((g) => g.groupId), ['111@g.us']);

  // The API requires an explicit confirmation.
  const unconfirmed = await POST(new Request('http://localhost/api/bot', { method: 'POST', body: JSON.stringify({ action: 'logout' }) }));
  assert.equal(unconfirmed.status, 400);
  assert.equal(isWhatsAppLinked(), true, 'an unconfirmed logout must not delete anything');

  // Nothing is removed while the worker is running.
  (globalThis as any).__botProcesses = new Map([['legacy-default', { exitCode: null, pid: 1 }]]);
  assert.throws(() => clearWhatsAppSession(), /Stop WhatsApp/);
  assert.equal(isWhatsAppLinked(), true);
  (globalThis as any).__botProcesses = new Map();

  // Logout with no worker: local session deleted, the phone must be unlinked by the user.
  const result = await logoutBot();
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.unlinkedFromPhone, false);
  assert.match(result.note || '', /Linked devices/);
  assert.equal(isWhatsAppLinked(), false);
  assert.equal(fs.existsSync(path.join(stateDir, '.wwebjs_auth')), false);
  assert.ok(fs.readFileSync(eventLog, 'utf8').includes('"event":"account_reset"'));
  assert.deepEqual(getAccountantConfigSnapshot().groups, [], 'the old account\'s groups must not be offered to the next account');

  // Groups seen after the reset belong to the new account.
  fs.appendFileSync(eventLog, group('222@g.us', 'New account group', '2026-11-12T02:00:00Z') + '\n');
  assert.deepEqual(getAccountantConfigSnapshot().groups.map((g) => g.groupId), ['222@g.us']);

  // The same removal through the API.
  fs.mkdirSync(path.join(sessionDir, 'Default'), { recursive: true });
  const viaApi = await POST(new Request('http://localhost/api/bot', { method: 'POST', body: JSON.stringify({ action: 'logout', confirm: true }) }));
  assert.equal(viaApi.status, 200);
  assert.equal(isWhatsAppLinked(), false);

  // The worker unlinks the device itself and does not treat that as a crash.
  const worker = fs.readFileSync(path.join(process.cwd(), 'bot/index.js'), 'utf8');
  assert.match(worker, /cortex-logout/);
  assert.match(worker, /await client\.logout\(\)/);
  assert.match(worker, /if \(loggingOut\) return;/);
  // A slow WhatsApp Web connection is waited out and retried, not reported as a crash.
  assert.match(worker, /authTimeoutMs: AUTH_TIMEOUT_MS/);
  assert.match(worker, /MAX_INIT_RETRIES/);
  assert.match(worker, /\.account-linked/);
  console.log('whatsapp logout verification passed');
} finally {
  fs.rmSync(stateDir, { recursive: true, force: true });
}
