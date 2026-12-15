#!/usr/bin/env bun
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-turn-changes-'));
const chrome = process.env.CORTEX_TEST_CHROME || [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/chromium',
  'C:/Program Files/Google/Chrome/Application/msedge.exe',
].find(fs.existsSync);
assert(chrome, 'Set CORTEX_TEST_CHROME to a Chromium executable.');

const file = (id) => ({ path: `${id}.ts`, status: 'M', additions: 2, deletions: 1 });
const baseline = (id, promptExcerpt, minute, files = 1, state = 'done') => ({
  baselineId: id,
  turnId: `turn-${id}`,
  promptExcerpt,
  createdAt: `2026-10-27T10:${String(minute).padStart(2, '0')}:00.000Z`,
  finalizedAt: `2026-10-27T10:${String(minute).padStart(2, '0')}:03.000Z`,
  repoRoot: '/fixture/repo', branch: 'main', head: 'abc1234', state,
  summary: { files, additions: files * 2, deletions: files },
  files: files ? [file(id)] : [],
});

let phase = 'history';
let terminalState = 'done';
let undone = false;
let browser;
let server;
const requests = [];

function baselines() {
  if (phase === 'history') return [baseline('a', 'change A', 0)];
  if (phase === 'changed-zero-changed') return [
    baseline('c', 'change C', 2, 1, terminalState),
    baseline('b', 'inspect only', 1, 0),
    baseline('a', 'change A', 0),
  ];
  if (phase === 'active') return [
    { ...baseline('d', 'change D', 3), finalizedAt: undefined, state: 'running', files: undefined },
    baseline('a', 'change A', 0),
  ];
  if (phase === 'duplicates') return [
    baseline('second', 'same prompt', 5),
    baseline('first', 'same prompt', 0),
  ];
  if (phase === 'ambiguous') return [baseline('ambiguous', 'same prompt', 0)];
  if (phase === 'zero-only') return [baseline('zero', 'inspect only', 1, 0)];
  if (phase === 'other-session') return [baseline('other', 'change C', 2)];
  return [];
}

