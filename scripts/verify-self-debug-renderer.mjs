import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright-core';
import { findBrowserExecutable } from './lib/verification-platform.mjs';

const root = process.cwd();
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-self-debug-ui-'));
const buildScript = path.join(scratch, 'build.ts');
const fixture = { captureMode: 'normal', captures: [], mode: 'done', posts: [], gets: 0, interrupts: 0,
  selfFixMode: null, recoveryArmed: false, catalogRefreshes: 0, recoveryReads: 0 };
let server, browser;
try {
  fs.writeFileSync(buildScript, `
  const result = await Bun.build({entrypoints:[${JSON.stringify(path.join(root, 'scripts/self-debug/renderer.tsx'))}],
    outdir:${JSON.stringify(scratch)},naming:'fixture.js',target:'browser',minify:true,
    define:{'process.env.NODE_ENV':'"production"','process.env.NEXT_PUBLIC_API_URL':'""','process.platform':'"darwin"','process.env':'{}'},
    plugins:[{name:'isolated-error-panel',setup(build){
      build.onResolve({filter:/file-preview\\/useFilePreviewChips$/},()=>({path:'chips',namespace:'fixture'}));
      build.onResolve({filter:/^\\.\\/format$/},args=>args.importer.endsWith('FixableErrorBlock.tsx')?({path:'format',namespace:'fixture'}):undefined);
      build.onLoad({filter:/.*/,namespace:'fixture'},args=>({loader:'js',contents:args.path==='chips'?'export function useFilePreviewChips() {}':'export function formatText(text) { return text; }'}));
    }}]}); if(!result.success){console.error(result.logs);process.exit(1);}
  `);
  execFileSync('bun', [buildScript], { cwd: root, stdio: 'inherit' });
  server = http.createServer(async (req, res) => {
    const json = (data, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };
    if (req.url.startsWith('/api/feature-fixture')) {
      const query = new URL(req.url, 'http://127.0.0.1').searchParams;
      const feature = query.get('feature');
      res.setHeader('x-cortex-feature-incident', '00000000-0000-4000-8000-000000000903');
      res.setHeader('x-cortex-feature-target', JSON.stringify(feature === 'app-install' ? { feature, appId: 'fixture-app' } : { feature, pageId: 'fixture-tab', epoch: 7 }));
      return json({ error: query.get('docker') === 'stopped' ? 'Docker is installed but not running. Start Docker Desktop, wait for it to finish starting, then try again.' : query.has('docker') ? 'Docker is not installed' : 'Fixture action timed out.' }, 504);
    }
    if (req.url.startsWith('/api/error-fix/incident')) {
      const query = new URL(req.url, 'http://127.0.0.1').searchParams;
      fixture.captures.push(Object.fromEntries(query));
      if (fixture.captureMode === 'offline') return json({ error: 'offline' }, 503);
      if (fixture.captureMode === 'expired' && query.has('incidentId')) return json({ error: 'expired' }, 409);
      return json({ incident: { version: 2, incidentId: crypto.randomUUID(), capturedAt: Date.now(),
        target: query.get('feature') === 'app-install' ? { feature: 'app-install', appId: query.get('appId') } : { feature: 'browser-use', pageId: query.get('pageId'), epoch: Number(query.get('epoch')) } } });
    }
    if (req.url === '/api/appstore/postiz-docker' && req.method === 'POST') { fixture.dockerLaunches = (fixture.dockerLaunches || 0) + 1; return json({ ok: true }); }
    if (req.url === '/api/appstore/postiz-docker?probe=1') return json({ dockerReady: true, dockerError: null });
    if (req.url === '/api/appstore/postiz-docker') return json({ autoInstallAvailable: false, supported: false, provider: null });
    if (req.url.startsWith('/api/session-catalog')) {
      fixture.catalogRefreshes++;
      if (fixture.selfFixMode === 'stop') await new Promise(resolve => setTimeout(resolve, 500));
      fixture.recoveryArmed = true;
      return json({ rows: [], coverage: { complete: true } });
    }
    if (req.url.startsWith('/api/session/')) {
      fixture.gets++;
      res.setHeader('x-cortex-diagnostic-id', crypto.randomUUID());
      if (fixture.recoveryArmed) { fixture.recoveryReads++; return json({ messages: [] }); }
      return json({ error: 'The requested session page was not found.', code: 'page_not_found' }, 404);
    }
    if (req.url === '/api/error-fix/interrupt') { fixture.interrupts++; return json({ ok: true }); }
    if (req.url === '/api/error-fix') {
      let raw = ''; for await (const chunk of req) raw += chunk;
      fixture.posts.push(JSON.parse(raw));
      res.writeHead(200, { 'content-type': 'application/x-ndjson; charset=utf-8' });
      if (fixture.mode === 'delayed_turn') {
        res.flushHeaders();
        setTimeout(() => { res.write(JSON.stringify({ type: 'turn', turnId: '00000000-0000-4000-8000-000000000902' }) + '\n');
          res.end(JSON.stringify({ type: 'done', reply: 'Late reply' }) + '\n'); }, 250);
        return;
      }
      res.write(JSON.stringify({ type: 'turn', turnId: '00000000-0000-4000-8000-000000000902' }) + '\n');
      if (fixture.mode === 'hold') { setTimeout(() => res.end(JSON.stringify({ type: 'done', reply: 'Late reply' }) + '\n'), 500); return; }
      if (fixture.mode === 'error' || fixture.mode === 'auth_required') return res.end(JSON.stringify({ type: fixture.mode, error: 'Fixture diagnosis failed' }) + '\n');
      if (fixture.mode === 'incomplete') return res.end(JSON.stringify({ type: 'delta', text: 'Incomplete diagnosis' }) + '\n');
      const feature = fixture.posts.at(-1)?.diagnostics?.target?.feature;
      const reply = feature === 'app-install' ? 'Inspect the failed operation phase and current install receipt.'
        : feature === 'browser-use' ? 'Reconcile the page state before repeating a timed-out action.' : 'Evidence points to a project identity mismatch.';
      return res.end(JSON.stringify({ type: 'done', reply, diagnosticOnly: true }) + '\n');
    }
    if (req.url === '/fixture.js') { res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' }); return res.end(fs.readFileSync(path.join(scratch, 'fixture.js'))); }
    if (req.url === '/globals.css') { res.writeHead(200, { 'content-type': 'text/css' }); return res.end(fs.readFileSync(path.join(root, 'app/globals.css'))); }
    const documentUrl = new URL(req.url, 'http://127.0.0.1');
    if (documentUrl.pathname === '/') { fixture.selfFixMode = documentUrl.searchParams.get('selfFix'); fixture.recoveryArmed = false; }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/globals.css"></head><body><div id="root"></div><script src="/fixture.js"></script></body></html>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const executablePath = findBrowserExecutable();
  assert.ok(executablePath, 'Chrome/Edge/Chromium required for the isolated renderer fixture.');
  browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.setDefaultTimeout(10000);
  page.on('pageerror', error => process.stderr.write(`Fixture page error: ${error.stack}\n`));
  const diagnosticsButton = () => page.getByRole('button', { name: 'Ask Cortex to solve the issue' });
  console.log('Renderer: session fixture');
  await page.goto(origin);
  await diagnosticsButton().waitFor();
  await page.getByText('1 recent request records attached.', { exact: false }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Fix with LLM' }).count(), 0, 'generic session 404 offers diagnosis without Full repair');
  await diagnosticsButton().click();
  await page.waitForFunction(() => /Diagnosis complete|Diagnosis failed/.test(document.querySelector('main')?.textContent || ''));
  const rendered = await page.locator('main').textContent();
  assert.match(rendered, /Diagnosis complete — no repair applied/, rendered);
  const payload = fixture.posts[0];
  assert.equal(payload.intent, 'diagnose');
  assert.equal(payload.diagnostics.requests.length, 1);
  assert.equal(payload.diagnostics.requests[0].status, 404);
  assert.equal(payload.recentMessages, undefined);
  assert.equal(payload.errorContext.recentMessages, undefined);
  assert.equal(payload.errorContext.code, undefined, 'diagnosis cannot pass a writable errno to an older server');
  assert.equal(payload.errorContext.message, 'Cortex session diagnosis requested.');
  assert.equal(payload.diagnosticMessage, 'The requested session page was not found.');
  const frozen = JSON.stringify(payload.diagnostics);
  for (const mode of ['error', 'auth_required', 'incomplete']) {
    fixture.mode = mode;
    await diagnosticsButton().click();
    await page.getByText('Diagnosis failed', { exact: true }).waitFor();
    assert.equal(JSON.stringify(fixture.posts.at(-1).diagnostics), frozen);
  }
  fixture.mode = 'hold';
  await diagnosticsButton().click();
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await page.getByText('Diagnosis stopped', { exact: true }).waitFor();
  await new Promise(resolve => setTimeout(resolve, 600));
  assert.equal(await page.getByText('Diagnosis complete — no repair applied', { exact: true }).count(), 0);
  const beforeInterrupt = fixture.interrupts;
  fixture.mode = 'delayed_turn';
  await diagnosticsButton().click();
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await page.getByText('Diagnosis stopped', { exact: true }).waitFor();
  await page.waitForFunction(() => !document.querySelector('main')?.textContent?.includes('Late reply'));
  await new Promise(resolve => setTimeout(resolve, 350));
  assert.ok(fixture.interrupts > beforeInterrupt, 'Stop before turnId must still interrupt after the handshake');
  console.log('Renderer: bounded session self-fix');
  fixture.catalogRefreshes = 0; fixture.recoveryReads = 0;
  await page.goto(origin + '/?selfFix=success');
  await page.getByRole('button', { name: 'Self-fix', exact: true }).click();
  await page.getByText('Self-fix complete', { exact: true }).waitFor();
  assert.equal(await page.getByTestId('reopened').textContent(), 'Reopened: 1');
  assert.equal(fixture.catalogRefreshes, 1); assert.equal(fixture.recoveryReads, 1);
  fixture.catalogRefreshes = 0; fixture.recoveryReads = 0;
  await page.goto(origin + '/?selfFix=stop');
  await page.getByRole('button', { name: 'Self-fix', exact: true }).click();
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await page.getByText('Self-fix stopped', { exact: true }).waitFor();
  await new Promise(resolve => setTimeout(resolve, 600));
  assert.equal(await page.getByTestId('reopened').textContent(), 'Reopened: 0');
  assert.equal(fixture.catalogRefreshes, 1); assert.equal(fixture.recoveryReads, 0, 'Stop prevents exact-session readback and reopen');
  // One batched theme/font/narrow-window pass over the existing component styles.
  const shots = path.join(root, '.cortex-run', 'self-debug'); fs.mkdirSync(shots, { recursive: true });
  for (const theme of ['dark', 'light']) {
    await page.goto(origin + '/?locale=en');
    await page.getByRole('button', { name: 'Ask Cortex to solve the issue' }).waitFor();
    await page.evaluate(theme => { document.documentElement.classList.toggle('theme-light', theme === 'light'); document.documentElement.style.setProperty('--font-scale', '1.25'); }, theme);
    await page.setViewportSize({ width: theme === 'light' ? 420 : 1280, height: 800 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'error actions remain within narrow viewport');
    await page.screenshot({ path: path.join(shots, `renderer-${theme}.png`), fullPage: true });
  }
  console.log('Renderer: feature fixtures');
  fixture.mode = 'done';
  for (const feature of ['app-install', 'browser-use']) {
    console.log('Renderer: ' + feature);
    await page.goto(origin + '/?feature=' + feature);
    await diagnosticsButton().waitFor();
    assert.equal(await page.getByRole('button', { name: 'Fix with LLM' }).count(), 0);
    await diagnosticsButton().click();
    await page.getByText('Diagnosis complete — no repair applied', { exact: true }).waitFor();
    const featurePayload = fixture.posts.at(-1);
    assert.equal(featurePayload.intent, 'diagnose');
    assert.equal(featurePayload.diagnostics.version, 2);
    assert.equal(featurePayload.diagnostics.target.feature, feature);
    const featureFrozen = JSON.stringify(featurePayload.diagnostics);
    await diagnosticsButton().click();
    await page.getByText('Diagnosis complete — no repair applied', { exact: true }).waitFor();
    assert.equal(JSON.stringify(fixture.posts.at(-1).diagnostics), featureFrozen);
    await page.screenshot({ path: path.join(shots, `renderer-${feature}.png`), fullPage: true });
  }
  console.log('Renderer: Docker recovery');
  await page.goto(origin + '/?feature=app-install&docker=1');
  await diagnosticsButton().waitFor();
  await page.getByRole('button', { name: 'Open installer log (install-fixture-app.log)' }).waitFor();
  await page.getByRole('button', { name: 'Install Docker', exact: true }).waitFor();
  await page.screenshot({ path: path.join(shots, 'renderer-app-install-docker.png'), fullPage: true });
  console.log('Renderer: stopped Docker starts by itself');
  await page.goto(origin + '/?feature=app-install&docker=stopped');
  await page.getByText('Starting Docker Desktop…', { exact: false }).first().waitFor();
  assert.equal(await page.getByText('Something went wrong', { exact: true }).count(), 0, 'an automatic start is not shown as a failure');
  assert.equal(await page.getByRole('button', { name: 'Start Docker', exact: true }).count(), 0, 'the user is not asked to do what is already happening');
  await page.getByText('Docker ready', { exact: true }).first().waitFor();
  assert.equal(fixture.dockerLaunches, 1, 'Docker Desktop is launched once, then the action retried');
  assert.equal(await page.getByTestId('docker-retries').innerText(), 'Retries: 1', 'the card and its popup both wait, and only one reruns the action');
  fixture.captureMode = 'expired';
  await page.goto(origin + '/?feature=browser-use');
  await diagnosticsButton().waitFor();
  assert.equal(fixture.captures.at(-1).incidentId, undefined, 'expiry requests an unknown snapshot rather than another operation');
  fixture.captureMode = 'offline';
  await page.goto(origin + '/?feature=app-install');
  await page.getByText('Diagnostic context is unavailable.', { exact: false }).waitFor();
  assert.equal(await diagnosticsButton().count(), 0, 'unavailable host context cannot launch an empty diagnosis');
  assert.equal(await page.getByRole('button', { name: 'Fix with LLM' }).count(), 0);
  console.log('App Install/Browser Use renderer passed: mounted feature capture, frozen v2 diagnosis/retry, no Full repair, installer-log and Docker recovery preserved.');
  console.log('Self-debug renderer passed: real collector→404→frozen incident→diagnosis click, localized controls, truthful error/auth/EOF/Stop states, both themes and narrow window. Provider responses mocked.');
} finally {
  await browser?.close();
  if (server) await new Promise(resolve => server.close(resolve));
  fs.rmSync(scratch, { recursive: true, force: true });
}
