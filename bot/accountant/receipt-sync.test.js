'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { createCompanyMessageHandler, extractRecordedTrailers } = require('./handler');

test('consecutive receipt markers are all consumed', () => {
  const { trailers, text } = extractRecordedTrailers(
    'Done\r\n[RECORDED file=receipts/inbox/a.png]\r\n[RECORDED file=receipts/inbox/b.png]\n[RECORDED file=receipts/inbox/c.png]',
  );
  assert.equal(text, 'Done');
  assert.deepEqual(trailers.map(item => item.file), ['a', 'b', 'c'].map(name => 'receipts/inbox/' + name + '.png'));
});

test('ledger-backed media syncs without markers, same-second filenames stay distinct', async (t) => {
  const workdir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-receipt-'));
  t.after(() => fs.rmSync(workdir, { recursive: true, force: true }));
  const company = {
    workdir, slug: 'demo', employeeSet: new Set(), ledgerPath: path.join(workdir, 'ledger.csv'),
    receiptsInboxDir: path.join(workdir, 'receipts/inbox'), receiptsRecordedDir: path.join(workdir, 'receipts/recorded'),
    backupsDir: path.join(workdir, 'backups'),
  };
  fs.writeFileSync(company.ledgerPath, 'receipt_file,vendor\n');
  const synced = [];
  let record = false;
  const { handleCompanyMessage } = createCompanyMessageHandler({
    loadSettings: () => ({}),
    async askCompanyEngine(_, prompt) {
      const name = prompt.match(/receipts\/inbox\/([^\]]+)/)[1];
      if (record) fs.appendFileSync(company.ledgerPath, 'receipts/recorded/' + name + ',Demo\n');
      return 'Done';
    },
    async syncRecordedReceipt(_, receipt) { synced.push(receipt.recordedFile); },
  });
  let sequence = 0;
  const send = () => handleCompanyMessage(company, {}, {
    id: { id: String(++sequence) },
    hasMedia: true, timestamp: 1760000000, author: '12345@c.us',
    getContact: async () => ({}), reply: async () => {},
    downloadMedia: async () => ({ mimetype: 'image/png', data: Buffer.from('sample' + sequence).toString('base64') }),
  });
  await send();
  assert.equal(synced.length, 0);
  record = true;
  await send();
  await send();
  assert.equal(new Set(synced).size, 2);
  assert.equal(fs.readdirSync(company.receiptsInboxDir).length, 1);
  assert.equal(fs.readdirSync(company.receiptsRecordedDir).length, 2);
});

test('a failed receipt sync is retried and then reported', async (t) => {
  const workdir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-retry-'));
  t.after(() => fs.rmSync(workdir, { recursive: true, force: true }));
  const company = {
    workdir, slug: 'demo', employeeSet: new Set(), ledgerPath: path.join(workdir, 'ledger.csv'),
    receiptsInboxDir: path.join(workdir, 'receipts/inbox'), receiptsRecordedDir: path.join(workdir, 'receipts/recorded'),
    backupsDir: path.join(workdir, 'backups'),
  };
  fs.writeFileSync(company.ledgerPath, 'receipt_file,vendor\n');
  const events = [];
  let calls = 0;
  let failures = 1;
  const { handleCompanyMessage } = createCompanyMessageHandler({
    loadSettings: () => ({}),
    syncRetryDelays: [1, 1],
    logEvent: (event) => events.push(event),
    async askCompanyEngine(_, prompt) {
      const name = prompt.match(/receipts\/inbox\/([^\]]+)/)[1];
      fs.appendFileSync(company.ledgerPath, 'receipts/recorded/' + name + ',Demo\n');
      return 'Done';
    },
    async syncRecordedReceipt() { if (++calls <= failures) throw Error('Google hiccup'); },
  });
  let sequence = 0;
  const send = async () => {
    await handleCompanyMessage(company, {}, {
      id: { id: 'r' + ++sequence }, hasMedia: true, timestamp: 1760000000, author: '12345@c.us',
      getContact: async () => ({}), reply: async () => {},
      downloadMedia: async () => ({ mimetype: 'image/png', data: Buffer.from('x' + sequence).toString('base64') }),
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
  };
  await send();
  assert.equal(calls, 2);
  assert(events.includes('receipt_drive_sync_completed'));
  events.length = 0;
  calls = 0;
  failures = 9;
  await send();
  assert.equal(calls, 3);
  assert(events.includes('receipt_drive_sync_failed'));
});

test('the same bill again within minutes gets no second reply, a later resend does', async (t) => {
  const workdir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-dup-'));
  t.after(() => fs.rmSync(workdir, { recursive: true, force: true }));
  const company = {
    workdir, slug: 'demo', employeeSet: new Set(), ledgerPath: path.join(workdir, 'ledger.csv'),
    receiptsInboxDir: path.join(workdir, 'receipts/inbox'), receiptsRecordedDir: path.join(workdir, 'receipts/recorded'),
    backupsDir: path.join(workdir, 'backups'),
  };
  fs.writeFileSync(company.ledgerPath, 'receipt_file,vendor\n');
  let original = null;
  const replies = [], events = [];
  const { handleCompanyMessage } = createCompanyMessageHandler({
    loadSettings: () => ({}),
    logEvent: (event) => events.push(event),
    async askCompanyEngine(_, prompt) {
      const name = prompt.match(/receipts\/inbox\/([^\]]+)/)[1];
      if (original) return 'Already recorded.\n[DUPLICATE receipt_file=receipts/recorded/' + original + ']';
      original = name;
      return 'Recorded';
    },
  });
  let sequence = 0;
  const send = (timestamp) => handleCompanyMessage(company, {}, {
    id: { id: String(++sequence) }, hasMedia: true, timestamp, author: '12345@c.us',
    getContact: async () => ({}), reply: async (text) => { replies.push(text); },
    downloadMedia: async () => ({ mimetype: 'image/png', data: Buffer.from('sample' + sequence).toString('base64') }),
  });
  await send(1760000000);
  await send(1760000025);
  assert.deepEqual(replies, ['Recorded']);
  assert.ok(events.includes('duplicate_reply_suppressed'));
  await send(1760003600);
  assert.deepEqual(replies, ['Recorded', 'Already recorded.']);
});

