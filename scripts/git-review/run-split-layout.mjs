#!/usr/bin/env bun
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-git-review-split-'));
const chrome = process.env.CORTEX_TEST_CHROME || [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/chromium',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
].find(fs.existsSync);
assert(chrome, 'Set CORTEX_TEST_CHROME to a Chromium executable.');

let browser;
let server;
try {
  const build = await Bun.build({
    entrypoints: ['scripts/git-review/renderer-harness.tsx'],
    outdir: scratch,
    target: 'browser',
    format: 'esm',
    minify: true,
    define: { 'process.env.NODE_ENV': '"production"' },
  });
  assert.equal(build.success, true, build.logs.map(String).join('\n'));
  const js = build.outputs.find((output) => output.path.endsWith('.js'));
  assert(js, 'Split layout renderer bundle was not emitted.');
  const css = fs.readFileSync('app/globals.css', 'utf8')
    .replace(/^@import\s+['"]@xterm\/xterm\/css\/xterm\.css['"];?\s*/m, '');
  fs.writeFileSync(path.join(scratch, 'globals.css'), css);
  fs.writeFileSync(
    path.join(scratch, 'index.html'),
    `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/globals.css"><body><div id="root"></div><script type="module" src="/${path.basename(js.path)}"></script>`,
  );
  server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(request) {
      const pathname = new URL(request.url).pathname;
      if (pathname === '/') return new Response(Bun.file(path.join(scratch, 'index.html')));
      if (pathname === '/favicon.ico') return new Response(null, { status: 204 });
      const file = path.join(scratch, path.basename(pathname));
      return fs.existsSync(file) ? new Response(Bun.file(file)) : new Response('Not found', { status: 404 });
    },
  });

  browser = await chromium.launch({ executablePath: chrome, headless: true });
  const page = await browser.newPage({ viewport: { width: 1400, height: 800 } });
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.goto(server.url.href);
  await page.waitForFunction(() => Boolean(window.gitReviewSplitHarness));

  const results = [];
  for (const width of [1000, 700, 520, 360]) {
    await page.evaluate((nextWidth) => window.gitReviewSplitHarness.render(nextWidth), width);
    await page.waitForFunction((nextWidth) => {
      const panel = document.querySelector('[data-testid="review-panel"]');
      return panel && Math.abs(panel.getBoundingClientRect().width - nextWidth) <= 1;
    }, width);
    const result = await page.evaluate(() => window.gitReviewSplitHarness.snapshot());
    assert.ok(result.reviewScrollWidth <= result.reviewClientWidth + 1,
      `Split review overflowed at ${width}px: ${result.reviewScrollWidth} > ${result.reviewClientWidth}`);
    assert.ok(result.splitScrollWidth <= result.splitClientWidth + 1,
      `Split table overflowed at ${width}px: ${result.splitScrollWidth} > ${result.splitClientWidth}`);
    assert.deepEqual(result.header, ['Before', 'After'], `Split headers missing at ${width}px`);
    assert.deepEqual(result.metaChildCounts, [1, 1], `Meta/hunk produced a phantom cell at ${width}px`);
    assert.deepEqual(result.missingTexts, [], `Split lost source text at ${width}px`);
    assert.equal(result.longTokenExact, true, `Long token changed at ${width}px`);
    assert.equal(result.closeButtonWithinPanel, true, `Close button escaped the review panel at ${width}px`);
    assert.equal(result.pairedRows[0].before, '-\tconst removedAlpha = true;  ');
    assert.equal(result.pairedRows[0].after, '+\tconst replacement = true;');
    assert.equal(result.pairedRows[1].before, '-\tconst removedBeta = true;');
    assert.equal(result.pairedRows[1].after, await page.evaluate(() => window.gitReviewSplitHarness.longToken));
    assert.equal(result.pairedRows[2].before, '-\tconst removedGamma = true;');
    assert.equal(result.pairedRows[2].after, ' ');
    for (const row of result.pairedRows.filter((item) => item.sameTop)) {
      assert.ok(Math.abs(row.beforeHeight - row.afterHeight) <= 1,
        `Side-by-side cell heights drifted at ${width}px`);
    }
    if (width >= 700) assert.equal(result.pairedRows[0].sameTop, true, `Wide pair stacked at ${width}px`);
    if (width === 360) assert.equal(result.pairedRows[0].sameTop, false, 'Narrow pair did not stack');
    results.push({
      panelWidth: result.panelWidth,
      reviewWidth: `${result.reviewClientWidth}/${result.reviewScrollWidth}`,
      splitWidth: `${result.splitClientWidth}/${result.splitScrollWidth}`,
      layout: result.pairedRows[0].sameTop ? 'side-by-side' : 'stacked',
    });
  }
  assert.deepEqual(pageErrors, []);
  console.log(JSON.stringify({ ok: true, results }));
} finally {
  await browser?.close();
  server?.stop(true);
  fs.rmSync(scratch, { recursive: true, force: true });
}
