/**
 * Verifies ChatGPT's server-side "Lock chat" bridge (plans/web-chat-lock/).
 *
 * Runs the real scripts/codex_api.py, lib/codex-web.ts and lib/codex-locked-chats.ts
 * against a fake `tls_client` and a throwaway HOME, so no network call and no real
 * account is touched. The one-time live proof against chatgpt.com is recorded in
 * plans/web-chat-lock/03-api-proof.md.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(__dirname, '..');
const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');

// lib/codex-web.ts resolves ~/.codex/auth.json from os.homedir() when it loads,
// and changing HOME at runtime does not affect that in every runtime. Run the
// real check in a child that starts with a throwaway HOME so the user's real
// Codex login can never be read (or printed) by this verifier.
const CHILD = 'CORTEX_LOCKED_CHATS_VERIFY_CHILD';
if (!process.env[CHILD]) {
  const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-locked-chats-'));
  fs.mkdirSync(path.join(sandbox, 'home', '.codex'), { recursive: true });
  try {
    const result = spawnSync(process.execPath, [__filename], {
      stdio: 'inherit',
      env: { ...process.env, [CHILD]: sandbox, HOME: path.join(sandbox, 'home'), USERPROFILE: path.join(sandbox, 'home') },
    });
    process.exitCode = result.status ?? 1;
  } finally {
    fs.rmSync(sandbox, { recursive: true, force: true });
  }
  process.exit();
}

const tmp = process.env[CHILD] as string;
const home = path.join(tmp, 'home');
const fake = path.join(tmp, 'fake');
const logFile = path.join(tmp, 'requests.jsonl');
const scriptFile = path.join(tmp, 'script.json');
fs.mkdirSync(path.join(home, '.codex'), { recursive: true });
fs.mkdirSync(fake, { recursive: true });
fs.writeFileSync(path.join(home, '.codex', 'auth.json'), JSON.stringify({ tokens: { access_token: 'test-token', account_id: 'acct-test' } }));
fs.writeFileSync(path.join(fake, 'tls_client.py'), `
import json, os
class _Resp:
    def __init__(self, status, text):
        self.status_code = status
        self.text = text
    def json(self):
        return json.loads(self.text)
class Session:
    def __init__(self, **kwargs):
        pass
    def _record(self, method, url, headers, body):
        with open(os.environ['FAKE_TLS_LOG'], 'a') as log:
            log.write(json.dumps({'method': method, 'url': url, 'headers': headers, 'body': body}) + '\\n')
        script = json.load(open(os.environ['FAKE_TLS_SCRIPT']))
        for suffix, resp in script.items():
            if url.endswith(suffix):
                return _Resp(resp['status'], resp['text'] if isinstance(resp['text'], str) else json.dumps(resp['text']))
        return _Resp(404, '{}')
    def get(self, url, headers=None, **kwargs):
        return self._record('GET', url, headers, None)
    def post(self, url, headers=None, json=None, **kwargs):
        return self._record('POST', url, headers, json)
`);

assert.equal(os.homedir(), home, 'the verifier must run with its throwaway HOME');
process.env.PYTHONPATH = fake;
process.env.PYTHON_BIN = process.env.PYTHON_BIN || 'python3';
process.env.FAKE_TLS_LOG = logFile;
process.env.FAKE_TLS_SCRIPT = scriptFile;

type Scripted = Record<string, { status: number; text: unknown }>;
const script = (responses: Scripted) => {
  fs.writeFileSync(scriptFile, JSON.stringify(responses));
  fs.writeFileSync(logFile, '');
};
const requests = (): Array<{ method: string; url: string; headers: Record<string, string>; body: any }> =>
  fs.readFileSync(logFile, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
const rejection = async (promise: Promise<unknown>): Promise<any> => {
  try { await promise; } catch (error) { return error; }
  throw new Error('expected the call to reject');
};

const STATUS_OK = { status: 200, text: { has_pin: true, project_id: 'g-p-testproject', pin_lockout_retry_after_seconds: null } };
const PIN = '1234';
const CHAT = '6ada5d4f-5a74-83ec-9ef6-a3fbc551e26b';

async function main() {
  const web = await import('../lib/codex-web');
  const locked = await import('../lib/codex-locked-chats');
  const sources = await import('../lib/ui-conversation-sources');

  // --- codex_api.py / codex-web: back-compat with no extra headers -----------
  script({ '/backend-api/conversations': { status: 401, text: 'nope' } });
  let error = await rejection(web.codexGet('/backend-api/conversations'));
  assert.match(error.message, /token rejected or blocked/, 'legacy 401 keeps the login-refresh message');
  assert.equal((error as any).code, undefined);
  const legacyHeaders = requests()[0].headers;
  assert.equal(legacyHeaders['chatgpt-project-id'], undefined);
  assert.equal(legacyHeaders['x-openai-locked-chats-pin'], undefined);
  assert.ok(legacyHeaders.authorization === 'Bearer test-token', 'the fixture login (not a real one) is used');
  assert.ok(legacyHeaders['chatgpt-account-id'] === 'acct-test');

  // --- a locked chat is a typed, friendly error, with or without raw mode -----
  script({ [`/backend-api/conversation/${CHAT}`]: { status: 423, text: { detail: { code: 'locked_chat', message: 'This conversation is locked.' } } } });
  error = await rejection(web.codexGet(`/backend-api/conversation/${CHAT}`));
  assert.ok(web.isCodexLockedChatError(error), 'legacy 423 locked_chat is recognised');
  assert.equal(error.status, 423);
  assert.equal(error.message, web.CODEX_LOCKED_CHAT_MESSAGE);

  // --- header allowlist: only project id + PIN are forwarded ------------------
  script({ '/backend-api/x': { status: 200, text: { ok: true } } });
  await web.codexPost('/backend-api/x', {}, {
    headers: { authorization: 'Bearer evil', 'x-other': '1', 'chatgpt-account-id': 'evil', 'chatgpt-project-id': 'g-p-1', 'x-openai-locked-chats-pin': PIN },
  });
  const forwarded = requests()[0].headers;
  assert.ok(forwarded.authorization === 'Bearer test-token', 'the bearer token cannot be overridden');
  assert.ok(forwarded['chatgpt-account-id'] === 'acct-test', 'the account id cannot be overridden');
  assert.equal(forwarded['x-other'], undefined, 'non-allowlisted headers are dropped');
  assert.ok(forwarded['chatgpt-project-id'] === 'g-p-1');
  assert.ok(forwarded['x-openai-locked-chats-pin'] === PIN);

  // --- status ------------------------------------------------------------------
  script({ '/backend-api/locked_chats/status': STATUS_OK });
  assert.deepEqual(await locked.codexLockedChatsStatus(), { hasPin: true, projectId: 'g-p-testproject', retryAfterSeconds: null });

  // --- lock: verifies the PIN first, then sends project + PIN headers ----------
  script({
    '/backend-api/locked_chats/status': STATUS_OK,
    '/backend-api/locked_chats/unlock': { status: 200, text: { has_pin: true, project_id: 'g-p-testproject' } },
    [`/backend-api/conversation/${CHAT}/lock`]: { status: 200, text: { success: true } },
  });
  await locked.codexLockConversation(CHAT, PIN);
  let log = requests();
  const verifyIndex = log.findIndex((r) => r.url.endsWith('/locked_chats/unlock'));
  const lockIndex = log.findIndex((r) => r.url.endsWith(`/conversation/${CHAT}/lock`));
  assert.ok(verifyIndex >= 0 && lockIndex > verifyIndex, 'the PIN is verified before the lock call');
  assert.deepEqual(log[verifyIndex].body, { pin: PIN });
  assert.equal(log[lockIndex].method, 'POST');
  assert.equal(log[lockIndex].headers['chatgpt-project-id'], 'g-p-testproject');
  assert.equal(log[lockIndex].headers['x-openai-locked-chats-pin'], PIN);
  assert.ok(log.every((r) => !r.url.includes(PIN)), 'the PIN never appears in a URL');

  // --- unlock uses ChatGPT's unlock_permanently ---------------------------------
  script({
    '/backend-api/locked_chats/status': STATUS_OK,
    '/backend-api/locked_chats/unlock': { status: 200, text: { has_pin: true } },
    [`/backend-api/conversation/${CHAT}/unlock_permanently`]: { status: 200, text: { success: true } },
  });
  await locked.codexUnlockConversation(CHAT, PIN);
  log = requests();
  const unlock = log.find((r) => r.url.endsWith(`/conversation/${CHAT}/unlock_permanently`));
  assert.ok(unlock && unlock.method === 'POST' && unlock.headers['x-openai-locked-chats-pin'] === PIN);

  // --- wrong PIN: typed 401 and the lock call is never made ----------------------
  script({
    '/backend-api/locked_chats/status': STATUS_OK,
    '/backend-api/locked_chats/unlock': { status: 401, text: { detail: { code: 'invalid_pin', message: 'Incorrect PIN.' } } },
    [`/backend-api/conversation/${CHAT}/lock`]: { status: 200, text: { success: true } },
  });
  error = await rejection(locked.codexLockConversation(CHAT, '0000'));
  assert.ok(error instanceof locked.LockedChatsError);
  assert.equal(error.code, 'invalid_pin');
  assert.equal(error.status, 401);
  assert.ok(requests().every((r) => !r.url.endsWith('/lock')), 'a wrong PIN must not reach the lock endpoint');

  // --- PIN lockout carries the retry time ----------------------------------------
  script({
    '/backend-api/locked_chats/status': { status: 200, text: { has_pin: true, project_id: 'g-p-testproject', pin_lockout_retry_after_seconds: 42 } },
    '/backend-api/locked_chats/unlock': { status: 429, text: { detail: { code: 'pin_locked' } } },
  });
  error = await rejection(locked.codexVerifyLockedChatsPin('1111'));
  assert.equal(error.code, 'pin_locked');
  assert.equal(error.status, 429);
  assert.equal(error.retryAfterSeconds, 42);

  // --- no account PIN yet ---------------------------------------------------------
  // (the project id is cached per process, so exercise status directly)
  script({ '/backend-api/locked_chats/status': { status: 200, text: { has_pin: false, project_id: null } } });
  assert.deepEqual(await locked.codexLockedChatsStatus(), { hasPin: false, projectId: null, retryAfterSeconds: null });

  // --- an upstream failure never echoes the PIN -----------------------------------
  script({
    '/backend-api/locked_chats/status': STATUS_OK,
    '/backend-api/locked_chats/unlock': { status: 200, text: { has_pin: true } },
    [`/backend-api/conversation/${CHAT}/lock`]: { status: 500, text: `boom pin=${PIN} boom` },
  });
  error = await rejection(locked.codexLockConversation(CHAT, PIN));
  assert.equal(error.code, 'failed');
  assert.ok(!error.message.includes(PIN), 'the PIN is scrubbed from error messages');

  // --- list: sends the PIN header and maps titles ---------------------------------
  script({
    '/backend-api/locked_chats/status': STATUS_OK,
    '/backend-api/locked_chats/unlock': { status: 200, text: { has_pin: true } },
    '/backend-api/gizmos/g-p-testproject/conversations?cursor=0': {
      status: 200,
      text: { items: [{ id: CHAT, title: 'Tính kcal', update_time: 1700000000, create_time: '2026-10-22T19:00:31Z' }, { nope: true }], cursor: null },
    },
  });
  const items = await locked.codexListLockedConversations(PIN);
  assert.deepEqual(items, [{ id: CHAT, name: 'Tính kcal', updatedAt: '2023-11-14T22:13:20.000Z', createdAt: '2026-10-22T19:00:31Z' }]);
  const listCall = requests().find((r) => r.url.includes('/gizmos/'));
  assert.equal(listCall?.headers['x-openai-locked-chats-pin'], PIN);
  assert.equal(listCall?.headers['chatgpt-project-id'], 'g-p-testproject');

  // --- input validation -----------------------------------------------------------
  for (const bad of ['12345', '12a4', '', 1234, null]) {
    assert.throws(() => locked.parseLockedChatsPin(bad), (e: any) => e.code === 'invalid_request');
  }
  for (const bad of ['../etc/passwd', 'a/b', 'short', '', 7]) {
    assert.throws(() => locked.parseLockedChatConversationId(bad), (e: any) => e.code === 'invalid_request');
  }
  assert.equal(locked.parseLockedChatConversationId(CHAT), CHAT);

  // --- HTTP error shape ------------------------------------------------------------
  assert.deepEqual(
    locked.lockedChatsErrorResponse(new locked.LockedChatsError('pin_locked', 'later', 429, 30)),
    { status: 429, body: { error: { code: 'pin_locked', message: 'later', retryAfterSeconds: 30 } } },
  );
  assert.equal(locked.lockedChatsErrorResponse(new Error('internal /Users/x leak')).body.error.message, 'Locked chats request failed.');

  // --- capability: only ChatGPT rows get the lock UI --------------------------------
  assert.equal(sources.supportsServerChatLock('chatgpt'), true);
  for (const other of ['claude', 'gemini', 'grok-web'] as const) assert.equal(sources.supportsServerChatLock(other), false);

  // --- wiring: source-level guarantees ------------------------------------------------
  const libSource = read('lib/codex-locked-chats.ts');
  assert.doesNotMatch(libSource, /console\./, 'the locked-chats lib must not log');
  for (const file of [
    'app/api/codex/locked-chats/status/route.ts',
    'app/api/codex/locked-chats/verify/route.ts',
    'app/api/codex/locked-chats/list/route.ts',
    'app/api/codex/conversation/[id]/lock/route.ts',
  ]) {
    const route = read(file);
    assert.doesNotMatch(route, /searchParams|console\./, `${file} must not read a PIN from the URL or log`);
  }
  const lockRoute = read('app/api/codex/conversation/[id]/lock/route.ts');
  assert.match(lockRoute, /export function POST/);
  assert.match(lockRoute, /export function DELETE/);
  assert.match(read('app/api/codex/conversation/[id]/route.ts'), /isCodexLockedChatError/);
  assert.match(read('scripts/codex_api.py'), /ALLOWED_EXTRA_HEADERS = \{"chatgpt-project-id", "x-openai-locked-chats-pin"\}/);

  const panel = read('components/web-conversations/ChatPanel.tsx');
  const popup = read('components/web-conversations/ChatGptPopup.tsx');
  assert.match(panel, /supportsServerChatLock\(source\)/, 'ChatPanel gates the menu by source capability');
  assert.match(popup, /supportsServerChatLock\('chatgpt'\)/);
  for (const [name, text] of [['ChatPanel', panel], ['ChatGptPopup', popup]] as const) {
    assert.match(text, /rowMenuHandler/, `${name} wires the row context menu`);
    assert.match(text, /<LockedChatsGroup/);
    assert.match(text, /<LockedChatsLayer/);
  }
  assert.match(popup, /<LockedChatsGroup controller=\{lock\} query=\{searchQuery\}/, 'locked titles follow the search box');
  const hook = read('components/web-conversations/locked/useLockedChats.ts');
  assert.doesNotMatch(hook, /localStorage|sessionStorage|console\./, 'the PIN is never persisted or logged');
  const session = read('lib/locked-chats-session.ts');
  assert.match(session, /IDLE_MS = 60_000/);
  assert.doesNotMatch(session, /localStorage|sessionStorage|console\./, 'the PIN session is memory only');
  assert.match(read('lib/api-client.ts'), /withLockedChatPin\(input, init\)/, 'the shared fetch attaches the PIN to opened locked chats');
  assert.match(popup, /withLockedChatPin\(`\/api\/codex\/conversation\/\$\{id\}`/, 'the popup reads and sends with the PIN');
  const send = read('scripts/codex_send.py');
  assert.match(send, /locked_pin/);
  assert.match(send, /"\/conversation" in target_path/, 'the PIN headers go only on /conversation calls');
  const convRoute = read('app/api/codex/conversation/[id]/route.ts');
  assert.match(convRoute, /lockedChatsPinFromRequest\(req\)/);
  assert.match(hook, /CHANGED_EVENT = 'cortex:chatgpt-locked-chats-changed'/, 'the sidebar list and the popup stay in sync');
  assert.doesNotMatch(hook, /detail: \{[^}]*pin/, 'the sync event carries no PIN');
  const api = read('components/web-conversations/locked/lockedChatsApi.ts');
  assert.doesNotMatch(api, /\?pin=|pin=\$\{/, 'the PIN is never put in a URL');

  // --- i18n: same keys in every locale -------------------------------------------------
  const flatten = (value: any, prefix = ''): string[] => Object.entries(value).flatMap(([key, child]) =>
    typeof child === 'object' && child ? flatten(child, `${prefix}${key}.`) : [`${prefix}${key}`]);
  const keysFor = (locale: string) => flatten(JSON.parse(read(`messages/${locale}.json`)).webConversations.lock).sort();
  const english = keysFor('en');
  assert.ok(english.length >= 20);
  for (const locale of ['vi', 'fr']) assert.deepEqual(keysFor(locale), english, `${locale} has every lock key`);

  console.log('chatgpt locked chats verification passed: allowlisted headers, typed PIN/423/429 errors, PIN-first lock/unlock/list, scrubbing, capability gating, wiring, i18n');
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : 'verification failed');
  process.exit(1);
});
