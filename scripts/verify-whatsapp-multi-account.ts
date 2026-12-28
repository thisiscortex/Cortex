import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'whatsapp-accounts-'));
process.env.CORTEX_PROJECT_DIR = root;
process.env.GROK_HOME = path.join(root, 'grok-home');

try {
  const accounts = await import('../lib/messengers/whatsapp-accounts');
  const legacy = accounts.listWhatsAppAccounts();
  assert.deepEqual(legacy, [{ id: 'legacy-default', label: 'Personal', linkedNumber: null, accountant: true }]);
  assert.equal(accounts.whatsappAccountPaths('legacy-default').authDir, path.join(root, '.wwebjs_auth'));

  const shop = accounts.createWhatsAppAccount('Shop');
  const support = accounts.createWhatsAppAccount('Support');
  assert.notEqual(shop.id, support.id);
  const shopPaths = accounts.whatsappAccountPaths(shop.id);
  const supportPaths = accounts.whatsappAccountPaths(support.id);
  assert.ok(shopPaths.runDir.endsWith(path.join(shop.id, 'whatsapp-autoreply')));
  assert.ok(fs.existsSync(path.join(shopPaths.runDir, 'contacts')));
  assert.notEqual(shopPaths.authDir, supportPaths.authDir);
  assert.notEqual(shopPaths.settingsFile, supportPaths.settingsFile);
  const shopProjectSlug = `-tmp-whatsapp-accounts-${shop.id.replaceAll('_', '-')}-whatsapp-autoreply-contacts-ar-whatsapp-lan-84901234567`;
  assert.equal(accounts.whatsappAccountForProjectSlug(shopProjectSlug)?.id, shop.id, 'normalized provider slugs keep the additional account label');
  assert.equal(accounts.whatsappAccountForProjectSlug(`-tmp-whatsapp-accounts-${shop.id.replaceAll('_', '-')}-whatsapp-autoreply-companies-shop`)?.id, shop.id,
    'Accountant company projects keep the additional account label');

  accounts.writeWhatsAppAccountSettings(shop.id, {
    enabled: true,
    defaultProvider: 'codex',
    systemPrompt: 'SHOP',
    replyMode: 'only',
    allowlist: ['84901234567'],
    blacklist: [],
    maxReplies: 8,
    replyWindowMinutes: 20,
  });
  assert.equal(accounts.readWhatsAppAccountSettings(shop.id).systemPrompt, 'SHOP');
  assert.notEqual(accounts.readWhatsAppAccountSettings(support.id).systemPrompt, 'SHOP');

  const { accountantScope } = await import('../lib/accountant-scope');
  const accountantConfig = await import('../lib/accountant-config');
  const personalAccountant = accountantScope('legacy-default');
  const shopAccountant = accountantScope(shop.id);
  assert.notEqual(personalAccountant.configFile, shopAccountant.configFile);
  assert.notEqual(personalAccountant.googleSheetsFile, shopAccountant.googleSheetsFile);
  assert.notEqual(personalAccountant.googleDriveFile, shopAccountant.googleDriveFile);
  assert.notEqual(personalAccountant.googleReportsFile, shopAccountant.googleReportsFile);
  assert.notEqual(personalAccountant.reminderFile, shopAccountant.reminderFile);
  const company = (groupId: string, slug: string, companyName: string) => ({
    groupId, slug, companyName, language: 'vi', employeePhones: [], reminderCron: '0 9 * * 1-5',
    reminderPrompt: 'Send receipts', respondToMentions: true, autoCorrectOldRecords: true, reportTemplateUrl: '',
  });
  accountantConfig.upsertAccountantCompany(company('111@g.us', 'personal-shop', 'Personal Shop'), undefined, 'legacy-default');
  accountantConfig.upsertAccountantCompany(company('111@g.us', 'account-shop', 'Account Shop'), undefined, shop.id);
  assert.deepEqual(accountantConfig.getAccountantConfigSnapshot('legacy-default').companies.map((entry) => entry.slug), ['personal-shop']);
  assert.deepEqual(accountantConfig.getAccountantConfigSnapshot(shop.id).companies.map((entry) => entry.slug), ['account-shop']);
  fs.writeFileSync(personalAccountant.eventLogFile, `${JSON.stringify({ ts: '2026-01-01T00:00:00Z', event: 'group_observed', groupId: '111@g.us', name: 'Personal Group' })}\n`);
  fs.writeFileSync(shopAccountant.eventLogFile, `${JSON.stringify({ ts: '2026-01-01T00:00:01Z', event: 'group_observed', groupId: '222@g.us', name: 'Account Group' })}\n`);
  assert.deepEqual(accountantConfig.getAccountantConfigSnapshot('legacy-default').groups.map((entry) => entry.groupId), ['111@g.us']);
  assert.deepEqual(accountantConfig.getAccountantConfigSnapshot(shop.id).groups.map((entry) => entry.groupId).sort(), ['111@g.us', '222@g.us']);

  const raw = '84901234567@c.us';
  assert.equal(accounts.whatsappSessionKey('legacy-default', raw), raw);
  const scoped = accounts.whatsappSessionKey(shop.id, raw);
  assert.equal(accounts.whatsappContactIdFromSessionKey(scoped)?.accountId, shop.id);
  assert.equal(accounts.whatsappContactIdFromSessionKey(scoped)?.contactId, raw);
  assert.equal(accounts.whatsappContactIdFromSessionKey(raw)?.accountId, 'legacy-default');

  const sessionFile = path.join(root, 'sessions.json');
  fs.writeFileSync(sessionFile, JSON.stringify({
    [scoped]: { sessionId: 'selected-session', provider: 'codex', name: 'Lan' },
  }));
  const { handleMessengerSessionMessage } = await import('../lib/messengers/session-map');
  const acks: Array<{ ok: boolean }> = [];
  const child = { connected: true, send: (value: { ok: boolean }, callback?: () => void) => { acks.push(value); callback?.(); } } as never;
  handleMessengerSessionMessage(child, 'whatsapp', {
    type: 'messenger-session-update', requestId: 'late', key: scoped, expectedSessionId: 'old-session',
    entry: { sessionId: 'late-session', provider: 'claude', name: 'Lan' },
  }, shop.id);
  assert.equal(acks.at(-1)?.ok, false, 'a late provider result cannot replace a user-selected conversation');
  assert.equal(JSON.parse(fs.readFileSync(sessionFile, 'utf8'))[scoped].sessionId, 'selected-session');
  handleMessengerSessionMessage(child, 'whatsapp', {
    type: 'messenger-session-update', requestId: 'current', key: scoped, expectedSessionId: 'selected-session',
    entry: { sessionId: 'next-session', provider: 'codex', name: 'Lan' },
  }, shop.id);
  assert.equal(acks.at(-1)?.ok, true);
  assert.equal(JSON.parse(fs.readFileSync(sessionFile, 'utf8'))[scoped].sessionId, 'next-session');
  const {
    listWhatsAppConversationCandidates,
    selectWhatsAppConversation,
    WhatsAppConversationSelectionError,
  } = await import('../lib/messengers/whatsapp-conversations');
  const { contactDir, listContacts } = await import('../lib/messengers/contact-space');
  selectWhatsAppConversation({ accountId: shop.id, key: scoped, provider: 'claude', sessionId: null });
  const fresh = listContacts('whatsapp', shop.id).find((contact) => contact.key === scoped);
  assert.equal(fresh?.provider, 'claude');
  assert.equal(fresh?.sessionProvider, 'codex', 'View chats opens the old session with its owning provider');
  assert.equal(fresh?.sessionId, 'next-session', 'View chats keeps the last conversation while the next reply is fresh');
  assert.equal(JSON.parse(fs.readFileSync(sessionFile, 'utf8'))[scoped].lastProvider, 'codex');
  assert.ok(fresh?.slug, 'the contact folder remains navigable without an active session id');

  const sessions = JSON.parse(fs.readFileSync(sessionFile, 'utf8'));
  sessions[scoped] = { provider: 'grok', sessionId: 'contact-current', name: 'Lan', phone: '84901234567' };
  fs.writeFileSync(sessionFile, JSON.stringify(sessions));
  const contactWorkdir = contactDir('whatsapp', scoped, sessions, shop.id);
  const otherWorkdir = path.join(root, 'other-contact');
  fs.mkdirSync(contactWorkdir, { recursive: true });
  fs.mkdirSync(otherWorkdir, { recursive: true });
  const writeGrokSession = (workspace: string, sessionId: string, cwd: string, title: string, updatedAt: string) => {
    const dir = path.join(process.env.GROK_HOME!, 'sessions', workspace, sessionId);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'summary.json'), JSON.stringify({
      info: { id: sessionId, cwd }, updated_at: updatedAt, session_summary: title, current_model_id: 'grok-build',
    }));
  };
  writeGrokSession('contact', 'contact-current', contactWorkdir, 'Current support chat', '2026-11-24T10:00:00.000Z');
  writeGrokSession('contact', 'contact-older', contactWorkdir, 'Earlier support chat', '2026-11-23T10:00:00.000Z');
  writeGrokSession('other', 'other-contact', otherWorkdir, 'Wrong contact chat', '2026-11-25T10:00:00.000Z');
  (await import('../lib/grok-store')).invalidateGrokCaches();
  const candidates = listWhatsAppConversationCandidates({ accountId: shop.id, key: scoped, provider: 'grok' });
  assert.deepEqual(candidates.map((entry) => entry.sessionId), ['contact-current', 'contact-older']);
  assert.equal(candidates[0]?.active, true);
  assert.equal(candidates.some((entry) => entry.sessionId === 'other-contact'), false, 'another contact workspace is never listed');
  assert.throws(() => selectWhatsAppConversation({
    accountId: shop.id, key: scoped, provider: 'grok', sessionId: 'contact-older', expectedSessionId: 'stale',
  }), (error) => error instanceof WhatsAppConversationSelectionError && error.code === 'conversation_changed');
  assert.equal(selectWhatsAppConversation({
    accountId: shop.id, key: scoped, provider: 'grok', sessionId: 'contact-older', expectedSessionId: 'contact-current',
  }).sessionId, 'contact-older');
  assert.equal((JSON.parse(fs.readFileSync(sessionFile, 'utf8'))[scoped] as { sessionId: string }).sessionId, 'contact-older');

  const { GET } = await import('../app/api/messengers/contact-space/route');
  const candidateResponse = await GET(new Request(
    `http://localhost:31000/api/messengers/contact-space?platform=whatsapp&accountId=${shop.id}&view=conversations&key=${encodeURIComponent(scoped)}&provider=grok`,
    { headers: { origin: 'http://127.0.0.1:31000', host: '127.0.0.1:31000' } },
  ));
  assert.equal(candidateResponse.status, 200);
  assert.deepEqual((await candidateResponse.json()).conversations.map((entry: { sessionId: string }) => entry.sessionId), ['contact-current', 'contact-older']);

  accounts.updateWhatsAppLinkedNumber(shop.id, '+84 90 123 4567');
  assert.equal(accounts.getWhatsAppAccount(shop.id).linkedNumber, '84901234567');
  accounts.renameWhatsAppAccount(shop.id, '  Main Shop  ');
  assert.equal(accounts.getWhatsAppAccount(shop.id).label, 'Main Shop');

  const manager = fs.readFileSync(path.join(process.cwd(), 'lib/bot-manager.ts'), 'utf8');
  assert.match(manager, /Map<string, ChildProcess>/);
  assert.match(manager, /CORTEX_WHATSAPP_ACCOUNT_ID/);
  assert.match(manager, /getAllBotStatuses/);
  const worker = fs.readFileSync(path.join(process.cwd(), 'bot/index.js'), 'utf8');
  assert.match(worker, /CORTEX_WHATSAPP_RUN_DIR/);
  assert.match(worker, /loading_screen/);
  assert.match(worker, /contact-turn-started/);
  assert.match(worker, /if \(ACCOUNTANT_ENABLED\)/, 'disabled workers do not load Accountant config');
  assert.match(worker, /CORTEX_WHATSAPP_ACCOUNT_ROOT/, 'reminders are rooted per account');
  const companyEngine = fs.readFileSync(path.join(process.cwd(), 'bot/accountant/engine.js'), 'utf8');
  assert.match(companyEngine, /contactKey\('whatsapp', company\.groupId, accountId\)/, 'company sessions are namespaced by account');
  const route = fs.readFileSync(path.join(process.cwd(), 'app/api/messengers/contact-space/route.ts'), 'utf8');
  assert.match(route, /select_conversation/);
  assert.match(route, /new_conversation/);
  assert.match(route, /view.*conversations/);
  const picker = fs.readFileSync(path.join(process.cwd(), 'components', 'messengers', 'ContactConversationPicker.tsx'), 'utf8');
  assert.match(picker, /expectedSessionId/);
  assert.match(picker, /view: 'conversations'/);
  assert.match(picker, /action: 'select_conversation'/);
  const pickerStyles = fs.readFileSync(path.join(process.cwd(), 'components', 'messengers', 'contact-conversation-picker.module.css'), 'utf8');
  assert.match(pickerStyles, /\.panel\s*\{[\s\S]*position: static/);
  assert.doesNotMatch(pickerStyles, /\.panel\s*\{[\s\S]*position: absolute/);
  const spaces = fs.readFileSync(path.join(process.cwd(), 'components', 'messengers', 'ContactSpaces.tsx'), 'utf8');
  assert.match(spaces, /<ContactActionsDialog/);
  assert.match(spaces, /platform === 'telegram'[\s\S]*spacesSharedPersona/);
  const actionsDialog = fs.readFileSync(path.join(process.cwd(), 'components', 'messengers', 'ContactActionsDialog.tsx'), 'utf8');
  assert.match(actionsDialog, /createPortal/);
  assert.match(actionsDialog, /<ContactConversationPicker/);
  assert.match(actionsDialog, /aria-modal="true"/);
  const contactStyles = fs.readFileSync(path.join(process.cwd(), 'components', 'messengers', 'contact-blacklist.module.css'), 'utf8');
  assert.match(contactStyles, /\.contactHead\s*\{[\s\S]*flex-wrap: wrap/);

  accounts.removeWhatsAppAccountRecord(support.id);
  assert.equal(fs.existsSync(supportPaths.accountRoot), false);
  assert.throws(() => accounts.removeWhatsAppAccountRecord('legacy-default'), /cannot be removed/);
  console.log('WhatsApp multi-account verified: isolated paths/settings, scoped contacts, registry mutations, worker wiring and conversation actions.');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
