'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { CURRENCY_CODES, normalizeCurrency } = require('./currencies');
const { createAccountantConfigLoader } = require('./config');
const { createCompanyMessageHandler } = require('./handler');
const { postingsMissingAccount, templateContext, withLedgerCurrency } = require('./template');

function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acct-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('currency list is valid ISO codes and reaches the company prompt and each turn', (t) => {
  assert.equal(new Set(CURRENCY_CODES).size, CURRENCY_CODES.length);
  assert.ok(CURRENCY_CODES.every((c) => /^[A-Z]{3}$/.test(c)));
  assert.equal(normalizeCurrency(' chf '), 'CHF');
  assert.equal(normalizeCurrency(''), '');
  assert.equal(normalizeCurrency('BGN'), null);
  const root = temp(t);
  fs.mkdirSync(path.join(root, 'config'));
  fs.writeFileSync(
    path.join(root, 'config', 'companies.csv'),
    'group_id,company_slug,company_name,language,employees,reminder_cron,reminder_prompt,currency\n' +
      '1@g.us,demo,Demo,en,,off,,chf\n',
  );
  const [company] = createAccountantConfigLoader({ whatsappCwd: root }).load().companies;
  assert.equal(company.currency, 'CHF');
  assert.match(fs.readFileSync(company.agentsPath, 'utf8'), /when none is printed, use CHF/);
  assert.match(templateContext(company), /company currency is CHF/);
  assert.doesNotMatch(templateContext({ ...company, currency: '' }), /company currency/);
});

test('a posting left without an account is sent back to the agent once, without a second reply', async (t) => {
  const root = temp(t);
  const workdir = path.join(root, 'companies', 'demo');
  const templates = path.join(root, 'config', 'templates', 'demo');
  fs.mkdirSync(workdir, { recursive: true });
  fs.mkdirSync(templates, { recursive: true });
  fs.writeFileSync(path.join(templates, 'current.json'), JSON.stringify({ chart: { account: 1 } }));
  const company = { workdir, slug: 'demo', groupId: '1@g.us', employeeSet: new Set(), reportTemplateUrl: 'local:x',
    ledgerPath: path.join(workdir, 'ledger.csv'), receiptsInboxDir: path.join(workdir, 'receipts/inbox'),
    receiptsRecordedDir: path.join(workdir, 'receipts/recorded') };
  const posting = path.join(workdir, 'bill.jpg.posting.json');
  const prompts = [], replies = [], events = [];
  const { handleCompanyMessage } = createCompanyMessageHandler({
    loadSettings: () => ({}),
    logEvent: (event) => events.push(event),
    async askCompanyEngine(_, prompt) {
      prompts.push(prompt);
      const account = prompts.length === 1 ? null : '6700';
      fs.writeFileSync(posting, JSON.stringify({ partialRows: [['x', account]] }));
      return prompts.length === 1 ? 'Recorded' : 'Fixed';
    },
  });
  await handleCompanyMessage(company, {}, {
    id: { id: 'one' }, body: 'bill', author: '1@c.us', timestamp: 1780000000,
    getContact: async () => ({}), reply: async (text) => { replies.push(text); },
  });
  assert.equal(prompts.length, 2);
  assert.match(prompts[1], /bill\.jpg\.posting\.json/);
  assert.deepEqual(replies, ['Recorded']);
  assert.ok(events.includes('account_code_retry'));
  assert.ok(!events.includes('account_code_missing'));
});