try {
  const build = await Bun.build({
    entrypoints: ['scripts/git-review/latest-turn-harness.tsx'],
    outdir: scratch,
    target: 'browser',
    format: 'esm',
    minify: true,
    define: { 'process.env.NODE_ENV': '"production"' },
    plugins: [{
      name: 'turn-changes-svg',
      setup(builder) {
        builder.onLoad({ filter: /\.svg$/ }, () => ({
          contents: "import React from 'react'; export default function Svg(props){return React.createElement('svg',props)}",
          loader: 'jsx',
        }));
      },
    }],
  });
  assert.equal(build.success, true, build.logs.map(String).join('\n'));
  const js = build.outputs.find((output) => output.path.endsWith('.js'));
  assert(js);
  const css = build.outputs.filter((output) => output.path.endsWith('.css'));
  fs.writeFileSync(path.join(scratch, 'globals.css'), fs.readFileSync('app/globals.css', 'utf8')
    .replace(/^@import\s+['"]@xterm\/xterm\/css\/xterm\.css['"];?\s*/m, ''));
  const links = ['/globals.css', ...css.map((output) => `/${path.basename(output.path)}`)]
    .map((href) => `<link rel="stylesheet" href="${href}">`).join('');
  fs.writeFileSync(path.join(scratch, 'index.html'),
    `<!doctype html><meta charset="utf-8">${links}<body><div id="root"></div><script>window.process={env:{NODE_ENV:'production'}}</script><script type="module" src="/${path.basename(js.path)}"></script>`);

  server = Bun.serve({
    hostname: '127.0.0.1',
    port: 32000 + (process.pid % 20000),
    async fetch(request) {
      const url = new URL(request.url);
      if (url.pathname === '/fixture-state') {
        phase = url.searchParams.get('phase') || phase;
        terminalState = url.searchParams.get('state') || terminalState;
        undone = url.searchParams.get('undone') === '1';
        return new Response(null, { status: 204 });
      }
      if (url.pathname === '/fixture-undo') {
        undone = true;
        return Response.json({ ok: true });
      }
      if (url.pathname === '/api/cli-updates') return Response.json({ busy: false, engines: [] });
      if (url.pathname.endsWith('/subagents')) return Response.json({ subagents: [] });
      if (url.pathname.endsWith('/background-tasks')) return Response.json({ tasks: [] });
      if (url.pathname.endsWith('/external-runtime')) return Response.json({ available: false, runtime: null });
      if (url.pathname.startsWith('/api/git/session/')) {
        requests.push(`${url.pathname}${url.search}`);
        assert.equal(url.searchParams.get('historyFiles'), '1', 'hydration did not request batch file metadata');
        const offset = Number(url.searchParams.get('historyOffset') || 0);
        const rows = baselines();
        const pageSize = phase === 'changed-zero-changed' ? 2 : 100;
        const page = rows.slice(offset, offset + pageSize);
        return Response.json({
          cwd: '/fixture/repo', repoRoot: '/fixture/repo', branch: 'main', branches: [], head: 'abc1234',
          summary: { files: 0, additions: 0, deletions: 0 }, files: [], diff: '',
          turnBaselines: page.map((item) => undone && item.baselineId === 'c'
            ? { ...item, undoneAt: '2026-10-27T10:04:00.000Z' }
            : item),
          turnBaselinesOffset: offset,
          turnBaselinesHasMore: offset + page.length < rows.length,
        });
      }
      if (url.pathname === '/') return new Response(Bun.file(path.join(scratch, 'index.html')));
      if (url.pathname === '/favicon.ico') return new Response(null, { status: 204 });
      const asset = path.join(scratch, path.basename(url.pathname));
      return fs.existsSync(asset) ? new Response(Bun.file(asset)) : new Response('Not found', { status: 404 });
    },
  });

  browser = await chromium.launch({ executablePath: chrome, headless: true });
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.goto(server.url.href);
  await page.waitForFunction(() => !!window.turnChangesHarness);
  const render = (options) => page.evaluate((value) => window.turnChangesHarness.render(value), options);
  const snapshot = () => page.evaluate(() => window.turnChangesHarness.snapshot());
  const setPhase = async (next, state = 'done', isUndone = false) => {
    await fetch(new URL(`/fixture-state?phase=${next}&state=${state}&undone=${isUndone ? '1' : '0'}`, server.url));
  };
  const waitForCards = async (ids) => {
    try {
      await page.waitForFunction((expected) => {
        const actual = window.turnChangesHarness.snapshot().allBaselineIds.slice().sort();
        return JSON.stringify(actual) === JSON.stringify(expected.slice().sort());
      }, ids, { timeout: 20_000 });
    } catch (error) {
      throw new Error(`Timed out waiting for cards ${JSON.stringify(ids)}; snapshot=${JSON.stringify(await snapshot())}`, { cause: error });
    }
  };

  assert.equal((await snapshot()).standaloneCount, 0);
  assert.equal(requests.length, 0, 'loading transcript fetched turn changes');

  await render({ loading: false, messagesNull: false, scenario: 'deleted-file' });
  const deletedFile = page.locator('[data-change-baseline-id="deleted"] [data-change-action="file:D:removed.ts"]');
  await deletedFile.click({ button: 'right' });
  assert.equal((await snapshot()).fileMenuOpen, false, 'deleted path offered a file preview menu');
  await deletedFile.click();
  await page.locator('.change-review-panel .diff-review').getByText('deleted content').waitFor();
  assert.deepEqual(await page.evaluate(() => window.turnChangesHarness.actions.review.splice(0)), ['deleted:removed.ts']);
  assert.deepEqual((await snapshot()).fileViewerTarget, null, 'deleted file opened the local viewer');
  console.log('Deleted-file card opens its captured diff.');

  await render({ loading: false, messagesNull: false, scenario: 'history' });
  await waitForCards(['a']);
  let view = await snapshot();
  assert.equal(view.standaloneCount, 0, 'global Last turn card still rendered');
  assert.deepEqual(view.turns.map((turn) => turn.cards), [['a']], 'changed card was not attached to turn A');

  await setPhase('changed-zero-changed');
  await render({ scenario: 'changed-zero-changed', conversationEpoch: 2 });
  await waitForCards(['a', 'c']);
  view = await snapshot();
  assert.deepEqual(view.turns.map((turn) => turn.cards), [['a'], [], ['c']], 'changed/zero/changed ownership is wrong');
  assert.equal(view.allBaselineIds.includes('b'), false, 'zero-change turn rendered a card');

  const changedFile = page.locator('[data-change-baseline-id="c"] [data-change-action="file:M:c.ts"]');
  await changedFile.click({ button: 'right' });
  await page.locator('[role="menu"][aria-label="File actions"]').waitFor();
  assert.equal((await snapshot()).fileMenuOpen, true, 'right-click did not open file actions');
  assert.deepEqual((await snapshot()).fileViewerTarget, null, 'right-click opened preview before user selected it');
  assert.deepEqual(await page.evaluate(() => window.turnChangesHarness.actions.review), [], 'right-click triggered Git Review');
  await page.getByRole('menuitem', { name: 'Preview' }).click();
  await page.waitForFunction(() => !!window.turnChangesHarness.snapshot().fileViewerTarget);
  assert.deepEqual((await snapshot()).fileViewerTarget, {
    path: '/fixture/repo/c.ts',
    projectRoot: '/fixture/repo',
    exactPath: true,
  }, 'Preview resolved the wrong project file');
  await page.keyboard.press('Escape');

  await changedFile.focus();
  await page.keyboard.press('Shift+F10');
  await page.locator('[role="menu"][aria-label="File actions"]').waitFor();
  assert.equal(await page.locator('[role="menu"] [role="menuitem"]').first().evaluate((node) => node === document.activeElement), true,
    'keyboard file menu did not focus its first action');
  await page.keyboard.press('Escape');
  assert.equal(await changedFile.evaluate((node) => node === document.activeElement), true, 'closing file menu did not restore row focus');
  await changedFile.click();
  try {
    await page.waitForFunction(
      () => window.turnChangesHarness.snapshot().fileViewerTarget?.path === '/fixture/repo/c.ts',
      undefined,
      { timeout: 20_000 },
    );
  } catch (error) {
    throw new Error(`File click did not open preview; snapshot=${JSON.stringify(await snapshot())}`, { cause: error });
  }
  assert.deepEqual((await snapshot()).fileViewerTarget, {
    path: '/fixture/repo/c.ts',
    projectRoot: '/fixture/repo',
    exactPath: true,
  }, 'left-click preview resolved the wrong project file');
  assert.deepEqual(await page.evaluate(() => window.turnChangesHarness.actions.review), [], 'left-click opened Git Review');
  await page.getByRole('button', { name: 'Close file viewer' }).click();
  try {
    await page.waitForFunction(
      () => window.turnChangesHarness.snapshot().fileViewerTarget === null,
      undefined,
      { timeout: 20_000 },
    );
  } catch (error) {
    throw new Error(`File preview did not close; snapshot=${JSON.stringify(await snapshot())}`, { cause: error });
  }
  await page.locator('[data-change-baseline-id="c"] [data-change-action="review"]').click();
  assert.deepEqual(await page.evaluate(() => window.turnChangesHarness.actions.review), ['c'], 'Review did not open Git Review');
  assert.deepEqual((await snapshot()).fileViewerTarget, null, 'Review opened File Preview');

  for (const state of ['done', 'stopped', 'error']) {
    await setPhase('changed-zero-changed', state);
    await render({ scenario: 'changed-zero-changed', conversationEpoch: view.turns.length + state.length });
    await waitForCards(['a', 'c']);
    const expected = state === 'done' ? 'Edited 1 file' : state === 'stopped'
      ? 'Stopped after editing 1 file' : 'Failed after editing 1 file';
    await page.waitForFunction((title) => window.turnChangesHarness.snapshot().titles.includes(title), expected);
  }

  await setPhase('changed-zero-changed');
  await render({ scenario: 'changed-zero-changed', conversationEpoch: 19 });
  await waitForCards(['a', 'c']);
  const closeChanges = page.locator('[data-change-baseline-id="c"] [data-change-action="close"]');
  assert.equal(await closeChanges.getAttribute('aria-label'), 'Close', 'close action has no accessible name');
  await closeChanges.click();
  await waitForCards(['a']);
  view = await snapshot();
  assert.equal(view.turns[2].text.includes('C done'), true, 'closing changes removed the assistant answer');
  assert.deepEqual(view.turns.map((turn) => turn.cards), [['a'], [], []], 'closing changes removed the wrong card');
  assert.deepEqual(await page.evaluate(() => window.turnChangesHarness.actions), { review: ['c'], undo: [] },
    'closing changes triggered another card action');
  assert.deepEqual(view.fileViewerTarget, null, 'closing changes opened File Preview');
  await render({ scenario: 'changed-zero-changed' });
  await waitForCards(['a']);
  assert.deepEqual((await snapshot()).turns.map((turn) => turn.cards), [['a'], [], []],
    'closed changes returned during a same-baseline parent render');

  await setPhase('active');
  await render({ scenario: 'active', tail: true, sessionWorking: true, conversationEpoch: 20 });
  await waitForCards(['a', 'd']);
  view = await snapshot();
  assert.deepEqual(view.turns[0].cards, ['a'], 'historical card disappeared during active turn');
  assert.deepEqual(view.tailBaselineIds, ['d'], 'live turn card did not stay in active tail');
  assert.ok(view.undoDisabled.every((entry) => entry.disabled), 'Undo remained enabled during active turn');

  await setPhase('duplicates');
  await render({ scenario: 'duplicates', tail: false, sessionWorking: false, conversationEpoch: 21 });
  await waitForCards(['first', 'second']);
  view = await snapshot();
  assert.deepEqual(view.turns.map((turn) => turn.cards), [['first'], ['second']], 'duplicate prompts were cross-wired');

  await setPhase('ambiguous');
  await render({ scenario: 'ambiguous', conversationEpoch: 22 });
  await waitForCards([]);
  assert.deepEqual((await snapshot()).turns.map((turn) => turn.cards), [[], []], 'ambiguous baseline was guessed onto a turn');

  await setPhase('zero-only');
  await render({ scenario: 'zero-only', conversationEpoch: 23 });
  await waitForCards([]);
  view = await snapshot();
  assert.equal(view.assistantRowCount, 0, 'zero-only summary left an empty assistant row');
  assert.equal(view.activeTailCount, 0);

  await setPhase('changed-zero-changed', 'done');
  await render({ scenario: 'changed-zero-changed', conversationEpoch: 24 });
  await waitForCards(['a', 'c']);
  await page.locator('[data-change-baseline-id="c"] [data-change-action="undo"]').click();
  await page.waitForFunction(() => window.turnChangesHarness.snapshot().undone.includes('c'));
  assert.deepEqual((await snapshot()).undone, ['c'], 'Undo marked the wrong turn');

  for (const fontScale of [1, 1.08, 1.3]) {
    for (const width of [1000, 520, 360, 320]) {
      await page.setViewportSize({ width, height: 800 });
      await render({ scenario: 'changed-zero-changed', fontScale });
      await waitForCards(['a', 'c']);
      view = await snapshot();
      assert.ok(view.scrollWidth <= view.clientWidth + 1,
        `turn cards overflowed at ${width}px/${fontScale}x: ${view.scrollWidth} > ${view.clientWidth}`);
    }
  }

  await page.reload();
  await page.waitForFunction(() => !!window.turnChangesHarness);
  await render({ loading: false, messagesNull: false, scenario: 'changed-zero-changed', conversationEpoch: 25 });
  await waitForCards(['a', 'c']);
  assert.deepEqual((await snapshot()).turns.map((turn) => turn.cards), [['a'], [], ['c']], 'reload lost turn ownership');

  assert.ok(requests.some((entry) => entry.includes('historyFiles=1')));
  assert.deepEqual(pageErrors, []);
  console.log(JSON.stringify({ ok: true, requests: requests.length, contract: 'per-turn-changes' }));
} finally {
  await browser?.close();
  server?.stop(true);
  fs.rmSync(scratch, { recursive: true, force: true });
}
