// Route-level proof of the messenger MCP tools: real capability, real approval
// registry and real settings/Telegram credential files (in a temp state dir);
// only the sidecar managers and the loopback panel routes are faked.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// @ts-expect-error bun:test is available in the isolated verifier runtime.
import { mock } from 'bun:test';

const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-messenger-tools-'));
process.env.CORTEX_PROJECT_DIR = stateDir;

let telegramInstalled = false;
let accountantEntitled = false;
mock.module('../lib/appstore/state', () => ({ readAppInstallState: (id: string) => ({ status: id === 'telegram-autoreply' && telegramInstalled ? 'installed' : 'absent' }) }));
mock.module('../lib/messengers/accountant-entitlement', () => ({ isAccountantEntitled: async () => accountantEntitled }));

const outbox: Array<{ platform: string; to: string; text: string }> = [];
const failing = new Set<string>();
const sendOutcome = (to: string) => (failing.has(to)
  ? { ok: false as const, code: 'not_on_whatsapp', error: 'not registered' }
  : { ok: true as const });
const bot = { running: false, state: 'stopped' as string };
const telegram = { running: false, state: 'stopped' as string };
mock.module('../lib/bot-manager', () => ({
  getBotStatus: () => ({ ...bot }),
  isWhatsAppContactBusy: () => false,
  setAccountantRole: async () => ({ ok: true, restarted: false }),
  getAllBotStatuses: () => [{ id: 'legacy-default', label: 'Personal', linkedNumber: '', linked: whatsappLinked, ...bot }],
  logoutBot: async () => ({ ok: true, unlinkedFromPhone: true }),
  removeWhatsAppAccount: async () => ({ ok: true, unlinkedFromPhone: true }),
  isWhatsAppLinked: () => whatsappLinked,
  getBotLogs: () => [...Array.from({ length: 300 }, (_, i) => `line ${i}`), '█▀▀▀▀▀█ ▄▀▄█ █▀▀▀▀▀█', '█ ███ █ ▀▄▀▄ █ ███ █', '█▄▄▄▄▄█ █ ▀▀ █▄▄▄▄▄█', 'scan done'].join('\n'),
  getQrCode: () => 'SECRET-WHATSAPP-QR',
  BotGroupRefreshError: class extends Error {},
  refreshBotGroups: async () => ({ groupCount: 0 }),
  startBot: () => ({ ok: true }),
  stopBot: () => ({ ok: true }),
  sendWhatsAppMessage: async (digits: string, text: string) => { outbox.push({ platform: 'whatsapp', to: digits, text }); return sendOutcome(digits); },
}));
class ConversationChanged extends Error { readonly code = 'conversation_changed' as const; }
mock.module('../lib/messengers/whatsapp-conversations', () => ({
  WhatsAppConversationSelectionError: ConversationChanged,
  listWhatsAppConversationCandidates: () => [{ provider: 'claude', sessionId: 'sess-1', slug: 'p', title: 'Old chat', mtime: 1, active: true, previous: false }],
  selectWhatsAppConversation: (input: any) => { if (input.sessionId === 'stale-session') throw new ConversationChanged(); return { ...input, name: 'x' }; },
  findWhatsAppConversationOwner: () => null,
}));
mock.module('../lib/messengers/auto-reply-default', () => ({ listActiveAutoReplyProviders: async () => activeProviders }));
let companyActive: { provider: string; sessionId: string; slug: string } | null = null;
mock.module('../lib/accountant-company-sessions', () => ({
  getAccountantCompanySessions: (companies: Array<{ slug: string }>, _id: string, previous = false) => (companyActive && !previous ? { [companies[0].slug]: companyActive } : {}),
  listAccountantConversationCandidates: () => [{ provider: 'claude', slug: 'p', sessionId: 'acc-sess-1', title: 'Ledger chat', mtime: 1, active: true, previous: false }],
}));
mock.module('../lib/telegram-bot-manager', () => ({
  getTelegramBotStatus: () => ({ ...telegram, credentialsConfigured: fs.existsSync(path.join(stateDir, '.telegram-credentials.json')) }),
  getTelegramBotLogs: () => 'telegram log',
  getTelegramQrCode: () => 'SECRET-TELEGRAM-QR',
  submitTelegramPassword: () => ({ ok: true }),
  startTelegramBot: () => ({ ok: true }),
  stopTelegramBot: () => ({ ok: true }),
  sendTelegramMessage: async (recipient: { kind: string; value: string }, text: string) => { outbox.push({ platform: 'telegram', to: `${recipient.kind}:${recipient.value}`, text }); return sendOutcome(recipient.value); },
}));

