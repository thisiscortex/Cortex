// @ts-expect-error Bun supplies test types in the test runner.
import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { Workbook } from 'exceljs';
import { compile, render, type Invoice } from './skill';
import { csv, deliver, receiptLayout } from './output';
import { example, simple } from './example.fixture';
import { isolate } from './isolate';
import { learn, readUpload } from './source';
import {
  accountantDriveKey,
  GOOGLE_DRIVE_FOLDER,
  GOOGLE_DRIVE_SHEET,
  type AccountantGoogle,
} from '../accountant-google-api';
import type { Book } from './store';

const layout = {
  header: ['Room', 'Units', 'Hours'],
  rows: [
    ['A', 4, 1],
    ['B', 10, 2.5],
  ],
  styles: [],
};
const input = { status: 'recorded' } as Invoice;
const posting = { pattern: 0, input: { room: 'West', units: 7 } };
test('unseen schema, generated validation and round trips', async () => {
  const skill = await compile(layout, example);
  assert.deepEqual(skill.tests, { attempt: 1, positive: 1, negative: 1, replayed: 2 });
  assert.deepEqual(await render(skill, input, { ...posting, version: skill.version }, 99), [['West', 7, 1.75]]);
  await assert.rejects(render(skill, input, { version: skill.version, pattern: 0, input: {} }, 2));
  assert.deepEqual(
    await render(skill, { ...input, status: 'needs_review' }, { ...posting, version: skill.version }, 2),
    [['West', 7, 1.75]],
  );
  await assert.rejects(compile({ ...layout, rows: [['B', 10, 8]] }, example), /Replay at source row/);
  await assert.rejects(compile(layout, { ...example, validate: 'return true' }), /empty blocks/);
  await assert.rejects(compile(layout, { ...example, build: 'return [["=formula",7,1.75]]' }), /safe scalar/);
});
test('repair gets actual failure and never accepts three bad drafts', async () => {
  const bad = { ...example, build: 'return [["North",7,11]]' };
  const skill = await learn(layout, undefined, async (_layout, _provider, repair) => {
    if (!repair) return bad;
    assert.match(repair.failure, /Scenario/);
    assert.equal(repair.program, bad);
    return example;
  });
  assert.equal(skill.tests.attempt, 2);
  let calls = 0;
  await assert.rejects(
    learn(layout, undefined, async () => {
      calls++;
      return bad;
    }),
    /three attempts/,
  );
  assert.equal(calls, 3);
});
test('isolation denies Node capabilities, bounds runaway code and resets globals', async () => {
  const run = await isolate({
    ...example,
    build: 'return [typeof process,typeof require,typeof fetch,typeof Bun,globalThis.flag??0,globalThis.flag=1]',
  });
  for (let i = 0; i < 2; i++)
    assert.deepEqual(run('build', {}, 1, 0), ['undefined', 'undefined', 'undefined', 'undefined', 0, 1]);
  const loop = await isolate({ ...example, build: 'while(true){}' });
  assert.throws(() => loop('build', {}, 1, 0), /interrupt/i);
});
test('CSV keeps BOM, delimiter, quoting and CRLF, rejects injected formulas', async () => {
  const layout = await readUpload(Buffer.from('\uFEFF"Vendor";"Amount"\r\n"Demo";"12"\r\n'), 'demo.csv');
  const skill = await compile(layout, simple);
  assert.equal(
    csv(
      [
        skill.header,
        ...(await render(
          skill,
          input,
          { version: skill.version, pattern: 0, input: { vendor: 'Demo', amount: '87.55' } },
          1,
        )),
      ],
      skill,
    ),
    '\uFEFF"Vendor";"Amount"\r\n"Demo";"87.55"\r\n',
  );
  assert.throws(() => csv([['=1+1']], skill));
});
test('XLSX preserves formula roles and excludes sample transactions', async () => {
  const workbook = new Workbook();
  const sheet = workbook.addWorksheet('Demo');
  sheet.addRow(['Vendor', 'Amount', 'Double']);
  sheet.addRow(['Example only', 15, { formula: 'B2*2' }]);
  const skill = await compile(await readUpload(Buffer.from(await workbook.xlsx.writeBuffer()), 'sample.xlsx'), {
    ...example,
    build: 'if(!input.room)throw Error("missing");return [[input.room,input.units,null]]',
    validate: 'return rows.length===1&&rows[0][2]===null',
    scenarios: [{ ...example.scenarios[0], invalidJson: '{}', expectedJson: '[["North",7,null]]' }],
  });
  assert.deepEqual(await render(skill, input, { ...posting, version: skill.version }, 1), [['West', 7, null]]);
  assert.equal(skill.patterns[0].formats[0][2].formula, '=B2*2');
});
test('a stale target pointing to any tab of the source never issues a write', async () => {
  const skill = await compile(layout, example);
  const source = 'source-sheet';
  const book: Book = { entries: [], history: [], id: source };
  let calls = 0;
  const google = {
    drive: async () => {
      calls++;
      return {
        id: 'folder',
        mimeType: GOOGLE_DRIVE_FOLDER,
        appProperties: { cortexAccountant: accountantDriveKey('folder', 'account:a/company:b') },
      };
    },
  } as unknown as AccountantGoogle;
  await assert.rejects(
    deliver(
      google,
      'a',
      'b',
      'QA',
      'folder',
      book,
      skill,
      { v: { source: 'https://docs.google.com/spreadsheets/d/' + source + '/edit#gid=99', skill } },
      () => {},
    ),
    /read-only/,
  );
  assert.equal(calls, 1);
});
test('lost acknowledgements resume the same block, protect hand edits and reject moved reports', async () => {
  const skill = await compile(layout, example);
  const { createHash } = await import('node:crypto');
  const book: Book = { entries: [], history: [], id: 'separate', csvId: 'csv' };
  const pending = {
    file: 'test.pdf',
    receiptUrl: 'https://drive.google.com/file/d/test_pdf/view',
    serial: 1,
    hash: 'a',
    invoice: 'A',
    business: 'invoice',
    pattern: 0,
    lines: await render(skill, input, { ...posting, version: skill.version }, 1),
    version: 'v',
  };
  book.pending = pending;
  let values: unknown[][] = [],
    sheetWrites = 0,
    csvWrites = 0,
    body = '',
    parent = 'folder';
  const google = {
    async drive(route: string) {
      const id = route.split('?')[0].split('/').pop();
      const folder = id === 'folder';
      const key = folder
        ? accountantDriveKey('folder', 'account:a/company:b')
        : accountantDriveKey('template-output', 'a', 'b', id === 'csv' ? 'csvId' : 'id');
      return {
        id,
        appProperties: { cortexAccountant: key },
        parents: [parent],
        mimeType: folder ? GOOGLE_DRIVE_FOLDER : id === 'csv' ? 'text/csv' : GOOGLE_DRIVE_SHEET,
        md5Checksum: createHash('md5').update(body).digest('hex'),
      };
    },
    async sheets(route: string, init?: RequestInit) {
      assert.ok(route.startsWith('/spreadsheets/separate'));
      if (route.includes('/values/')) return { values };
      if (!init)
        return {
          spreadsheetId: 'separate',
          sheets: [
            { properties: { sheetId: 0, title: 'Book', gridProperties: { rowCount: 1000, columnCount: 26 } } },
          ],
        };
      const update = JSON.parse(String(init.body)).requests.at(-1).updateCells;
      values = update.rows.map((r: { values: { userEnteredValue?: object }[] }) =>
        r.values.map((c) => Object.values(c.userEnteredValue || {})[0] ?? ''),
      );
      sheetWrites++;
      throw Error('lost sheet acknowledgement');
    },
    async driveUpload(_route: string, init: RequestInit) {
      body = String(init.body);
      csvWrites++;
      throw Error('lost CSV acknowledgement');
    },
  } as unknown as AccountantGoogle;
  const run = () =>
    deliver(google, 'a', 'b', 'QA', 'folder', book, skill, { v: { skill, source: 'local:test' } }, () => {});
  await assert.rejects(run(), /lost sheet/);
  await assert.rejects(run(), /lost CSV/);
  await run();
  assert.deepEqual([sheetWrites, csvWrites, book.entries.length, book.history.length], [1, 1, 1, 0]);
  assert.equal(body.split('\r\n').length, 3);
  assert.equal(values[0].at(-1), 'receipt_url');
  assert.equal(values[1].at(-1), pending.receiptUrl);
  assert.ok(body.includes(pending.receiptUrl));
  book.pending = { ...pending, serial: 2, file: 'new.pdf' };
  values[1][0] = 'Changed manually';
  await assert.rejects(run(), /changed outside/);
  parent = 'moved';
  await assert.rejects(run(), /moved/);
  assert.deepEqual([sheetWrites, csvWrites], [1, 1]);
});

