import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAccountSheet, parseAccountRows } from './account-sheet';
import type { Chart } from './chart';

test('reads codes and descriptions with or without a header', () => {
  assert.deepEqual(
    parseAccountRows([
      ['Konto', 'Bezeichnung'],
      ['Aktiven', ''],
      [1000, 'Cash'],
      ['6640', 'Travel and meals'],
      ['1000 - 1999', 'range'],
      ['6640', 'duplicate'],
    ]),
    [
      ['1000', 'Cash'],
      ['6640', 'Travel and meals'],
    ],
  );
  assert.deepEqual(parseAccountRows([['4200', 'Goods']]), [['4200', 'Goods']]);
  assert.throws(() => parseAccountRows([['Name'], ['Cash']]), /No account codes/);
});

test('the sheet leads and historical accounts stay usable', () => {
  const chart: Chart = {
    country: 'CH',
    language: 'de',
    basis: 'x',
    markers: [],
    account: 0,
    counter: 1,
    side: -1,
    entries: [
      ['1020', 'Bank', 'public', 5],
      ['6640', 'Meals', '', 2],
      ['9999', 'public only', 'candidate', 0],
    ],
  };
  const result = applyAccountSheet(
    chart,
    [
      ['6640', 'Travel and meals'],
      ['6500', 'Office supplies'],
    ],
    'https://docs.google.com/spreadsheets/d/x/edit',
  );
  assert.deepEqual(result.entries, [
    ['6640', 'Meals', 'Travel and meals', 2],
    ['6500', 'Office supplies', 'Office supplies', 0],
    ['1020', 'Bank', '', 5],
  ]);
  assert.equal(result.reference?.company, true);
});