let activeProviders: string[] = [];
let reflexRunning = false;
let whatsappLinked = true;
const webhookCalls: Array<{ url: string; secret: string | undefined; body: any }> = [];
const calls: Array<{ path: string; method: string; body: any }> = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: any, init: any = {}) => {
  const url = new URL(typeof input === 'string' ? input : input.url);
  const body = init.body ? JSON.parse(init.body) : undefined;
  calls.push({ path: url.pathname, method: init.method ?? 'GET', body });
  const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
  if (url.pathname === '/api/accountant/agent' && init.method === 'POST' && body.action === 'save_company') {
    // Real configuration store (in the temp state dir); only Google/report sync is skipped.
    const config = await import('../lib/accountant-config');
    const snapshot = config.upsertAccountantCompany(body.company, body.originalGroupId, body.accountId);
    return json({ ...snapshot, googleSheets: null, reportTemplateError: null });
  }
  if (url.pathname === '/api/accountant' && (!init.method || init.method === 'GET')) {
    const config = await import('../lib/accountant-config');
    return json({ ...config.getAccountantConfigSnapshot(url.searchParams.get('accountId') ?? undefined), companySessions: {}, companyPreviousSessions: {}, googleSheets: null, googleDrive: null, googleReports: [] });
  }
  if (url.pathname === '/api/accountant/google-sheets' && init.method === 'PUT') return json({ ok: true, connected: true });
  if (url.pathname === '/api/accountant' && init.method === 'PATCH') {
    if (body.expectedSessionId === 'stale-acc' || body.sessionId === 'stale-acc') return json({ error: 'session_changed' }, 409);
    return json({ ok: true });
  }
  if (url.pathname === '/api/messengers/contact-space' && init.method) {
    const route = await import('../app/api/messengers/contact-space/route');
    const handler = (route as any)[init.method];
    const response = await handler(new Request(url, { method: init.method, headers: { 'Content-Type': 'application/json', Origin: origin, Host: 'localhost:3100' }, body: init.body }));
    return json(await response.json(), response.status);
  }
  if (url.pathname === '/api/bot/auto-reply-default') return json({ active: activeProviders });
  if (url.pathname === '/api/bot' && init.method === 'POST' && body.action === 'update_settings') {
    // The real route validates and persists per-account settings (Personal maps onto settings.json).
    const { POST: botPost } = await import('../app/api/bot/route');
    const response = await botPost(new Request(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: init.body }));
    return json(await response.json(), response.status);
  }
  if (url.pathname === '/api/bot' && init.method === 'POST' && body.action === 'logout') { whatsappLinked = false; bot.running = false; bot.state = 'stopped'; return json({ ok: true, unlinkedFromPhone: true }); }
  if (url.pathname === '/api/bot' && init.method === 'POST') { bot.running = body.action === 'start'; bot.state = bot.running ? 'ready' : 'stopped'; return json({ ok: true }); }
  if (url.pathname === '/api/settings' && init.method === 'PATCH') {
    // Persist the lists so a readback after a change sees them, as the real route would.
    const file = path.join(stateDir, 'settings.json');
    const stored = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
    for (const key of ['whatsappBlacklist', 'telegramBlacklist', 'whatsappReplyMode', 'whatsappAllowlist', 'telegramReplyMode', 'telegramAllowlist', 'whatsappMaxReplies', 'whatsappReplyWindowMinutes', 'telegramMaxReplies', 'telegramReplyWindowMinutes']) if (body && key in body) stored[key] = body[key];
    fs.writeFileSync(file, JSON.stringify(stored));
    return json({ ok: true });
  }
  if (url.host === 'www.thisiscortex.com') { webhookCalls.push({ url: url.href, secret: init.headers?.['x-webhook-secret'], body }); return json({ ok: true }, 200); }
  if (url.pathname === '/api/session/new') {
    calls.push({ path: '/api/session/new?provider=' + url.searchParams.get('provider'), method: 'POST', body });
    return new Response([{ type: 'session_identified', sessionId: 'new-session-1234' }, { type: 'done', sessionId: 'new-session-1234', slug: 'reflex-test', reply: 'ready' }].map((m) => JSON.stringify(m)).join('\n'), { status: 200 });
  }
  if (url.pathname === '/api/subscriber' && init.method !== 'POST') return json({ enabled: reflexRunning, running: reflexRunning, providers: { claude: reflexRunning, codex: false, local: false }, registered: reflexRunning });
  if (url.pathname === '/api/subscriber') return json({ ok: true, running: true, providers: { claude: true, codex: false, local: false }, email: 'owner@example.com' });
  if (/^\/api\/session\/[^/]+\/[^/]+$/.test(url.pathname) && init.method === 'PATCH') {
    calls.push({ path: url.pathname, method: 'PATCH', body });
    return json({ settings: { permissionMode: 'full' } });
  }
  return json({ ok: false, error: `unexpected ${url.pathname}` }, 500);
}) as typeof fetch;

const { POST } = await import('../app/api/messenger-tools/mcp/route');
const { registerApprovalTurn, resolvePending, unregisterApprovalTurn } = await import('../lib/approval-registry');
const { mintInternalBrowserCapability } = await import('../lib/internal-browser-capability');
const { registerActiveTurn, unregisterActiveTurn } = await import('../lib/turn-control-registry');

const origin = 'http://localhost:3100';
const turnId = 'messenger-turn';
const sessionId = 'messenger-session';
const approvals: any[] = [];
registerApprovalTurn({ turnId, sessionId, send: (event) => { if ((event as any)?.type === 'approval') approvals.push(event); } });
registerActiveTurn({ turnId, provider: 'codex', slug: 'project', sessionId });
const capability = mintInternalBrowserCapability(sessionId, origin);

