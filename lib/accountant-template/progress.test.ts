// @ts-expect-error Bun supplies test types in the test runner.
import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { progressMime, readTemplateResult, withTemplateProgress, type TemplateProgress } from './progress';
import { learn } from './source';
import { example } from './example.fixture';

const request = () =>
  new Request('http://localhost/api/accountant/template', { headers: { Accept: progressMime } });
test('the first status reaches the client before the provider resolves', async () => {
  let release!: () => void;
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  const response = await withTemplateProgress(request(), async (report) => {
    report({ stage: 'reading' });
    await hold;
    return Response.json({ ok: true });
  });
  const observed: TemplateProgress[] = [];
  const done = readTemplateResult(response, (event) => {
    observed.push(event);
    release();
  });
  assert.deepEqual(await done, { ok: true });
  assert.deepEqual(observed, [{ stage: 'reading' }]);
});
test('repair, verification and replay events reflect actual counts, with no cell values in progress', async () => {
  const observed: TemplateProgress[] = [];
  const response = await withTemplateProgress(request(), async (report) => {
    const skill = await learn(
      {
        header: ['Room', 'Units', 'Hours'],
        rows: [
          ['Private customer', 4, 1],
          ['B', 10, 2.5],
        ],
        styles: [],
      },
      undefined,
      async (_layout, _provider, repair) => (repair ? example : { ...example, build: 'return []' }),
      report,
    );
    return Response.json(skill.tests);
  });
  const tests = await readTemplateResult(response, (event) => observed.push(event));
  assert.equal(tests.attempt, 2);
  assert.deepEqual(
    observed.map((e) => e.stage),
    ['writing', 'testing', 'repairing', 'testing', 'replaying', 'replaying'],
  );
  assert.equal(observed[2].attempt, 2);
  assert.deepEqual(
    observed.slice(-2).map((e) => [e.completed, e.total]),
    [
      [1, 2],
      [2, 2],
    ],
  );
  assert.ok(!JSON.stringify(observed).includes('Private customer'));
});
test('preserve JSON status, surface streamed errors and detect truncated results', async () => {
  const fail = async () => Response.json({ error: 'Choose a template.' }, { status: 400 });
  const plain = await withTemplateProgress(new Request('http://localhost'), fail);
  assert.equal(plain.status, 400);
  assert.deepEqual(await readTemplateResult(plain, () => {}), { error: 'Choose a template.' });
  const stream = await withTemplateProgress(request(), fail);
  await assert.rejects(
    readTemplateResult(stream, () => {}),
    /Choose a template/,
  );
  await assert.rejects(
    readTemplateResult(
      new Response('{"progress":{"stage":"writing"}}\n', { headers: { 'Content-Type': progressMime } }),
      () => {},
    ),
    /interrupted/,
  );
});
test('parse split UTF-8 and multiple lines in a single frame', async () => {
  const bytes = new TextEncoder().encode(
    '{"progress":{"stage":"reading"}}\n{"progress":{"stage":"cached"}}\n{"status":200,"result":{"name":"Thụy Sĩ"}}\n',
  );
  const response = new Response(
    new ReadableStream({
      start(c) {
        const pos = bytes.findIndex((n) => n > 127) + 1;
        c.enqueue(bytes.slice(0, pos));
        c.enqueue(bytes.slice(pos));
        c.close();
      },
    }),
    { headers: { 'Content-Type': progressMime } },
  );
  const events: string[] = [];
  assert.deepEqual(await readTemplateResult(response, (p) => events.push(p.stage)), { name: 'Thụy Sĩ' });
  assert.deepEqual(events, ['reading', 'cached']);
});
