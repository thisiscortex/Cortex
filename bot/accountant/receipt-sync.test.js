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
  const send = () => handleCompanyMessage(company, {}, {
    hasMedia: true, timestamp: 1760000000, author: '12345@c.us',
    getContact: async () => ({}), reply: async () => {},
    downloadMedia: async () => ({ mimetype: 'image/png', data: Buffer.from('sample').toString('base64') }),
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
