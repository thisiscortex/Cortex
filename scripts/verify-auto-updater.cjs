'use strict';

const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawn } = require('node:child_process');

async function main() {
  const root = path.resolve(__dirname, '..');
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-auto-updater-'));
  const settingsRoot = path.join(scratch, 'settings');
  execFileSync('bun', [path.join(__dirname, 'auto-updater/settings-fixture.ts')], {
    cwd: root, stdio: 'inherit', windowsHide: true,
    env: { ...process.env, CORTEX_DATA_DIR: settingsRoot, CORTEX_PROJECT_DIR: settingsRoot },
  });
  const bundle = path.join(scratch, 'fixture.js');
  const builder = path.join(scratch, 'build-fixture.ts');
  fs.writeFileSync(builder, String.raw`
const root = ${JSON.stringify(root)};
const result = await Bun.build({
  entrypoints: [root + '/scripts/auto-updater/AutoUpdaterFixture.tsx'],
  outdir: ${JSON.stringify(scratch)},
  naming: { entry: 'fixture.[ext]', chunk: '[name]-[hash].[ext]', asset: '[name]-[hash].[ext]' },
  target: 'browser', minify: true,
  define: { 'process.env.NODE_ENV': '"production"', 'process.env.NEXT_PUBLIC_APP_PRODUCT_ID': '"cortex"', 'process.env.APP_PRODUCT_ID': '"cortex"' },
  plugins: [{ name: 'isolated-about-context', setup(build) {
    build.onResolve({filter: /^next-intl$/}, () => ({path: root + '/scripts/auto-updater/fixture-translations.ts'}));
    build.onResolve({filter: /^\.\/CliUpdatesSection$/}, () => ({path: 'cli-section', namespace: 'fixture'}));
    build.onLoad({filter: /.*/, namespace: 'fixture'}, () => ({contents: 'export default function CliUpdatesSection() { return null; }', loader: 'js'}));
  }}],
});
if (!result.success) { console.error(result.logs); process.exit(1); }
`);
  execFileSync('bun', [builder], { cwd: root, stdio: 'inherit', windowsHide: true });
  const logPath = path.join(scratch, 'logs with spaces ü', 'update.log');
  fs.mkdirSync(path.dirname(logPath), { recursive: true });
  fs.writeFileSync(logPath, 'Isolated updater diagnostic fixture.\n');
  const fixture = { enabled: true, latest: 'cortex-v1.0.161', checks: 0, installations: 0, completedResponses: 0,
    workspacePreferenceReads: 0, failCheck: false, failSave: false,
    status: { state: 'idle', progress: 0, phase: 'Idle', error: null, log: [], logPath, platform: 'win32' } };
  const server = http.createServer(async (req, res) => {
    const json = (value, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(value)); };
    let body = '';
    for await (const chunk of req) body += chunk;
    if (req.url === '/fixture-state') {
      if (req.method === 'POST') Object.assign(fixture, JSON.parse(body));
      return json(fixture);
    }
    if (req.url === '/api/settings') {
      if (req.method === 'PATCH') {
        if (fixture.failSave) return json({ error: 'Fixture save failed' }, 500);
        fixture.enabled = JSON.parse(body).autoUpdateEnabled;
      } else if (req.headers.referer?.endsWith('/workspace')) fixture.workspacePreferenceReads++;
      return json({ autoUpdateEnabled: fixture.enabled });
    }
    if (req.url === '/api/about') return json({ name: 'Cortex', version: (fixture.current || 'v1.0.160').replace(/^v/, ''), runtime: { platform: 'win32', arch: 'x64' } });
    if (req.url === '/api/update') {
      if (req.method === 'POST') {
        fixture.installations++;
        fixture.status = { ...fixture.status, state: 'running', progress: 2, phase: 'Starting…', error: null };
        await new Promise((resolve) => setTimeout(resolve, 250));
        fixture.completedResponses++;
        return json(fixture.status);
      }
      fixture.checks++;
      if (fixture.failCheck === true) return json({ error: 'Fixture lookup failed' }, 503);
      return json({ current: fixture.current || 'v1.0.160', latest: fixture.failCheck === 'null' ? null : fixture.latest,
        updateAvailable: fixture.failCheck !== 'null' && fixture.updateAvailable !== false,
        status: fixture.status });
    }
    if (req.url === '/fixture.js') { res.writeHead(200, { 'Content-Type': 'text/javascript' }); return res.end(fs.readFileSync(bundle)); }
    if (req.url === '/globals.css') { res.writeHead(200, { 'Content-Type': 'text/css' }); return res.end(fs.readFileSync(path.join(root, 'app/globals.css'))); }
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end('<!doctype html><link rel="stylesheet" href="/globals.css"><div id="root"></div><script src="/fixture.js"></script>');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const env = { ...process.env, CORTEX_AUTO_UPDATER_FIXTURE_ORIGIN: origin,
    CORTEX_ABOUT_FIXTURE_PRELOAD: path.join(root, 'electron/about-preload.js') };
  delete env.ELECTRON_RUN_AS_NODE;
  const entry = path.join(scratch, 'electron-fixture.cjs');
  fs.copyFileSync(path.join(__dirname, 'auto-updater/electron-fixture.cjs'), entry);
  const child = spawn(process.execPath, [path.join(root, 'node_modules/electron/cli.js'), entry], {
    cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
  child.stdout.on('data', (chunk) => process.stdout.write(chunk));
  child.stderr.on('data', (chunk) => process.stderr.write(chunk));
  try {
    const code = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Electron update verification timed out')), 40_000);
      child.once('error', (error) => { clearTimeout(timeout); reject(error); });
      child.once('exit', (value) => { clearTimeout(timeout); resolve(value); });
    });
    if (code !== 0) throw new Error(`Electron update verification exited ${code}`);
  } finally {
    if (child.exitCode === null && child.pid) {
      if (process.platform === 'win32') execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      else child.kill('SIGTERM');
    }
    await new Promise((resolve) => server.close(resolve));
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