async function call(tool: string, args: Record<string, unknown> = {}, cap = capability) {
  const response = await POST(new Request(`${origin}/api/messenger-tools/mcp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Cortex-Capability': cap, 'X-Cortex-Turn-Id': turnId },
    body: JSON.stringify({ tool, arguments: args }),
  }));
  return { status: response.status, body: await response.json() as any };
}

/** Starts a call that needs approval, answers its card, and returns the result. */
async function approved(tool: string, args: Record<string, unknown>, decision: 'allow' | 'deny') {
  const before = approvals.length;
  const pending = call(tool, args);
  const deadline = Date.now() + 2000;
  while (approvals.length === before) {
    assert.ok(Date.now() < deadline, `${tool} did not show an approval card`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  resolvePending(approvals.at(-1).id, decision);
  return pending;
}

try {
  // Authority.
  assert.equal((await call('whatsapp_status', {}, mintInternalBrowserCapability('someone-else', origin))).status, 403);
  assert.equal((await call('not_a_tool')).status, 400);

  // Status explains the missing step and never carries a QR.
  const idle = await call('whatsapp_status');
  assert.equal(idle.body.ok, true);
  assert.match(idle.body.nextStep, /whatsapp_set_running/);
  assert.match(idle.body.nextStep, /No provider is signed in/);
  assert.ok(!JSON.stringify(idle.body).includes('SECRET-'), 'a QR payload leaked');
  assert.equal((await call('whatsapp_logs', { lines: 5 })).body.logs.split('\n').length, 5);
  const wide = (await call('whatsapp_logs', { lines: 200 })).body.logs as string;
  assert.ok(wide.includes('[login QR code hidden]') && !/[█▀▄]/.test(wide), 'the pairing QR must be removed from logs');
  assert.ok(wide.includes('scan done'), 'ordinary log lines stay');

  // Starting needs the user's card; a denial changes nothing.
  const denied = await approved('whatsapp_set_running', { running: true }, 'deny');
  assert.equal(denied.status, 403); assert.equal(denied.body.code, 'approval_denied');
  assert.equal(calls.some((c) => c.path === '/api/bot' && c.method === 'POST'), false, 'a denied start must not reach the bot route');
  const started = await approved('whatsapp_set_running', { running: true }, 'allow');
  assert.equal(started.body.ok, true, JSON.stringify(started.body));
  assert.deepEqual(calls.filter((c) => c.path === '/api/bot' && c.method === 'POST').map((c) => c.body), [{ action: 'start', accountId: 'legacy-default' }]);
  assert.equal(started.body.bot.running, true);
  // Stopping is a safe direction: no card.
  const cards = approvals.length;
  const stopped = await call('whatsapp_set_running', { running: false });
  assert.equal(stopped.body.ok, true); assert.equal(approvals.length, cards, 'stop must not ask for approval');

  // Logging out of WhatsApp (to link another account) needs a card and is only sent after approval.
  const linkedStatus = await call('whatsapp_status');
  assert.equal(linkedStatus.body.linked, true);
  assert.match(linkedStatus.body.nextStep, /whatsapp_logout/);
  const deniedLogout = await approved('whatsapp_logout', {}, 'deny');
  assert.equal(deniedLogout.status, 403);
  assert.equal(calls.some((c) => c.path === '/api/bot' && c.body?.action === 'logout'), false, 'a denied logout must not reach the bot route');
  const loggedOut = await approved('whatsapp_logout', {}, 'allow');
  assert.equal(loggedOut.body.ok, true, JSON.stringify(loggedOut.body));
  assert.deepEqual(calls.findLast((c) => c.path === '/api/bot' && c.body?.action === 'logout')?.body, { action: 'logout', confirm: true, accountId: 'legacy-default' });
  assert.equal(loggedOut.body.loggedOut, true); assert.equal(loggedOut.body.linked, false);
  assert.match(loggedOut.body.nextStep, /whatsapp_set_running/);
  whatsappLinked = true;

  // A provider that is not signed in cannot be switched on.
  const blocked = await approved('whatsapp_auto_reply_set', { providers: { claude: true } }, 'allow');
  assert.equal(blocked.status, 409); assert.equal(blocked.body.code, 'provider_not_signed_in');
  assert.equal(calls.some((c) => c.body?.action === 'update_settings'), false, 'nothing may be saved for a signed-out provider');
  activeProviders = ['claude'];
  const enabled = await approved('whatsapp_auto_reply_set', { providers: { claude: true }, systemPrompt: 'Be brief.' }, 'allow');
  assert.equal(enabled.body.ok, true, JSON.stringify(enabled.body));
  assert.deepEqual(calls.findLast((c) => c.body?.action === 'update_settings')?.body,
    { action: 'update_settings', accountId: 'legacy-default', enabled: true, defaultProvider: 'claude', systemPrompt: 'Be brief.' });
  const afterEnable = (await call('whatsapp_status')).body;
  assert.deepEqual(afterEnable.autoReply.providers, ['claude']); assert.equal(afterEnable.autoReply.systemPrompt, 'Be brief.');
  assert.equal(afterEnable.account.id, 'legacy-default'); assert.equal(afterEnable.accounts.length, 1);
  assert.equal((await call('whatsapp_auto_reply_set', { providers: { claude: true, codex: true } })).body.code, 'one_default_provider', 'one default provider per account');
  const unknownAccount = await call('whatsapp_status', { accountId: `wa_${'a'.repeat(24)}` });
  assert.ok(unknownAccount.status >= 400 && unknownAccount.status < 500 || unknownAccount.body.ok === false, 'an unknown account is refused, not treated as Personal');
  assert.equal((await call('whatsapp_account_remove', { accountId: 'legacy-default' })).status >= 400, true, 'Personal cannot be removed');
  assert.equal((await call('whatsapp_accounts_list')).body.accounts[0].id, 'legacy-default');
  // Turning everything off is also a safe direction.
  const cardsBeforeOff = approvals.length;
  assert.equal((await call('whatsapp_auto_reply_set', { providers: { claude: false } })).body.ok, true);
  assert.equal(approvals.length, cardsBeforeOff, 'switching a provider off must not ask for approval');

  // Contacts and conversations (the real contact-space route; only the conversation store is faked).
  {
  const before = approvals.length;
  const added = await call('whatsapp_contact_add', { phone: '0900000000', countryCode: '84' });
  assert.equal(added.body.ok, true, JSON.stringify(added.body)); assert.equal(added.body.key, '84900000000@c.us');
  assert.equal(approvals.length, before, 'preparing a folder sends nothing and needs no card');
  const listed = (await call('whatsapp_contacts_list')).body.contacts.find((c: any) => c.key === added.body.key);
  assert.ok(listed && listed.waiting === true && listed.hasPersona === false, 'the prepared contact is listed as waiting');
  assert.equal((await call('whatsapp_contact_persona_get', { key: added.body.key })).body.usesSharedPersona, true);
  const deniedPersona = await approved('whatsapp_contact_persona_set', { key: added.body.key, persona: 'Friendly and short.' }, 'deny');
  assert.equal(deniedPersona.status, 403);
  assert.equal((await call('whatsapp_contact_persona_get', { key: added.body.key })).body.persona, '', 'a denied persona changes nothing');
  assert.equal((await approved('whatsapp_contact_persona_set', { key: added.body.key, persona: 'Friendly and short.' }, 'allow')).body.ok, true);
  assert.equal((await call('whatsapp_contact_persona_get', { key: added.body.key })).body.persona, 'Friendly and short.');
  assert.equal((await call('whatsapp_contacts_list')).body.contacts.find((c: any) => c.key === added.body.key).personaPreview, 'Friendly and short.');
  assert.equal((await approved('whatsapp_contact_persona_set', { key: added.body.key, persona: '' }, 'allow')).body.usesSharedPersona, true);
  const otherKey = `whatsapp:wa_${'a'.repeat(24)}:84900000000@c.us`;
  assert.equal((await call('whatsapp_contact_persona_get', { key: otherKey })).status, 404, 'another account\'s contact is not reachable without its accountId');
  assert.equal((await call('whatsapp_conversation_list', { key: added.body.key })).body.conversations[0].sessionId, 'sess-1');
  assert.equal((await approved('whatsapp_conversation_select', { key: added.body.key, provider: 'claude', sessionId: 'sess-1' }, 'deny')).status, 403);
  const selected = await approved('whatsapp_conversation_select', { key: added.body.key, provider: 'claude', sessionId: 'sess-1', expectedSessionId: 'sess-0' }, 'allow');
  assert.equal(selected.body.ok, true, JSON.stringify(selected.body));
  assert.deepEqual(calls.findLast((c) => c.path === '/api/messengers/contact-space' && c.method === 'PATCH')?.body,
    { platform: 'whatsapp', accountId: 'legacy-default', key: added.body.key, action: 'select_conversation', provider: 'claude', sessionId: 'sess-1', expectedSessionId: 'sess-0' });
  const stale = await approved('whatsapp_conversation_select', { key: added.body.key, provider: 'claude', sessionId: 'stale-session', expectedSessionId: 'sess-0' }, 'allow');
  assert.equal(stale.status, 409); assert.match(stale.body.error ?? stale.body.message ?? '', /conversation_changed/);
  const unsigned = await approved('whatsapp_conversation_new', { key: added.body.key, provider: 'codex' }, 'allow');
  assert.equal(unsigned.status, 409, 'a provider that is not signed in is refused by the route');
  assert.equal((await approved('whatsapp_conversation_new', { key: added.body.key, provider: 'claude' }, 'allow')).body.ok, true);
  assert.equal(calls.findLast((c) => c.path === '/api/messengers/contact-space' && c.method === 'PATCH')?.body.action, 'new_conversation');
  }

  const approvalsBeforeTelegram = approvals.length;
  // Telegram is an App Store add-on: until it is installed the agent must be told to ask the user to install it.
  const notInstalled = await call('telegram_status');
  assert.equal(notInstalled.body.installed, false);
  assert.match(notInstalled.body.nextStep, /NOT installed/);
  assert.equal(notInstalled.body.credentials, undefined, 'an uninstalled add-on must not report credentials');
  for (const [tool, args] of [['telegram_credentials_set', { apiId: 1 }], ['telegram_set_running', { running: true }], ['telegram_auto_reply_set', { providers: { codex: true } }], ['telegram_logs', {}]] as const) {
    const refused = await call(tool, args as Record<string, unknown>);
    assert.equal(refused.status, 409, tool); assert.equal(refused.body.code, 'not_installed', tool);
  }
  assert.equal(fs.existsSync(path.join(stateDir, '.telegram-credentials.json')), false, 'nothing may be stored before install');
  assert.equal(approvals.length, approvalsBeforeTelegram, 'refusals must not show approval cards');
  telegramInstalled = true;

  // Telegram credentials: stored 0600, never echoed, never in status.
  const hash = 'abcdef0123456789abcdef0123456789';
  const needs = await call('telegram_status');
  assert.match(needs.body.nextStep, /my\.telegram\.org/);
  const bad = await approved('telegram_credentials_set', { apiId: 12345, apiHash: 'not-hex' }, 'allow');
  assert.equal(bad.status, 400); assert.equal(bad.body.code, 'invalid_credentials');
  const saved = await approved('telegram_credentials_set', { apiId: 12345, apiHash: hash }, 'allow');
  assert.equal(saved.body.ok, true, JSON.stringify(saved.body));
  assert.ok(!JSON.stringify(saved.body).includes(hash), 'api_hash echoed in the save result');
  assert.ok(!JSON.stringify(approvals.at(-1)).includes(hash), 'api_hash shown on the approval card');
  const file = path.join(stateDir, '.telegram-credentials.json');
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  const ready = await call('telegram_status');
  assert.equal(ready.body.credentials.apiHashConfigured, true);
  assert.ok(!JSON.stringify(ready.body).includes(hash) && !JSON.stringify(ready.body).includes('SECRET-'), 'secret in telegram status');
  // Omitting the hash keeps the stored one.
  assert.equal((await approved('telegram_credentials_set', { apiId: 54321 }, 'allow')).body.credentials.apiId, 54321);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).apiHash, hash);
  const unlinked = await approved('telegram_unlink', { revokeCredentials: true }, 'allow');
  assert.equal(unlinked.body.credentials.configured, false); assert.equal(fs.existsSync(file), false);

  // Cortex Reflex: webhook, session, test (approval-gated) and event-id follow-up.
  const webhook = await call('cortex_reflex_webhook', { provider: 'claude', sessionId: 'abcdefgh-1234' });
  assert.equal(webhook.body.ok, true, JSON.stringify(webhook.body));
  assert.equal(webhook.body.payload.email, 'owner@example.com'); assert.equal(webhook.body.payload.session_id, 'abcdefgh-1234');
  assert.match(webhook.body.curl, /curl -X POST "https:\/\/www\.thisiscortex\.com\/api\/resume-webhook"/);
  assert.equal(webhookCalls.length, 0, 'reading the webhook must not send anything');
  const notRunning = await call('cortex_reflex_test', { provider: 'claude', sessionId: 'abcdefgh-1234' });
  assert.equal(notRunning.status, 409); assert.equal(notRunning.body.code, 'reflex_not_running');
  assert.equal(webhookCalls.length, 0);
  reflexRunning = true;
  activeProviders = [];
  const noLogin = await call('cortex_reflex_session_create', { provider: 'claude' });
  assert.equal(noLogin.status, 409); assert.equal(noLogin.body.code, 'provider_not_signed_in');
  activeProviders = ['claude'];
  const deniedSession = await approved('cortex_reflex_session_create', { provider: 'claude' }, 'deny');
  assert.equal(deniedSession.status, 403);
  assert.equal(calls.some((c) => c.path.startsWith('/api/session/new')), false, 'a denied session must not start a turn');
  const created = await approved('cortex_reflex_session_create', { provider: 'claude' }, 'allow');
  assert.equal(created.body.ok, true, JSON.stringify(created.body));
  const finished = await call('cortex_reflex_session_status', { operationId: created.body.operation.operationId, waitMs: 5000 });
  assert.equal(finished.body.operation.state, 'succeeded'); assert.equal(finished.body.operation.sessionId, 'new-session-1234');
  assert.equal(calls.findLast((c) => c.path.startsWith('/api/session/new'))?.body.cwd, path.join(stateDir, 'reflex-test'));
  assert.equal(fs.existsSync(path.join(stateDir, 'reflex-test')), true);
  const strangerOp = mintInternalBrowserCapability('another-session', origin);
  assert.equal((await call('cortex_reflex_session_status', { operationId: created.body.operation.operationId }, strangerOp)).status, 403, 'another session cannot read the operation');
  const deniedTest = await approved('cortex_reflex_test', { provider: 'claude', sessionId: 'new-session-1234' }, 'deny');
  assert.equal(deniedTest.status, 403); assert.equal(webhookCalls.length, 0, 'a denied test must not reach the webhook');
  const sent = await approved('cortex_reflex_test', { provider: 'claude', sessionId: 'new-session-1234', message: 'Say pong.' }, 'allow');
  assert.equal(sent.body.ok, true, JSON.stringify(sent.body));
  assert.equal(webhookCalls.length, 1);
  assert.equal(webhookCalls[0].body.session_id, 'new-session-1234'); assert.equal(webhookCalls[0].body.message, 'Say pong.');
  assert.equal(webhookCalls[0].body.event_id, sent.body.eventId); assert.match(sent.body.eventId, /^mcp-test-/);
  assert.ok(!JSON.stringify(sent.body).includes('oZqqN7e4'), 'the webhook secret must not be returned by the test tool');
  const waiting = await call('cortex_reflex_test_status', { eventId: sent.body.eventId });
  assert.equal(waiting.body.state, 'waiting');
  fs.writeFileSync(path.join(stateDir, 'subscriber.log'), [
    JSON.stringify({ ts: 't1', event: 'resume_started', event_id: sent.body.eventId, session_id: 'new-session-1234', provider: 'claude' }),
    JSON.stringify({ ts: 't0', event: 'resume_done', event_id: 'someone-elses-event', session_id: 'x' }),
    JSON.stringify({ ts: 't2', event: 'resume_done', event_id: sent.body.eventId, session_id: 'new-session-1234', provider: 'claude', new_session_id: 'new-session-1234' }),
  ].join('\n') + '\n');
  const resolved = await call('cortex_reflex_test_status', { eventId: sent.body.eventId, waitMs: 3000 });
  assert.equal(resolved.body.state, 'done'); assert.equal(resolved.body.events.length, 2, 'only this event id is reported');
  fs.writeFileSync(path.join(stateDir, 'subscriber.log'), JSON.stringify({ ts: 't3', event: 'resume_failed', event_id: 'mcp-test-failing', reason: 'session_cwd_unresolved' }) + '\n');
  const failed = await call('cortex_reflex_test_status', { eventId: 'mcp-test-failing' });
  assert.equal(failed.body.state, 'failed'); assert.match(failed.body.nextStep, /could not find that session/);

  // Accountant needs the add-on and a subscription.
  const unavailable = await call('accountant_status');
  assert.equal(unavailable.body.available, false); assert.match(unavailable.body.nextStep, /NOT available/);
  const blockedSave = await call('accountant_company_save', { company: { groupId: '1@g.us', slug: 'acme', companyName: 'Acme', language: 'en' } });
  assert.equal(blockedSave.status, 409); assert.equal(blockedSave.body.code, 'accountant_unavailable');
  accountantEntitled = true;

  {
    // Accountant: patch-style company set, group by name, company conversations.
    const { whatsappAccountPaths } = await import('../lib/messengers/whatsapp-accounts');
    const logFile = whatsappAccountPaths('legacy-default').eventLogFile;
    fs.mkdirSync(path.dirname(logFile), { recursive: true });
    fs.writeFileSync(logFile, [
      { event: 'group_seen', groupId: '1203@g.us', groupName: 'Công ty Hoàng Anh', ts: '2026-11-25T01:00:00Z' },
      { event: 'group_seen', groupId: '1204@g.us', groupName: 'Twin', ts: '2026-11-25T01:01:00Z' },
      { event: 'group_seen', groupId: '1205@g.us', groupName: 'twin', ts: '2026-11-25T01:02:00Z' },
      ...['Alpha', 'Beta', 'Gamma', 'Delta'].map((name, i) => ({ event: 'group_seen', groupId: `${1206 + i}@g.us`, groupName: name, ts: '2026-11-25T01:03:00Z' })),
    ].map((event) => JSON.stringify(event)).join('\n') + '\n');
    const cards = approvals.length;
    assert.equal((await call('accountant_company_set', { group: 'Công ty Hoàng Anh' })).body.code, 'language_required', 'a new company needs a language');
    assert.equal((await call('accountant_company_set', { group: 'No such group', language: 'vi' })).status, 404);
    assert.equal((await call('accountant_company_set', { group: 'twin', language: 'vi' })).body.code, 'ambiguous_group', 'two groups with that name');
    assert.equal(approvals.length, cards, 'refusals show no card');
    assert.equal((await approved('accountant_company_set', { group: 'Công ty Hoàng Anh', language: 'vi', reminderCron: '0 9 * * 1' }, 'deny')).status, 403);
    assert.equal((await call('accountant_status')).body.companies.length, 0, 'a denied company is not saved');
    const created = await approved('accountant_company_set', { group: 'Công ty Hoàng Anh', language: 'vi', reminderCron: '0 9 * * 1-5', provider: 'codex' }, 'allow');
    assert.equal(created.body.ok, true, JSON.stringify(created.body));
    assert.equal(created.body.created, true); assert.equal(created.body.company.groupId, '1203@g.us');
    assert.equal(created.body.company.slug, 'cong-ty-hoang-anh', 'the slug is derived from the name');
    assert.equal(created.body.company.provider, 'codex');
    assert.match(approvals.at(-1).body ?? JSON.stringify(approvals.at(-1)), /New company/);
    // Patch: only the given fields change; the slug and the other fields stay.
    const patched = await approved('accountant_company_set', { group: 'cong-ty-hoang-anh', reminderPrompt: 'Any new receipts?' }, 'allow');
    assert.equal(patched.body.created, false); assert.equal(patched.body.company.reminderCron, '0 9 * * 1-5');
    assert.equal(patched.body.company.reminderPrompt, 'Any new receipts?'); assert.equal(patched.body.company.slug, 'cong-ty-hoang-anh');
    const cardsBeforeNoop = approvals.length;
    assert.equal((await call('accountant_company_set', { group: '1203@g.us', provider: 'codex' })).body.changed, false);
    assert.equal(approvals.length, cardsBeforeNoop, 'no change, no card');
    assert.equal((await call('accountant_company_set', { group: 'Twin', language: 'en' })).body.code, 'ambiguous_group');

    // Batch setup: one plan, one card.
    const companiesNow = async () => (await call('accountant_status')).body.companies as any[];
    const baseline = (await companiesNow()).length;
    const cron = '0 9 * * 1';
    const batch = [{ group: 'Alpha', language: 'vi', reminderCron: cron }, { group: 'Beta', language: 'en', reminderCron: cron, provider: 'claude' }];
    const cardsBeforeBatch = approvals.length;
    const dry = await call('accountant_setup_apply', { companies: batch, dryRun: true });
    assert.equal(dry.body.dryRun, true); assert.deepEqual(dry.body.plan.map((p: any) => p.action), ['create', 'create']);
    assert.equal(approvals.length, cardsBeforeBatch, 'a dry run shows no card'); assert.equal((await companiesNow()).length, baseline, 'a dry run writes nothing');
    const invalid = await call('accountant_setup_apply', { companies: [batch[0], { group: 'Nope', language: 'vi', reminderCron: cron }] });
    assert.equal(invalid.body.applied, false); assert.equal(invalid.body.errors[0].index, 1); assert.equal(invalid.body.errors[0].code, 'group_not_found');
    assert.equal(approvals.length, cardsBeforeBatch, 'an invalid plan shows no card'); assert.equal((await companiesNow()).length, baseline, 'one bad item writes nothing');
    assert.equal((await call('accountant_setup_apply', { companies: [{ group: 'Alpha' }] })).body.errors[0].code, 'language_required');
    assert.equal((await call('accountant_setup_apply', { companies: [{ group: 'Alpha', language: 'vi' }], dryRun: true })).body.errors[0].code, 'invalid_company', 'a dry run applies the same rules as a save (reminder schedule)');
    assert.equal((await call('accountant_setup_apply', { companies: [{ group: 'Alpha', language: 'vi', reminderCron: 'not cron' }], dryRun: true })).body.errors[0].code, 'invalid_company');
    assert.equal((await call('accountant_setup_apply', { companies: [batch[0], batch[0]] })).body.errors[0].code, 'duplicate_group');
    assert.equal((await approved('accountant_setup_apply', { companies: batch }, 'deny')).status, 403);
    assert.equal((await companiesNow()).length, baseline, 'a denied setup writes nothing');
    const applied = await approved('accountant_setup_apply', { companies: batch }, 'allow');
    assert.equal(applied.body.applied, true, JSON.stringify(applied.body)); assert.equal(applied.body.results.every((r: any) => r.ok), true, JSON.stringify(applied.body.results));
    assert.equal(approvals.length, cardsBeforeBatch + 2, 'one card for the denied try and one for the applied batch, not one per company');
    assert.deepEqual((await companiesNow()).map((c) => c.slug).sort(), ['alpha', 'beta', 'cong-ty-hoang-anh']);
    const again = await call('accountant_setup_apply', { companies: batch });
    assert.equal(again.body.applied, false, 'repeating an applied setup changes nothing'); assert.equal(approvals.length, cardsBeforeBatch + 2);
    const sameName = await call('accountant_setup_apply', { companies: [{ group: 'Gamma', language: 'vi', reminderCron: cron, companyName: 'Same Name' }, { group: 'Delta', language: 'vi', reminderCron: cron, companyName: 'Same Name' }], dryRun: true });
    assert.deepEqual(sameName.body.plan.map((p: any) => p.changes.find((c: string) => c.startsWith('slug'))), ['slug: same-name', 'slug: same-name-2'], 'slugs stay unique inside one batch');
    const sheet = await approved('accountant_setup_apply', { googleSheets: { spreadsheetUrl: 'https://docs.google.com/spreadsheets/d/abc', sheetName: 'Companies' } }, 'allow');
    assert.equal(sheet.body.applied, true); assert.equal(sheet.body.googleSheets.ok, true);
    assert.equal(calls.findLast((c) => c.path === '/api/accountant/google-sheets')?.body.sheetName, 'Companies');

    companyActive = { provider: 'claude', sessionId: 'acc-sess-1', slug: 'p' };
    const list = await call('accountant_company_conversation_list', { company: 'Công ty Hoàng Anh' });
    assert.equal(list.body.activeSessionId, 'acc-sess-1'); assert.equal(list.body.conversations[0].sessionId, 'acc-sess-1');
    assert.equal((await call('accountant_company_conversation_list', { company: 'Unknown Co' })).status, 404);
    assert.equal((await approved('accountant_company_conversation_new', { company: 'cong-ty-hoang-anh' }, 'deny')).status, 403);
    assert.equal((await approved('accountant_company_conversation_new', { company: 'cong-ty-hoang-anh' }, 'allow')).body.changed, true);
    assert.deepEqual(calls.findLast((c) => c.path === '/api/accountant' && c.method === 'PATCH')?.body,
      { action: 'new_conversation', accountId: 'legacy-default', groupId: '1203@g.us', sessionId: 'acc-sess-1' });
    const select = await approved('accountant_company_conversation_select', { company: '1203@g.us', provider: 'claude', sessionId: 'acc-sess-2' }, 'allow');
    assert.equal(select.body.ok, true, JSON.stringify(select.body));
    assert.deepEqual(calls.findLast((c) => c.path === '/api/accountant' && c.method === 'PATCH')?.body,
      { action: 'select_conversation', accountId: 'legacy-default', groupId: '1203@g.us', provider: 'claude', sessionId: 'acc-sess-2', expectedSessionId: 'acc-sess-1' }, 'the fence is the active session read before the card');
    assert.equal((await approved('accountant_company_conversation_select', { company: '1203@g.us', provider: 'claude', sessionId: 'acc-sess-2', expectedSessionId: 'stale-acc' }, 'allow')).status, 409);
    companyActive = null;
    assert.equal((await call('accountant_company_conversation_new', { company: '1203@g.us' })).body.changed, false, 'no active conversation: nothing to reset');
  }

  // Cortex Reflex merges with the stored provider flags.
  const resume = await approved('cortex_reflex_set', { providers: { claude: true } }, 'allow');
  assert.equal(resume.body.ok, true, JSON.stringify(resume.body));
  assert.deepEqual(calls.findLast((c) => c.path === '/api/subscriber' && c.method === 'POST')?.body,
    { action: 'set-providers', providers: { claude: true, codex: false, local: false } });

  // Cortex schedules on a workspace's Stimulus session.
  const ref = (id: string) => ({ sessionId: id, slug: 'reflex-slug' });
  fs.writeFileSync(path.join(stateDir, 'reflex-workspaces.json'), JSON.stringify({ schemaVersion: 1, workspaces: [{
    id: 'ws-1', name: 'Invoices', provider: 'codex', cwd: path.join(stateDir, 'ws'), slug: 'reflex-slug', createdAt: new Date().toISOString(),
    sessions: { settings: ref('settings-0001'), stimulus: ref('stimulus-0001'), action: ref('action-00001') },
  }] }));
  const automationsFile = path.join(stateDir, 'native-automations.json');
  fs.writeFileSync(automationsFile, JSON.stringify({ version: 1, tasks: [{ id: 'unrelated', owner: 'native', provider: 'codex', sessionId: 'action-00001', schedule: 'RRULE:FREQ=DAILY', isEnabled: true }] }));
  const readTasks = () => JSON.parse(fs.readFileSync(automationsFile, 'utf8')).tasks as any[];
  const rrule = 'RRULE:FREQ=DAILY;BYHOUR=9;BYMINUTE=0';
  const deniedSchedule = await approved('cortex_reflex_schedule_set', { stimulusSessionId: 'stimulus-0001', rrule }, 'deny');
  assert.equal(deniedSchedule.status, 403); assert.equal(readTasks().length, 1, 'a denied schedule must not be written');
  const wrongTarget = await call('cortex_reflex_schedule_set', { stimulusSessionId: 'action-00001', rrule });
  assert.equal(wrongTarget.status, 404); assert.equal(wrongTarget.body.code, 'stimulus_not_found');
  const tooOften = await call('cortex_reflex_schedule_set', { stimulusSessionId: 'stimulus-0001', rrule: 'RRULE:FREQ=MINUTELY;INTERVAL=1' });
  assert.equal(tooOften.status, 400); assert.equal(readTasks().length, 1);
  assert.equal((await call('cortex_reflex_schedule_set', { stimulusSessionId: 'stimulus-0001', rrule: 'RRULE:FREQ=YEARLY' })).status, 400);
  const patchesBefore = calls.filter((c) => c.method === 'PATCH').length;
  await approved('cortex_reflex_schedule_set', { stimulusSessionId: 'stimulus-0001', rrule, fullAccess: true }, 'deny');
  assert.equal(calls.filter((c) => c.method === 'PATCH').length, patchesBefore, 'a denied card must not change the permission mode');
  const madeSchedule = await approved('cortex_reflex_schedule_set', { stimulusSessionId: 'stimulus-0001', rrule, fullAccess: true }, 'allow');
  const grant = calls.findLast((c) => c.method === 'PATCH');
  assert.equal(grant?.path, '/api/session/reflex-slug/stimulus-0001');
  assert.deepEqual(grant?.body, { provider: 'codex', settings: { permissionMode: 'full' } });
  assert.equal(madeSchedule.body.ok, true, JSON.stringify(madeSchedule.body));
  const scheduled = readTasks().find((task) => task.id === madeSchedule.body.schedule.taskId);
  assert.equal(scheduled.sessionId, 'stimulus-0001'); assert.equal(scheduled.freshSession, false);
  assert.equal(scheduled.provider, 'codex'); assert.equal(scheduled.prompt, 'Follow STIMULUS.md in this folder.');
  assert.ok(Date.parse(scheduled.nextRunTime) > Date.now());
  const listed = await call('cortex_reflex_schedule_status');
  assert.deepEqual(listed.body.schedules.map((item: any) => item.taskId), [scheduled.id], 'unrelated tasks are not listed');
  const paused = await approved('cortex_reflex_schedule_set', { taskId: scheduled.id, enabled: false }, 'allow');
  assert.equal(paused.body.schedule.enabled, false); assert.equal(paused.body.schedule.nextRunTime, null);
  const touchOther = await call('cortex_reflex_schedule_set', { taskId: 'unrelated', delete: true });
  assert.equal(touchOther.status, 404); assert.equal(readTasks().some((task) => task.id === 'unrelated'), true, 'another task is never removed');
  const removed = await approved('cortex_reflex_schedule_set', { taskId: scheduled.id, delete: true }, 'allow');
  assert.equal(removed.body.deleted, true); assert.deepEqual(readTasks().map((task) => task.id), ['unrelated']);

  // Messages an agent asks to send, and the do-not-reply lists.
  bot.running = true; bot.state = 'ready';
  const hello = { recipients: ['0918548000', '+84 324 838 000'], text: 'hello', countryCode: '84' };
  outbox.length = 0;
  const deniedSend = await approved('whatsapp_send_message', hello, 'deny');
  assert.equal(deniedSend.status, 403); assert.equal(outbox.length, 0, 'a denied card must not send anything');
  assert.equal((await call('whatsapp_send_message', { ...hello, recipients: ['1', '2', '3', '4', '5', '6'].map((n) => `+8491854800${n}`) })).status, 400, 'at most five recipients');
  assert.equal(outbox.length, 0);
  assert.equal((await call('whatsapp_send_message', { recipients: ['abc'], text: 'hi' })).status, 400, 'not a number');
  bot.state = 'qr';
  const offline = await call('whatsapp_send_message', hello);
  assert.equal(offline.status, 409); assert.equal(offline.body.code, 'not_connected'); assert.equal(outbox.length, 0, 'not connected fails before any card');
  bot.state = 'ready';
  failing.add('84324838000');
  const delivered = await approved('whatsapp_send_message', hello, 'allow');
  assert.equal(delivered.body.ok, true, JSON.stringify(delivered.body));
  assert.deepEqual(outbox.map((item) => item.to), ['84918548000', '84324838000'], 'national 0 numbers take the country code');
  assert.deepEqual(delivered.body.results.map((result: any) => result.status), ['sent', 'failed']);
  assert.equal(delivered.body.results[1].code, 'not_on_whatsapp'); assert.equal(delivered.body.sent, 1);
  failing.clear();

  const added = await approved('whatsapp_blacklist_set', { add: ['0757123456', '+84 918 548 000'], countryCode: '84' }, 'allow');
  assert.equal(added.body.ok, true, JSON.stringify(added.body));
  assert.deepEqual(added.body.blacklist, ['84757123456', '84918548000']);
  assert.deepEqual(calls.findLast((c) => c.body?.action === 'update_settings')?.body, { action: 'update_settings', accountId: 'legacy-default', blacklist: ['84757123456', '84918548000'] });
  assert.deepEqual((await call('whatsapp_status')).body.blacklist, ['84757123456', '84918548000'], 'status shows the list');
  const same = await call('whatsapp_blacklist_set', { add: ['84757123456'] });
  assert.equal(same.body.changed, false, 'adding an entry that is there changes nothing (no card)');
  const denyList = await approved('whatsapp_blacklist_set', { remove: ['84918548000'] }, 'deny');
  assert.equal(denyList.status, 403); assert.deepEqual((await call('whatsapp_status')).body.blacklist, ['84757123456', '84918548000']);
  const dropped = await approved('whatsapp_blacklist_set', { remove: ['0918548000'], countryCode: '+84' }, 'allow');
  assert.deepEqual(dropped.body.blacklist, ['84757123456']);
  assert.equal((await call('whatsapp_blacklist_set', {})).status, 400);

  const scope = await approved('whatsapp_reply_scope_set', { mode: 'only', add: ['+1 415 555 0132', '+44 20 7946 0958'] }, 'allow');
  assert.equal(scope.body.ok, true, JSON.stringify(scope.body));
  assert.deepEqual(scope.body.replyScope, { mode: 'only', allowlist: ['14155550132', '442079460958'] });
  assert.deepEqual(calls.findLast((c) => c.body?.action === 'update_settings')?.body, { action: 'update_settings', accountId: 'legacy-default', replyMode: 'only', allowlist: ['14155550132', '442079460958'] });
  assert.deepEqual((await call('whatsapp_status')).body.replyScope, { mode: 'only', allowlist: ['14155550132', '442079460958'] }, 'status shows the scope');
  assert.equal((await call('whatsapp_reply_scope_set', { mode: 'only', add: ['14155550132'] })).body.changed, false, 'no change, no card');
  assert.equal((await approved('whatsapp_reply_scope_set', { mode: 'all' }, 'deny')).status, 403);
  assert.equal((await call('whatsapp_reply_scope_set', {})).status, 400);
  assert.equal((await call('whatsapp_reply_scope_set', { mode: 'some' })).status, 400);
  assert.equal((await approved('whatsapp_reply_scope_set', { mode: 'all' }, 'allow')).body.replyScope.mode, 'all');

  assert.deepEqual((await call('whatsapp_status')).body.replyLimit, { maxReplies: 12, windowMinutes: 10 }, 'status shows the default limit');
  const limit = await approved('whatsapp_reply_limit_set', { maxReplies: 5 }, 'allow');
  assert.equal(limit.body.ok, true, JSON.stringify(limit.body));
  assert.deepEqual(limit.body.replyLimit, { maxReplies: 5, windowMinutes: 10 }, 'an omitted field keeps its value');
  assert.deepEqual(calls.findLast((c) => c.body?.action === 'update_settings')?.body, { action: 'update_settings', accountId: 'legacy-default', maxReplies: 5, replyWindowMinutes: 10 });
  assert.equal((await call('whatsapp_reply_limit_set', { maxReplies: 5, windowMinutes: 10 })).body.changed, false, 'no change, no card');
  assert.equal((await approved('whatsapp_reply_limit_set', { windowMinutes: 60 }, 'deny')).status, 403);
  assert.deepEqual((await call('whatsapp_status')).body.replyLimit, { maxReplies: 5, windowMinutes: 10 }, 'a denied change is not saved');
  for (const bad of [{}, { maxReplies: 0 }, { maxReplies: 101 }, { windowMinutes: 1441 }, { maxReplies: 2.5 }, { maxReplies: '5' }]) {
    assert.equal((await call('whatsapp_reply_limit_set', bad)).status, 400, JSON.stringify(bad));
  }

  telegramInstalled = true; telegram.running = true; telegram.state = 'ready';
  outbox.length = 0;
  const tgSent = await approved('telegram_send_message', { recipients: ['@Some_User', '+84 901 234 567', 'id:12345'], text: 'hi' }, 'allow');
  assert.equal(tgSent.body.ok, true, JSON.stringify(tgSent.body));
  assert.deepEqual(outbox.map((item) => item.to), ['username:@some_user', 'phone:+84901234567', 'id:id:12345']);
  assert.equal((await call('telegram_send_message', { recipients: ['0901234567'], text: 'hi', countryCode: 'zz' })).status, 400);
  const tgList = await approved('telegram_blacklist_set', { add: ['@Spam_Bot', 'id:777'] }, 'allow');
  assert.deepEqual(tgList.body.blacklist, ['@spam_bot', 'id:777']);
  const tgLimit = await approved('telegram_reply_limit_set', { maxReplies: 3, windowMinutes: 30 }, 'allow');
  assert.deepEqual(tgLimit.body.replyLimit, { maxReplies: 3, windowMinutes: 30 });
  assert.deepEqual(calls.findLast((c) => c.path === '/api/settings' && c.method === 'PATCH')?.body, { telegramMaxReplies: 3, telegramReplyWindowMinutes: 30 });
  telegramInstalled = false;
  assert.equal((await call('telegram_send_message', { recipients: ['@some_user'], text: 'hi' })).body.code, 'not_installed');
  telegramInstalled = true;

  console.log('messenger MCP route verification passed');
} finally {
  globalThis.fetch = realFetch;
  unregisterActiveTurn(turnId);
  unregisterApprovalTurn(turnId);
  fs.rmSync(stateDir, { recursive: true, force: true });
}