test('bills from an earlier version get their accounts, and a Swiss chart books CHF', async (t) => {
  const root = temp(t);
  const workdir = path.join(root, 'companies', 'demo');
  const templates = path.join(root, 'config', 'templates', 'demo');
  fs.mkdirSync(workdir, { recursive: true });
  fs.mkdirSync(templates, { recursive: true });
  fs.writeFileSync(path.join(templates, 'current.json'),
    JSON.stringify({ version: 'v', chart: { account: 0, counter: 1, country: 'CH' } }));
  const company = { workdir, slug: 'demo', currency: '', reportTemplateUrl: 'local:x' };
  assert.equal(withLedgerCurrency(company).currency, 'CHF');
  assert.equal(withLedgerCurrency({ ...company, currency: 'EUR' }).currency, 'EUR');

  const write = (name, partialRows, version = 'v') => {
    const file = path.join(workdir, name + '.posting.json');
    fs.writeFileSync(file, JSON.stringify({ version, partialRows }));
    fs.utimesSync(file, new Date(0), new Date(0));
  };
  write('old-blank', [['6220', ''], ['', '6220']]);
  write('old-counter', [['6220', '1020'], ['1020', '']]);
  write('complete', [['6220', '1020'], ['1020', '6220']]);
  write('unreadable', [[null, null]]);
  write('replaced-template', [['', '']], 'other');
  assert.deepEqual(postingsMissingAccount(company, 0).sort(), ['old-blank.posting.json', 'old-counter.posting.json']);
  assert.deepEqual(postingsMissingAccount(company, Date.now() - 1000), []);
});

test('the template rules go to a file and the turn only points to it', (t) => {
  const root = temp(t);
  const workdir = path.join(root, 'companies', 'demo');
  const templates = path.join(root, 'config', 'templates', 'demo');
  fs.mkdirSync(workdir, { recursive: true });
  fs.mkdirSync(templates, { recursive: true });
  const company = { workdir, slug: 'demo', groupId: '1@g.us', reportTemplateUrl: 'https://example.test/sheet', currency: 'CHF' };
  const skill = { version: 'v1', groupId: '1@g.us', source: company.reportTemplateUrl, instructions: 'x'.repeat(5000) };
  const save = () => fs.writeFileSync(path.join(templates, 'current.json'), JSON.stringify(skill));
  save();
  const first = templateContext(company);
  const file = path.join(workdir, 'report-template.md');
  assert.ok(first.length < 1000);
  assert.match(first, /report-template\.md[\s\S]*version v1/);
  assert.match(fs.readFileSync(file, 'utf8'), /x{5000}/);
  fs.writeFileSync(file, 'edited by the agent');
  assert.equal(templateContext(company), first, 'same rules, same revision');
  assert.match(fs.readFileSync(file, 'utf8'), /x{5000}/, 'the host restores the file');
  skill.instructions = 'changed';
  save();
  assert.notEqual(templateContext(company).match(/revision (\w+)/)[1], first.match(/revision (\w+)/)[1]);
});

test('with auto-correct off, older bills are left alone', async (t) => {
  const root = temp(t);
  const workdir = path.join(root, 'companies', 'demo');
  const templates = path.join(root, 'config', 'templates', 'demo');
  fs.mkdirSync(workdir, { recursive: true });
  fs.mkdirSync(templates, { recursive: true });
  fs.writeFileSync(path.join(templates, 'current.json'), JSON.stringify({ version: 'v', chart: { account: 1 } }));
  const posting = path.join(workdir, 'old.jpg.posting.json');
  fs.writeFileSync(posting, JSON.stringify({ version: 'v', partialRows: [['x', '']] }));
  fs.utimesSync(posting, new Date(0), new Date(0));
  const prompts = [];
  const { handleCompanyMessage } = createCompanyMessageHandler({
    loadSettings: () => ({}), logEvent: () => {},
    async askCompanyEngine(_, prompt) { prompts.push(prompt); return 'Hi'; },
  });
  const company = { workdir, slug: 'demo', groupId: '1@g.us', employeeSet: new Set(), autoCorrectOldRecords: false,
    reportTemplateUrl: 'local:x', ledgerPath: path.join(workdir, 'ledger.csv'),
    receiptsInboxDir: path.join(workdir, 'receipts/inbox'), receiptsRecordedDir: path.join(workdir, 'receipts/recorded') };
  await handleCompanyMessage(company, {}, {
    id: { id: 'off' }, body: 'hi', author: '1@c.us', timestamp: 1780000000,
    getContact: async () => ({}), reply: async () => {},
  });
  assert.equal(prompts.length, 1);
});
