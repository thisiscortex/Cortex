'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { CURRENCY_CODES, normalizeCurrency } = require('./currencies');
const { createAccountantConfigLoader } = require('./config');
const { createCompanyMessageHandler } = require('./handler');
const { templateContext } = require('./template');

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
