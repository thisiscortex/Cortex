#!/usr/bin/env bun
// Hermetic proof for Settings → Uninstall (lib/app-uninstall.ts + its route).
// Runs against temporary state roots and a stand-in uninstall.sh that records
// how it was started; no real app, data dir or uninstaller is touched.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-app-uninstall-'));
const dataDir = path.join(root, '.cortex-ai-sessions');
fs.mkdirSync(dataDir, { recursive: true });
fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ installedProducts: { postiz: true, callbot: false, capforge: true } }));
// lib/paths reads these when it is first imported.
process.env.CORTEX_DATA_DIR = dataDir;
process.env.CORTEX_PROJECT_DIR = dataDir;
process.env.CLAUDE_CODE_LEAK_PROBE = 'must-not-reach-the-uninstaller';
delete process.env.CORTEX_NODE_BIN;

const lib = await import('../lib/app-uninstall');
const route = await import('../app/api/app-uninstall/route');

// 1. Which bundle this server belongs to comes only from the packaged executable.
assert.deepEqual(lib.packagedApp('/Applications/Cortex.app/Contents/MacOS/Cortex', 'darwin'), { product: 'Cortex', appPath: '/Applications/Cortex.app' });
assert.deepEqual(lib.packagedApp('/Applications/CortexE2E.app/Contents/MacOS/CortexE2E', 'darwin'), { product: 'CortexE2E', appPath: '/Applications/CortexE2E.app' });
assert.equal(lib.packagedApp('/Applications/Cortex.app/Contents/MacOS/Other', 'darwin'), null, 'helper/foreign executable accepted');
assert.equal(lib.packagedApp('/opt/homebrew/bin/node', 'darwin'), null);
assert.equal(lib.packagedApp('', 'darwin'), null, 'development server treated as packaged');
assert.equal(lib.packagedApp('relative/Cortex.app/Contents/MacOS/Cortex', 'darwin'), null);
assert.deepEqual(lib.packagedApp('C:\\Users\\u\\AppData\\Local\\Programs\\Cortex\\Cortex.exe', 'win32'), { product: 'Cortex', appPath: 'C:\\Users\\u\\AppData\\Local\\Programs\\Cortex' });
console.log('✓ packaged app identity from CORTEX_NODE_BIN; dev, foreign and relative paths rejected');

// 2. Availability.
const fixturePlatform = process.platform === 'win32' ? 'win32' : 'darwin';
const exec = fixturePlatform === 'win32'
  ? 'C:\\Users\\fixture\\AppData\\Local\\Programs\\Cortex\\Cortex.exe'
  : '/Applications/Cortex.app/Contents/MacOS/Cortex';
