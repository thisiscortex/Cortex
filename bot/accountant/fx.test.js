const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { convert, foreignRows, markApplied, parseRates, settle } = require('./fx');

const XML = `<wechselkurse><datum>24.12.2026</datum>
<devise code="eur"><waehrung>1 EUR</waehrung><kurs>0.93</kurs></devise>
<devise code="jpy"><waehrung>100 JPY</waehrung><kurs>0.50</kurs></devise></wechselkurse>`;

test('converts per unit, across currencies and to the currency precision', () => {
  const rates = parseRates(XML);
  assert.equal(rates.date, '24.12.2026');
  assert.equal(convert(31.5, 'EUR', 'CHF', rates).value, 29.3);
  assert.equal(convert(1000, 'JPY', 'CHF', rates).value, 5);
  assert.equal(convert(10, 'EUR', 'JPY', rates).value, 1860);
  assert.throws(() => convert(1, 'XXX', 'CHF', rates), /No official rate/);
});

test('a foreign row stays pending until the figure is in its posting', () => {
  const workdir = fs.mkdtempSync(path.join(os.tmpdir(), 'fx-'));
  const company = { workdir, ledgerPath: path.join(workdir, 'ledger.csv'), currency: 'CHF', reportTemplateUrl: 'x' };
  fs.writeFileSync(company.ledgerPath, 'receipt_file,vendor,amount,currency,bill_date\n' +
    'receipts/recorded/a.jpg,A,31.50,EUR,2026-12-26\nreceipts/recorded/b.jpg,B,5,CHF,2026-12-26\n' +
    'receipts/recorded/c.jpg,C,,EUR,2026-12-26\n');
  const file = path.join(workdir, 'a.jpg.posting.json');
  fs.writeFileSync(file, JSON.stringify({ partialRows: [[null, 31.5]] }));
  assert.deepEqual(foreignRows(company, new Set()).map((r) => r.vendor), ['A']);
  const off = { ...company, autoCorrectOldRecords: false };
  assert.deepEqual(foreignRows(off, new Set()), []);
  assert.deepEqual(foreignRows(off, new Set(['receipts/recorded/a.jpg'])).map((r) => r.vendor), ['A']);
  const conversion = convert(31.5, 'EUR', 'CHF', parseRates(XML));
  assert.equal(markApplied(company, 'receipts/recorded/a.jpg', conversion), false);
  fs.writeFileSync(file, JSON.stringify({ partialRows: [[29.3, 31.5]] }));
  assert.equal(markApplied(company, 'receipts/recorded/a.jpg', conversion), false, 'memo missing');
  fs.writeFileSync(file, JSON.stringify({ partialRows: [[29.3, 31.5, 'Lunch EUR 31.50 → CHF 29.30']] }));
  assert.equal(markApplied(company, 'receipts/recorded/a.jpg', conversion), true);
  assert.deepEqual(foreignRows(company, new Set()), []);
  fs.writeFileSync(file, JSON.stringify({ input: { amount: 2930, foreignAmount: 3150, text: 'EUR 31.50 → CHF 29.30' } }));
  assert.equal(markApplied(company, 'receipts/recorded/a.jpg', conversion), true);
  fs.writeFileSync(file, JSON.stringify({ partialRows: [[null, 31.5]] }));
  settle(company, 'receipts/recorded/a.jpg', 'no rate', { from: 'EUR', amount: 31.5, unavailable: true });
  assert.deepEqual(JSON.parse(fs.readFileSync(file)).uncertainFields, ['no rate']);
  assert.deepEqual(foreignRows(company, new Set()), []);
  fs.rmSync(workdir, { recursive: true, force: true });
});