test('mention filter, identical photos and the HD child', async (t) => {
  const workdir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-filter-'));
  t.after(() => fs.rmSync(workdir, { recursive: true, force: true }));
  const company = {
    workdir, slug: 'demo', employeeSet: new Set(), respondToMentions: true, ledgerPath: path.join(workdir, 'ledger.csv'),
    receiptsInboxDir: path.join(workdir, 'receipts/inbox'), receiptsRecordedDir: path.join(workdir, 'receipts/recorded'),
    backupsDir: path.join(workdir, 'backups'),
  };
  fs.writeFileSync(company.ledgerPath, 'receipt_file,vendor\n');
  const seen = [], events = [];
  const { handleCompanyMessage } = createCompanyMessageHandler({
    loadSettings: () => ({}), hdWaitMs: 300, logEvent: (event) => events.push(event),
    async askCompanyEngine(_, prompt) {
      const name = prompt.match(/receipts\/inbox\/([^\]]+)/)[1];
      seen.push(fs.readFileSync(path.join(company.receiptsInboxDir, name), 'utf8'));
      fs.appendFileSync(company.ledgerPath, 'receipts/recorded/' + name + ',Demo\n');
      return 'Recorded';
    },
  });
  const message = (id, bytes, extra = {}) => ({
    id: { id }, type: 'image', hasMedia: true, timestamp: 1760000000, author: '1@c.us', body: '@bot',
    getContact: async () => ({}), reply: async () => {},
    downloadMedia: async () => ({ mimetype: 'image/png', data: Buffer.from(bytes).toString('base64') }),
    ...extra,
  });
  const send = (m, isMentioned = true) => handleCompanyMessage(company, {}, m, { isMentioned });
  await send(message('a', 'one'), false);
  assert.equal(seen.length, 0);
  assert.ok(events.includes('unmentioned_ignored'));
  await send(message('b', 'one'));
  await send(message('c', 'one'));
  assert.deepEqual(seen, ['one']);
  assert.ok(events.includes('identical_media_ignored'));
  await send(message('d', 'one', { body: '@bot book it to travel' }));
  assert.deepEqual(seen, ['one', 'one']);
  const standard = send(message('p', 'small'));
  await send(message('h', 'large', { _data: { associationType: 'HD_IMAGE_DUAL_UPLOAD', parentMsgKey: { id: 'p' } } }), false);
  await standard;
  assert.deepEqual(seen, ['one', 'one', 'large']);
});

test('tagging while quoting an untagged photo records it once', async (t) => {
  const workdir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-quote-'));
  t.after(() => fs.rmSync(workdir, { recursive: true, force: true }));
  const company = {
    workdir, slug: 'demo', employeeSet: new Set(), respondToMentions: true, ledgerPath: path.join(workdir, 'ledger.csv'),
    receiptsInboxDir: path.join(workdir, 'receipts/inbox'), receiptsRecordedDir: path.join(workdir, 'receipts/recorded'),
    backupsDir: path.join(workdir, 'backups'),
  };
  fs.writeFileSync(company.ledgerPath, 'receipt_file,vendor\n');
  const prompts = [];
  const { handleCompanyMessage } = createCompanyMessageHandler({
    loadSettings: () => ({}),
    async askCompanyEngine(_, prompt) {
      prompts.push(prompt);
      const name = prompt.match(/receipts\/inbox\/([^\]]+)/)?.[1];
      if (name) fs.appendFileSync(company.ledgerPath, 'receipts/recorded/' + name + ',Demo\n');
      return 'Done';
    },
    async syncRecordedReceipt() {},
  });
  const photo = {
    id: { _serialized: 'photo' }, type: 'image', hasMedia: true, body: '', author: '1@c.us', timestamp: 1780000000,
    getContact: async () => ({}), downloadMedia: async () => ({ mimetype: 'image/png', data: Buffer.from('bill').toString('base64') }),
  };
  const tag = (id) => ({
    id: { _serialized: id }, type: 'chat', hasMedia: false, hasQuotedMsg: true, body: '@bot', author: '2@c.us', timestamp: 1780000100,
    getQuotedMessage: async () => photo, getContact: async () => ({}), reply: async () => {},
  });
  await handleCompanyMessage(company, {}, photo, { isMentioned: false });
  assert.equal(prompts.length, 0);
  await handleCompanyMessage(company, {}, tag('one'), { isMentioned: true });
  assert.match(prompts[0], /record it now as a receipt/);
  await handleCompanyMessage(company, {}, tag('two'), { isMentioned: true });
  assert.match(prompts[1], /already saved at receipts\/recorded\//);
  assert.equal(fs.readdirSync(company.receiptsRecordedDir).length, 1);
  assert.equal(fs.readdirSync(company.receiptsInboxDir).length, 0);
});