test('Drive links are host-owned and repeat across split lines without modifying learned rows', async () => {
  const skill = await compile(layout, example);
  const url = 'https://drive.google.com/file/d/test_image/view';
  const row = ['A', 4, 1];
  const out = receiptLayout(skill);
  assert.deepEqual(out.header, [...skill.header, 'receipt_url']);
  assert.deepEqual(out.linked(row, url), ['A', 4, 1, url]);
  assert.deepEqual(out.linked(['B', 8, 2], url), ['B', 8, 2, url]);
  assert.deepEqual(row, ['A', 4, 1]);
  const existing = receiptLayout({ ...skill, header: ['A', 'Receipt_URL', 'B'] });
  assert.equal(existing.header.length, 3);
  assert.deepEqual(existing.linked(row, url), ['A', url, 1]);
});

test('uncertain fields do not gate posting and incomplete rows stay safe', async () => {
  const skill = await compile(layout, example);
  const incomplete = {
    pattern: 0,
    input: {},
    version: skill.version,
    partialRows: [['West', null, '$serial']],
    uncertainFields: ['Units'],
  };
  assert.deepEqual(await render(skill, input, incomplete, 8), [['West', null, 8]]);
  const chart = { account: 0, counter: -1, side: -1, markers: [], entries: [['West', 'sales', '', 1]] };
  await assert.rejects(
    render({ ...skill, chart: chart as never }, input, { ...incomplete, partialRows: [[null, null, '$serial']] }, 8),
    /closest account code/,
  );
  for (const partialRows of [[['West']], [['=NOW()', null, 1]]])
    await assert.rejects(render(skill, input, { ...incomplete, partialRows }, 8), /safe scalar/);
  assert.deepEqual(
    await render(
      skill,
      { ...input, receiptUrl: 'https://drive.google.com/file/d/image/view' },
      { ...incomplete, partialRows: [[null, null, null]] },
      8,
    ),
    [[null, null, null]],
  );
});
