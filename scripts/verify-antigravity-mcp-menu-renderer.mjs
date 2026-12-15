import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'antigravity-mcp-renderer-'));
const chrome = process.env.CORTEX_TEST_CHROME || ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/chromium'].find(fs.existsSync);
assert.ok(chrome, 'Set CORTEX_TEST_CHROME to a Chromium executable');
let browser, server;
try {
  const build = await Bun.build({
    entrypoints: ['scripts/antigravity-mcp/renderer.tsx'],
    outdir: scratch, target: 'browser', format: 'esm',
    // This standalone browser fixture runs without Next's public env injection.
    banner: 'globalThis.process ??= {env: {NODE_ENV: "development", NEXT_PUBLIC_APP_PRODUCT_ID: "cortex"}};',
    define: { 'process.env.NEXT_PUBLIC_API_URL': '""' },
  });
  assert.ok(build.success, build.logs.map(String).join('\n'));
  const css = build.outputs.find((output) => output.path.endsWith('.css'));
  fs.writeFileSync(path.join(scratch, 'globals.css'), fs.readFileSync('app/globals.css', 'utf8').replace(/^@import\s+['"]@xterm\/xterm\/css\/xterm\.css['"];?\s*/m, ''));
  server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch(req) {
    const pathname = new URL(req.url).pathname;
    if (pathname === '/') return new Response(`<!doctype html><html><head><link rel="stylesheet" href="/globals.css">${css ? `<link rel="stylesheet" href="/${path.basename(css.path)}">` : ''}</head><body><div id="fixture" style="height:100vh"></div><script type="module" src="/renderer.js"></script></body></html>`, { headers: { 'Content-Type': 'text/html' } });
    return new Response(Bun.file(path.join(scratch, path.basename(pathname))));
  } });
  browser = await chromium.launch({ executablePath: chrome, headless: true });
  const page = await browser.newPage({ viewport: { width: 1100, height: 800 }, reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', (error) => { errors.push(error.message); console.error(error.message); });
  let catalogFailure = false;
  let agyRegistered = false;
  const userServer = { name: 'user-fixture', description: 'User server', path: '/fixture/user-fixture', command: '/usr/bin/node', args: ['server.mjs'], envKeys: [], registrations: [
    { provider: 'claude', status: 'registered' }, { provider: 'codex', status: 'registered' },
    { provider: 'gemini', status: 'not_registered' }, { provider: 'antigravity', status: 'not_registered' },
  ] };
  let catalogReads = 0;
  const catalogEntries = [
    { id: 'configured-fixture', title: 'Cloud Audit Manager (us-central1)', description: 'Audit projects in us-central1.', installed: true },
    { id: 'windsor', title: 'Windsor.ai', description: 'Marketing analytics across connectors.', installed: false, link: 'https://windsor.ai/documentation/windsor-mcp/' },
  ];
  await page.route('**/api/**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/user-mcps') {
      if (route.request().method() === 'POST') {
        assert.deepEqual(route.request().postDataJSON(), { name: 'user-fixture', provider: 'antigravity', env: {} });
        agyRegistered = true;
      }
      return route.fulfill({ json: { servers: [{ ...userServer, registrations: userServer.registrations.map((registration) => registration.provider === 'antigravity' && agyRegistered ? { ...registration, status: 'registered' } : registration) }] } });
    }
    if (url.pathname === '/api/mcp/antigravity/catalog') {
      assert.equal(route.request().method(), 'GET', 'browsing never mutates native config');
      catalogReads++;
      return route.fulfill(catalogFailure ? { status: 503, json: { code: 'desktop_unavailable' } } : { json: { entries: catalogEntries.filter((entry) => entry.title.toLowerCase().includes((url.searchParams.get('q') || '').toLowerCase())) } });
    }
    return route.fulfill({ json: route.request().url().includes('/api/mcp?')
    ? { provider: 'antigravity', servers: [{ name: 'configured-fixture', status: 'unknown' }] }
    : { servers: [], skills: [] } });
  });
  await page.goto(`http://127.0.0.1:${server.port}`);
  await page.waitForFunction(() => window.mcpMenuHarness, undefined, { timeout: 10000 });
  const textarea = page.locator('textarea').first();
  await textarea.fill('/');
  await page.getByRole('option').filter({ hasText: /^\/mcpManage/ }).waitFor();
  await page.getByRole('option').filter({ hasText: '/mcp-creator' }).waitFor();
  assert.equal(await page.getByRole('option').filter({ hasText: '/plugin' }).count(), 0);
  await page.getByRole('option').filter({ hasText: /^\/mcpManage/ }).click();
  await page.getByRole('dialog').waitFor();
  await page.getByText('Cloud Audit Manager (us-central1)', { exact: true }).waitFor();
  await page.getByText('Installed', { exact: true }).waitFor();
  const search = page.getByRole('searchbox');
  await search.fill('windsor');
  await page.getByText('Windsor.ai', { exact: true }).waitFor();
  assert.equal(await page.getByText('Cloud Audit Manager (us-central1)', { exact: true }).count(), 0);
  assert.equal(await page.getByRole('link', { name: 'Setup' }).getAttribute('href'), catalogEntries[1].link);
  await search.fill('no-match');
  await page.getByText('No MCP servers found.', { exact: true }).waitFor();
  catalogFailure = true;
  await search.fill('');
  await page.getByRole('alert').filter({ hasText: 'Open Antigravity Desktop' }).waitFor();
  catalogFailure = false;
  const beforeRefresh = catalogReads;
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await page.getByText('Cloud Audit Manager (us-central1)', { exact: true }).waitFor();
  assert.ok(catalogReads > beforeRefresh, 'refresh reloads Store');
  await page.getByRole('button', { name: 'Configured servers', exact: true }).click();
  await page.getByText('configured-fixture', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.mcpMenuHarness.sent.length), 0, '/mcp never sent to model');
  await page.getByRole('tab', { name: 'My MCPs', exact: true }).click();
  await page.getByRole('button', { name: 'Create with AI', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Register with Antigravity (agy CLI)', exact: true }).click();
  assert.equal(await page.getByRole('button', { name: 'Register with Gemini CLI', exact: true }).count(), 0);
  await page.getByRole('button', { name: 'Register', exact: true }).click();
  await page.getByText('Antigravity (agy CLI): registered', { exact: true }).waitFor();
  assert.ok(agyRegistered);
  // Unrelated parent rerenders must keep the selected source tab.
  await page.evaluate(() => window.mcpMenuHarness.render());
  assert.equal(await page.getByRole('tab', { name: 'My MCPs', exact: true }).getAttribute('aria-selected'), 'true');
  await page.getByRole('button', { name: 'Create with AI', exact: true }).click();
  assert.deepEqual(await page.evaluate(() => window.mcpMenuHarness.sent), ['creator-start']);
  await textarea.fill('/mcp-creator');
  await page.getByRole('option').filter({ hasText: '/mcp-creator' }).click();
  assert.equal(await textarea.inputValue(), '/mcp-creator ');
  // The composer intentionally suppresses Enter for 500ms after accepting a suggestion.
  await page.waitForTimeout(550);
  await textarea.press('Enter');
  await page.waitForFunction(() => window.mcpMenuHarness.sent.includes('/mcp-creator'));

  for (const source of ['gemini', 'grok', 'kimi']) {
    await page.evaluate((source) => window.mcpMenuHarness.render(source), source);
    await textarea.fill('/');
    assert.equal(await page.getByRole('option').filter({ hasText: '/mcp' }).count(), 0, `${source} unchanged`);
  }
  for (const theme of ['dark', 'light']) for (const scale of [1, 1.08, 1.3]) {
    await page.setViewportSize({ width: 380, height: 800 });
    await page.evaluate(({theme, scale}) => { document.documentElement.classList.toggle('theme-light', theme === 'light'); document.documentElement.style.setProperty('--font-scale', String(scale)); window.mcpMenuHarness.render('antigravity', 'vi'); }, {theme, scale});
    await textarea.fill('/mcp');
    await page.getByRole('option').filter({ hasText: /^\/mcpQuản lý máy chủ MCP/ }).click();
    const dialog = page.getByRole('dialog');
    await dialog.waitFor();
    await page.getByText('Windsor.ai', { exact: true }).waitFor();
    const bounds = await dialog.boundingBox();
    assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 381, 'dialog fits narrow window');
    assert.ok(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth + 1), 'catalog has no horizontal overflow');
    await page.screenshot({ path: path.join(scratch, `${theme}.png`) });
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
  }
  assert.deepEqual(errors, []);
  console.log(`Antigravity MCP mounted composer/manager checks passed; screenshots: ${scratch}`);
} finally {
  await browser?.close();
  server?.stop(true);
}
