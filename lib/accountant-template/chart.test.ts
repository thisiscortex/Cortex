// @ts-expect-error Bun supplies test types in the test runner.
import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { companyChart, mergeChart, validateDecisions } from './chart';
import { parseResearch } from './research';
import { directoryRows, chartSheet } from './chart-sheet';
import type { AccountantGoogle } from '../accountant-google-api';
import type { AccountantCompany } from '../accountant-config';
const source = {
  framework: 'Example',
  edition: 'v1',
  url: 'https://example.org/chart',
  accounts: [
    ['01', 'Cash'],
    ['03', 'Equipment'],
    ['03', 'Alternate meaning'],
  ],
};
const ledger = {
  country: 'XX',
  language: 'en',
  basis: 'test',
  account: 2,
  counter: 0,
  side: 1,
  markers: ['multiple'],
  observed: [
    ['01', 'Company cash'],
    ['02', 'Bank'],
    ['09', 'Unobserved'],
  ],
};
const rows = [
  ['02', 'D', '01'],
  ['multiple', 'C', '02'],
];
const chart = mergeChart(companyChart(ledger, 3, rows)!, source);
const decisions = [
  { account: '01', counter: '02', side: 'D', reason: 'Payment' },
  { account: '02', counter: 'multiple', side: 'C', reason: 'Split' },
];
test('company evidence, split markers and multiple public meanings stay separate', () => {
  assert.deepEqual(chart.entries, [
    ['01', 'Company cash', 'Cash', 1],
    ['02', 'Bank', '', 2],
    ['03', '', 'Equipment / Alternate meaning', 0],
  ]);
  assert.throws(() => mergeChart(chart, { ...source, accounts: [['99', 'Elsewhere']] }), /overlap/);
  assert.equal(companyChart({ ...ledger, account: -1, counter: -1, side: -1 }, 3, rows), undefined);
  assert.throws(() => companyChart({ ...ledger, markers: ['02'] }, 3, rows));
});
test('check every account, counter, side and reason against generated lines', () => {
  validateDecisions(chart, rows, decisions);
  for (const edit of [{ account: 'other' }, { counter: '01' }, { side: 'C' }, { reason: ' ' }]) {
    assert.throws(() => validateDecisions(chart, rows, [{ ...decisions[0], ...edit }, decisions[1]]));
  }
  const proposed = [{ ...decisions[0], account: '03' }];
  validateDecisions(chart, [['02', 'D', '03']], proposed);
  validateDecisions(chart, [['02', 'D', '03']], [{ ...proposed[0], confirmation: 'Owner confirmed 03' }]);
  assert.throws(() => validateDecisions(chart, [['02', 'D', '99']], [{ ...proposed[0], account: '99' }]));
});
test('require actual web search and a matching source URL', () => {
  const stream = (url?: string) =>
    [
      ...(url ? [{ type: 'item.completed', item: { type: 'web_search', results: [{ url }] } }] : []),
      { type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify(source) } },
      { type: 'turn.completed' },
    ]
      .map((e) => JSON.stringify(e))
      .join('\n');
  assert.throws(() => parseResearch(stream()));
  assert.throws(() => parseResearch(stream('https://elsewhere.example/')));
  assert.deepEqual(parseResearch(stream(source.url)), source);
});
test('directory publication reads back exact cells, reuses IDs and protects changes and templates', async () => {
  let file: any,
    values: string[][] = [],
    writes = 0;
  const google = {
    drive: async (route: string, opts?: RequestInit) => {
      if (!opts) return { files: file ? [file] : [] };
      file = { ...JSON.parse(String(opts.body)), id: 'directory' };
      return file;
    },
    sheets: async (route: string, opts?: RequestInit) => {
      if (route.includes('/values/')) return { values };
      if (!opts)
        return {
          spreadsheetId: 'directory',
          sheets: [{ properties: { title: 'Accounts', sheetId: 0, gridProperties: { rowCount: 1000 } } }],
        };
      writes++;
      values = JSON.parse(String(opts.body)).requests[1].updateCells.rows.map((r: any) =>
        r.values.map((v: any) => v.userEnteredValue.stringValue),
      );
    },
  } as unknown as AccountantGoogle;
  const company = { slug: 'example', groupId: 'group', reportTemplateUrl: 'local:sample' } as AccountantCompany;
  const run = (expected?: string) =>
    chartSheet(google, 'a', company, 'folder', chart, 'test', () => [company], expected);
  assert.equal(await run(), 'directory');
  assert.deepEqual(values, directoryRows(chart, 'test'));
  await run('directory');
  values[1][0] = 'manually changed';
  await assert.rejects(run('directory'), /differs/);
  company.reportTemplateUrl = 'https://docs.google.com/spreadsheets/d/directory/edit';
  await assert.rejects(run(), /read-only/);
  assert.equal(writes, 1);
});
