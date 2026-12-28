import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const state = fs.mkdtempSync(path.join(os.tmpdir(), 'accountant-accounts-'));
process.env.CORTEX_PROJECT_DIR = state;
process.env.GROK_HOME = path.join(state, 'grok-home');
Object.assign(process.env, { NODE_ENV: 'development' });

try {
  const accounts = await import('../lib/messengers/whatsapp-accounts');
  const { accountantScope } = await import('../lib/accountant-scope');
  const config = await import('../lib/accountant-config');
  const sheets = await import('../lib/accountant-google-sheets');
  const skill = await import('../lib/accountant-skill');
  const {
    resetAccountantCompanySession,
    getAccountantCompanySessions,
    listAccountantConversationCandidates,
    selectAccountantCompanySession,
  } = await import('../lib/accountant-company-sessions');
  const { handleMessengerSessionMessage, readMessengerSessions, writeMessengerSessions } = await import('../lib/messengers/session-map');

  const shop = accounts.createWhatsAppAccount('Shop');
  const baselineSettings = accounts.readWhatsAppAccountSettings(shop.id);
  for (const provider of ['claude', 'codex', 'grok', 'antigravity', 'meta'] as const) {
    accounts.writeWhatsAppAccountSettings(shop.id, { ...baselineSettings, enabled: true, defaultProvider: provider });
    assert.equal(accounts.readWhatsAppAccountSettings(shop.id).defaultProvider, provider);
  }
  const personal = accountantScope('legacy-default');
  const scoped = accountantScope(shop.id);
  for (const field of ['configFile', 'googleSheetsFile', 'googleDriveFile', 'googleReportsFile', 'reminderFile', 'eventLogFile'] as const) {
    assert.notEqual(personal[field], scoped[field], `${field} must be account-scoped`);
  }

  const company = (name: string) => ({
    groupId: '111@g.us', slug: 'same-slug', companyName: name, language: 'vi', employeePhones: [],
    reminderCron: '0 9 * * 1-5', reminderPrompt: 'Send receipts', respondToMentions: true, autoCorrectOldRecords: true, reportTemplateUrl: '',
  });
  config.upsertAccountantCompany(company('Personal Company'), undefined, 'legacy-default');
  config.upsertAccountantCompany(company('Shop Company'), undefined, shop.id);
  assert.equal(config.getAccountantConfigSnapshot('legacy-default').companies[0]?.companyName, 'Personal Company');
  assert.equal(config.getAccountantConfigSnapshot(shop.id).companies[0]?.companyName, 'Shop Company');

  const { getGoogleDriveReceiptStatus } = await import('../lib/accountant-google-drive');
  const disconnected = { connected: false, error: null };
  const workspace = path.join(scoped.companiesDir, 'same-slug');
  fs.mkdirSync(workspace, { recursive: true });
  fs.writeFileSync(path.join(workspace, 'ledger.csv'), 'receipt_file,vendor\nreceipts/recorded/demo.png,Demo\n');
  assert.equal((await getGoogleDriveReceiptStatus(disconnected, shop.id)).pending, 1);
  assert.equal((await getGoogleDriveReceiptStatus(disconnected, personal.accountId)).pending, 0);

  const groupId = '111@g.us';
  const personalKey = accounts.whatsappSessionKey(personal.accountId, groupId);
  const shopKey = accounts.whatsappSessionKey(shop.id, groupId);
  const sessionsFile = accounts.whatsappAccountPaths(shop.id).sessionsFile;
  const shopCompany = config.getAccountantConfigSnapshot(shop.id).companies[0]!;
  const previous = { provider: 'codex', sessionId: 'shop-before' };
  writeMessengerSessions(sessionsFile, {
    [personalKey]: { provider: 'claude', sessionId: 'personal-before' },
    [shopKey]: { ...previous, companySlug: shopCompany.slug },
  });
  const reset = { accountId: shop.id, company: shopCompany, expectedSessionId: previous.sessionId };
  const { PATCH } = await import('../app/api/accountant/route');
  const resetRequest = (origin = 'http://127.0.0.1:31000', sessionId = previous.sessionId) => new Request(
    'http://localhost:31000/api/accountant',
    { method: 'PATCH', headers: { origin, host: '127.0.0.1:31000' }, body: JSON.stringify({ accountId: shop.id, groupId, sessionId, action: 'new_conversation' }) },
  );
  assert.equal((await PATCH(resetRequest('https://invalid.example'))).status, 403);
  assert.equal((await PATCH(resetRequest(undefined, 'stale'))).status, 409);
  const legacyWorker = {} as import('node:child_process').ChildProcess;
  global.__botProcesses = new Map([[shop.id, legacyWorker]]);
  global.__botAccountantEnabledAccounts = new Set([shop.id]);
  const oldWorker = await PATCH(resetRequest());
  assert.equal(oldWorker.status, 409);
  assert.equal((await oldWorker.json()).error, 'worker_restart_required');
  global.__botAccountantTurnRegistration = new WeakSet([legacyWorker]);
  global.__botActiveContacts = new Map([[shop.id, new Set([shopKey])]]);
  const busy = await PATCH(resetRequest());
  assert.equal(busy.status, 409);
  assert.equal((await busy.json()).error, 'company_busy');
  global.__botActiveContacts.clear();
  assert.equal(resetAccountantCompanySession({ ...reset, expectedSessionId: 'stale' }), false);
  assert.equal((await PATCH(resetRequest())).status, 200);
  assert.equal(resetAccountantCompanySession(reset), false);
  assert.deepEqual(getAccountantCompanySessions([shopCompany], shop.id), {});
  assert.equal(getAccountantCompanySessions([shopCompany], shop.id, true)[shopCompany.slug]?.sessionId, 'shop-before');
  const workerUpdate = (expectedSessionId: string | null, sessionId: string, provider = 'codex') => {
    let accepted = false;
    const child = { connected: true, send: (result: { ok: boolean }) => { accepted = result.ok; } };
    handleMessengerSessionMessage(child as unknown as import('node:child_process').ChildProcess, 'whatsapp', {
      type: 'messenger-session-update', requestId: 'test-update', key: shopKey, expectedSessionId,
      entry: { provider, sessionId, companySlug: shopCompany.slug, name: shopCompany.companyName },
    }, shop.id);
    return accepted;
  };
  assert.equal(workerUpdate('shop-before', 'late-result'), false);
  assert.equal(workerUpdate(null, 'shop-after'), true);
  assert.equal(getAccountantCompanySessions([shopCompany], shop.id)[shopCompany.slug]?.sessionId, 'shop-after');
  assert.equal(getAccountantCompanySessions([shopCompany], shop.id, true)[shopCompany.slug]?.sessionId, 'shop-before');
  assert.equal(workerUpdate('shop-after', 'shop-grok', 'grok'), true);
  assert.equal(getAccountantCompanySessions([shopCompany], shop.id)[shopCompany.slug]?.provider, 'grok');
  assert.equal((readMessengerSessions(sessionsFile)[personalKey] as { sessionId: string }).sessionId, 'personal-before');

  const companyWorkdir = path.join(scoped.companiesDir, shopCompany.slug);
  const otherWorkdir = path.join(state, 'different-company');
  fs.mkdirSync(companyWorkdir, { recursive: true });
  fs.mkdirSync(otherWorkdir, { recursive: true });
  const writeGrokSession = (workspace: string, sessionId: string, cwd: string, title: string, updatedAt: string) => {
    const dir = path.join(process.env.GROK_HOME!, 'sessions', workspace, sessionId);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'summary.json'), JSON.stringify({
      info: { id: sessionId, cwd }, updated_at: updatedAt, session_summary: title, current_model_id: 'grok-build',
    }));
  };
  writeGrokSession('company', 'company-current', companyWorkdir, 'Current receipt work', '2026-11-24T10:00:00.000Z');
  writeGrokSession('company', 'company-older', companyWorkdir, 'Older receipt work', '2026-11-23T10:00:00.000Z');
  writeGrokSession('other', 'other-company', otherWorkdir, 'Wrong project', '2026-11-25T10:00:00.000Z');
  const grokStore = await import('../lib/grok-store');
  grokStore.invalidateGrokCaches();
  config.upsertAccountantCompany({ ...shopCompany, provider: 'grok' }, shopCompany.groupId, shop.id);
  const grokCompany = config.getAccountantConfigSnapshot(shop.id).companies[0]!;
  writeMessengerSessions(sessionsFile, {
    ...readMessengerSessions(sessionsFile),
    [shopKey]: { provider: 'grok', sessionId: 'company-current', companySlug: grokCompany.slug, name: grokCompany.companyName },
  });
  const candidates = listAccountantConversationCandidates({ accountId: shop.id, company: grokCompany });
  assert.deepEqual(candidates.map((entry) => entry.sessionId), ['company-current', 'company-older']);
  assert.equal(candidates[0]?.active, true);
  assert.equal(candidates.some((entry) => entry.sessionId === 'other-company'), false, 'same provider is not enough: cwd must match');
  assert.equal(selectAccountantCompanySession({
    accountId: shop.id, company: grokCompany, provider: 'grok', sessionId: 'other-company', expectedSessionId: 'company-current',
  }), 'wrong_project');
  assert.equal(selectAccountantCompanySession({
    accountId: shop.id, company: grokCompany, provider: 'codex', sessionId: 'missing', expectedSessionId: 'company-current',
  }), 'wrong_provider');
  assert.equal(selectAccountantCompanySession({
    accountId: shop.id, company: grokCompany, provider: 'grok', sessionId: 'company-older', expectedSessionId: 'stale',
  }), 'session_changed');
  assert.equal(selectAccountantCompanySession({
    accountId: shop.id, company: grokCompany, provider: 'grok', sessionId: 'company-older', expectedSessionId: 'company-current',
  }), 'selected');
  const selected = readMessengerSessions(sessionsFile)[shopKey] as Record<string, any>;
  assert.equal(selected.sessionId, 'company-older');
  assert.equal(selected.previousCompanySession.sessionId, 'company-current');

  const selectRequest = (sessionId: string, expectedSessionId: string | null, extra: Record<string, unknown> = {}) => new Request(
    'http://localhost:31000/api/accountant',
    { method: 'PATCH', headers: { origin: 'http://127.0.0.1:31000', host: '127.0.0.1:31000' }, body: JSON.stringify({
      action: 'select_conversation', accountId: shop.id, groupId, provider: 'grok', sessionId, expectedSessionId, ...extra,
    }) },
  );
  assert.equal((await PATCH(selectRequest('company-current', 'company-older', { cwd: companyWorkdir }))).status, 400, 'renderer paths are rejected');
  global.__botActiveContacts = new Map([[shop.id, new Set([shopKey])]]);
  assert.equal((await PATCH(selectRequest('company-current', 'company-older'))).status, 409);
  global.__botActiveContacts.clear();
  assert.equal((await PATCH(selectRequest('company-current', 'company-older'))).status, 200);
  assert.equal((readMessengerSessions(sessionsFile)[shopKey] as Record<string, any>).sessionId, 'company-current');

  config.upsertAccountantCompany({ ...grokCompany, provider: '' }, grokCompany.groupId, shop.id);
  const fallbackCompany = config.getAccountantConfigSnapshot(shop.id).companies[0]!;
  writeMessengerSessions(sessionsFile, {
    ...readMessengerSessions(sessionsFile),
    [shopKey]: {
      provider: 'grok', sessionId: null, companySlug: fallbackCompany.slug, name: fallbackCompany.companyName,
      previousCompanySession: { provider: 'grok', sessionId: 'company-current' },
    },
  });
  assert.deepEqual(
    listAccountantConversationCandidates({ accountId: shop.id, company: fallbackCompany }).map((entry) => entry.sessionId),
    ['company-current', 'company-older'],
    'a queued new conversation keeps the mapped provider available to the picker',
  );
  assert.equal(selectAccountantCompanySession({
    accountId: shop.id, company: fallbackCompany, provider: 'grok', sessionId: 'company-older', expectedSessionId: null,
  }), 'selected');
  const selectedFromPending = readMessengerSessions(sessionsFile)[shopKey] as Record<string, any>;
  assert.equal(selectedFromPending.sessionId, 'company-older');
  assert.equal(selectedFromPending.previousCompanySession.sessionId, 'company-current');

  config.upsertAccountantCompany({ ...shopCompany, provider: 'antigravity' }, shopCompany.groupId, shop.id);
  assert.equal(config.getAccountantConfigSnapshot(shop.id).companies[0]?.provider, 'antigravity');

  sheets.saveGoogleSheetsConnection({ spreadsheetUrl: 'personal-sheet-1234567890', sheetName: 'Personal' }, 'legacy-default');
  sheets.saveGoogleSheetsConnection({ spreadsheetUrl: 'shop-sheet-12345678901234', sheetName: 'Shop' }, shop.id);
  assert.equal(JSON.parse(fs.readFileSync(personal.googleSheetsFile, 'utf8')).sheetName, 'Personal');
  assert.equal(JSON.parse(fs.readFileSync(scoped.googleSheetsFile, 'utf8')).sheetName, 'Shop');

  const seeded = skill.getAccountantSkillSnapshot();
  assert.match(seeded.content, /name:\s*whatsapp-accountant/);
  assert.ok(fs.existsSync(personal.skillFile), 'the canonical skill is seeded into an isolated state root');

  const worker = fs.readFileSync(path.join(process.cwd(), 'bot', 'index.js'), 'utf8');
  assert.match(worker, /if \(ACCOUNTANT_ENABLED\)[\s\S]*accountantConfigLoader\.load\(\)/);
  assert.match(worker, /CORTEX_WHATSAPP_ACCOUNT_ROOT/);
  const engine = fs.readFileSync(path.join(process.cwd(), 'bot', 'accountant', 'engine.js'), 'utf8');
  assert.match(engine, /contactKey\('whatsapp', company\.groupId, accountId\)/);
  assert.match(engine, /is not enabled until its messenger isolation adapter passes verification/);
  const dashboard = fs.readFileSync(path.join(process.cwd(), 'components', 'accountant', 'AccountantApp.tsx'), 'utf8');
  assert.match(dashboard, /<WhatsAppAccountRoles[\s\S]*?onSelect=\{whatsappAccounts\.select\}/);
  assert.match(dashboard, /accountId=.*whatsappAccounts\.selectedId/);
  assert.match(dashboard, /linked: accountBot\.linked === true/);
  assert.match(dashboard, /bot\.linked \? ui\('startWhatsApp'\) : ui\('logInToWhatsApp'\)/);
  assert.match(dashboard, /const canFetchGroups = bot\.state === 'ready' && bot\.accountantEnabled !== false/);
  assert.match(dashboard, /fetch\('\/api\/accountant\/groups'/);
  assert.match(dashboard, /WhatsAppProgressBar/);
  assert.match(dashboard, /ui\('connectGoogle'\)/);
  assert.match(dashboard, /styles\.summaryRow/);
  const conversationActions = fs.readFileSync(path.join(process.cwd(), 'components', 'accountant', 'CompanyConversationActions.tsx'), 'utf8');
  assert.match(conversationActions, /role="dialog"/);
  assert.match(conversationActions, /aria-live="polite"/);
  assert.match(conversationActions, /document\.addEventListener\('pointerdown'/);
  assert.match(conversationActions, /conversationConfirmAction/);
  assert.match(conversationActions, /openConversation\(older, 'open-previous'\)/);
  const conversationStyles = fs.readFileSync(path.join(process.cwd(), 'components', 'accountant', 'company-conversation-actions.module.css'), 'utf8');
  assert.match(conversationStyles, /prefers-reduced-motion: reduce/);
  assert.match(conversationStyles, /@media \(max-width: 520px\)/);
  assert.match(conversationStyles, /:focus-visible/);
  const modal = fs.readFileSync(path.join(process.cwd(), 'components', 'AccountantSettingsModal.tsx'), 'utf8');
  assert.match(modal, /AccountantPhoneChips/);
  assert.match(modal, /<select[\s\S]*value=\{draft\.groupId\}/);
  assert.doesNotMatch(modal, />Company slug</);
  assert.match(modal, /Accountant instructions/);
  const runControl = fs.readFileSync(path.join(process.cwd(), 'components', 'messengers', 'WhatsAppRunControl.tsx'), 'utf8');
  assert.match(runControl, /WhatsAppProgressBar/);

  console.log('Accountant multi-account verified: configs, Google state, reminders, sessions, skill copies and UI selection are account-scoped.');
} finally {
  fs.rmSync(state, { recursive: true, force: true });
}