assert.equal(lib.readAppUninstallInfo({ platform: fixturePlatform, dataDir }).reason, 'not-packaged');
assert.equal(lib.readAppUninstallInfo({ platform: 'linux', execPath: exec, dataDir }).reason, 'unsupported-platform');
assert.equal(lib.readAppUninstallInfo({ platform: fixturePlatform, execPath: exec, dataDir }).reason, 'script-missing');
const marker = path.join(root, 'started.txt');
if (fixturePlatform === 'win32') {
  const quotedMarker = marker.replace(/'/g, "''");
  fs.writeFileSync(path.join(dataDir, 'uninstall.ps1'), `param([switch]$Yes, [string]$Product, [switch]$KeepData)
$arguments = @('--yes', '--product', $Product)
if ($KeepData) { $arguments += '--keep-data' }
@(
  'args=' + ($arguments -join ' ')
  'cwd=' + (Get-Location).Path
  'data=' + $env:CORTEX_DATA_DIR
  'path=' + $env:PATH
  'leaks=' + @(Get-ChildItem Env: | Where-Object Name -Like 'CLAUDE_CODE_*').Count
) | Set-Content -LiteralPath '${quotedMarker}' -Encoding UTF8
Write-Output 'uninstaller output'
`);
} else {
  fs.writeFileSync(path.join(dataDir, 'uninstall.sh'), `#!/bin/bash
{ printf 'args=%s\\n' "$*"; printf 'cwd=%s\\n' "$PWD"; printf 'data=%s\\n' "$CORTEX_DATA_DIR"; printf 'path=%s\\n' "$PATH"; env | grep -c CLAUDE_CODE_ | sed 's/^/leaks=/'; } > "${marker}"
echo "uninstaller output"
`, { mode: 0o755 });
}
const info = lib.readAppUninstallInfo({ platform: fixturePlatform, execPath: exec, dataDir });
assert.equal(info.supported, true);
assert.equal(info.product, 'Cortex');
assert.equal(info.appPath, fixturePlatform === 'win32'
  ? 'C:\\Users\\fixture\\AppData\\Local\\Programs\\Cortex'
  : '/Applications/Cortex.app');
assert.deepEqual(info.installedApps, ['capforge', 'postiz']);
console.log('✓ not-packaged / unsupported-platform / script-missing reasons; installed App Store apps listed');

// 3. Start: detached, staged copy, minimal env, explicit flags, log file.
async function waitForText(file: string, ready: (text: string) => boolean, attempts = 100) {
  let text = '';
  for (let i = 0; i < attempts; i++) {
    try {
      if (fs.existsSync(file)) {
        text = fs.readFileSync(file, 'utf8');
        if (ready(text)) return text;
      }
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (!['EBUSY', 'EACCES', 'EPERM'].includes(code ?? '')) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.ok(fs.existsSync(file), `uninstaller did not create ${file}`);
  return fs.readFileSync(file, 'utf8');
}
for (const keepData of [true, false]) {
  fs.rmSync(marker, { force: true });
  const started = lib.startAppUninstall({ keepData }, { platform: fixturePlatform, execPath: exec, dataDir });
  const out = await waitForText(marker, (text) => text.includes('leaks='));
  assert.match(out, keepData ? /args=.*--yes --product Cortex --keep-data/ : /args=.*--yes --product Cortex$/m);
  assert.doesNotMatch(out, keepData ? /^$/ : /--keep-data/);
  assert.match(out, new RegExp(`data=${dataDir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
  if (fixturePlatform === 'win32') assert.match(out, /path=.+/i);
  else assert.match(out, /path=\/usr\/bin:\/bin:\/usr\/sbin:\/sbin/);
  assert.match(out, /leaks=0/, 'parent CLAUDE_CODE_* reached the uninstaller');
  const cwd = /cwd=(.*)/.exec(out)![1];
  assert.ok(!cwd.startsWith(dataDir) && path.basename(cwd).startsWith('cortex-uninstall-'), `uninstaller ran from ${cwd}`);
  assert.match(await waitForText(started.logPath, (text) => text.includes('uninstaller output'), 40), /uninstaller output/);
  fs.rmSync(started.logPath, { force: true });
  for (let attempt = 0; attempt < 20; attempt++) {
    try { fs.rmSync(cwd, { recursive: true, force: true }); break; }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EBUSY' || attempt === 19) throw error;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
}
console.log('✓ start: staged copy outside the data dir, --yes/--product/--keep-data, minimal env, output logged');

// 4. Route guard: intent header, explicit keepData, and not-packaged refusal.
const url = 'http://127.0.0.1:32000/api/app-uninstall';
let res = await route.POST(new Request(url, { method: 'POST', body: JSON.stringify({ keepData: true }) }));
assert.equal(res.status, 403, 'missing intent header accepted');
res = await route.POST(new Request(url, { method: 'POST', headers: { 'x-cortex-app-uninstall': '1', origin: 'http://evil.example' }, body: JSON.stringify({ keepData: true }) }));
assert.equal(res.status, 403, 'cross-origin request accepted');
res = await route.POST(new Request(url, { method: 'POST', headers: { 'x-cortex-app-uninstall': '1' }, body: JSON.stringify({}) }));
assert.equal(res.status, 400, 'missing keepData accepted');
res = await route.POST(new Request(url, { method: 'POST', headers: { 'x-cortex-app-uninstall': '1' }, body: JSON.stringify({ keepData: 'no' }) }));
assert.equal(res.status, 400, 'non-boolean keepData accepted');
res = await route.POST(new Request(url, { method: 'POST', headers: { 'x-cortex-app-uninstall': '1' }, body: JSON.stringify({ keepData: true }) }));
assert.equal(res.status, 409, 'development server started an uninstall');
const get = await (await route.GET()).json();
assert.equal(get.supported, false);
assert.equal(get.reason, 'not-packaged');
console.log('✓ route: 403 without intent/cross-origin, 400 without boolean keepData, 409 outside the packaged app');

// 5. App Store apps removed before "Delete data and uninstall": the Store's
// own lifecycle per product kind, against a stubbed fetch and AI Trader bridge.
const store = await import('../components/app-uninstall/storeAppUninstall');
const calls: string[] = [];
let script: Record<string, Array<{ status: number; body: unknown }>> = {};
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  if (url.startsWith('http')) throw new Error('offline');            // catalog → bundled fallback
  const method = init?.method || 'GET';
  const id = method === 'POST' ? JSON.parse(String(init?.body)).productId : new URL(url, 'http://x').searchParams.get('productId');
  calls.push(`${method} ${id}${method === 'POST' ? ` ${JSON.parse(String(init?.body)).action}` : ''}`);
  const queue = script[`${method} ${id}`] || [];
  const next = queue.length > 1 ? queue.shift()! : queue[0];
  return new Response(JSON.stringify(next?.body ?? {}), { status: next?.status ?? 500 });
}) as typeof fetch;

const plan = await store.planStoreAppUninstalls(['ai-trader', 'skool-social', 'whatsapp-autoreply', 'some-registry-app']);
assert.deepEqual(plan.map((p) => [p.id, p.route]), [
  ['ai-trader', 'native'], ['skool-social', 'none'], ['whatsapp-autoreply', 'server'], ['some-registry-app', 'server'],
]);
assert.notEqual(plan[2].name, 'whatsapp-autoreply', 'catalog name not used');

const alive = () => true;
script = {
  'POST whatsapp-autoreply': [{ status: 202, body: { ok: true } }],
  'GET whatsapp-autoreply': [
    { status: 200, body: { state: 'running', op: 'uninstall', phase: 'Stopping the bot', progress: 40 } },
    { status: 200, body: { state: 'success', op: 'uninstall', phase: 'Done', progress: 100 } },
  ],
};
const phases: string[] = [];
assert.equal(await store.uninstallStoreApp(plan[2], (phase) => phases.push(phase), alive), 'removed');
assert.deepEqual(calls.slice(0, 1), ['POST whatsapp-autoreply uninstall']);
assert.ok(phases.includes('Stopping the bot'), 'progress phase not reported');

script = {
  'POST some-registry-app': [{ status: 202, body: { ok: true } }],
  'GET some-registry-app': [{ status: 200, body: { state: 'error', op: 'uninstall', phase: 'Failed', progress: 50, error: 'service_busy: stop it first' } }],
};
await assert.rejects(store.uninstallStoreApp(plan[3], () => {}, alive), /service_busy/);

script = { 'POST some-registry-app': [{ status: 400, body: { error: 'Unknown or non-script product' } }] };
assert.equal(await store.uninstallStoreApp(plan[3], () => {}, alive), 'skipped');
script = { 'POST some-registry-app': [{ status: 409, body: { error: 'Another operation for this app is already running.' } }] };
await assert.rejects(store.uninstallStoreApp(plan[3], () => {}, alive), /already running/);

assert.equal(await store.uninstallStoreApp(plan[1], () => { throw new Error('flag product called the server'); }, alive), 'skipped');

(globalThis as { window?: unknown }).window = { claudeSessions: { aiTrader: { uninstall: async () => ({ cancelled: true }) } } };
assert.equal(await store.uninstallStoreApp(plan[0], () => {}, alive), 'cancelled');
(globalThis as { window?: unknown }).window = { claudeSessions: { aiTrader: { uninstall: async () => ({ installed: false }) } } };
assert.equal(await store.uninstallStoreApp(plan[0], () => {}, alive), 'removed');
(globalThis as { window?: unknown }).window = {};
await assert.rejects(store.uninstallStoreApp(plan[0], () => {}, alive), /desktop app/);
globalThis.fetch = realFetch;
console.log('✓ App Store apps: catalog routes (native/none/server), server poll to success, error/409 stop, non-script skipped, AI Trader confirm/cancel');

fs.rmSync(root, { recursive: true, force: true });
console.log('verify:app-uninstall passed');
