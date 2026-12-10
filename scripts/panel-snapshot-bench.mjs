import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import electronPath from 'electron';

// React Profiler callbacks are disabled in production builds, so restart in
// development mode before Bun resolves React, mirroring
// verify-session-transcript-renderer.mjs.
if (process.env.NODE_ENV !== 'development' && process.env.CORTEX_RENDERER_DEV_ENV !== '1') {
  const child = spawnSync(process.execPath, process.argv.slice(1), {
    stdio: 'inherit',
    env: { ...process.env, NODE_ENV: 'development', CORTEX_RENDERER_DEV_ENV: '1' },
  });
  process.exit(child.status ?? 1);
}

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const visible = process.argv.includes('--visible');
const outDirFlag = process.argv.findIndex((arg) => arg === '--out');
const outDir = outDirFlag >= 0 ? path.resolve(process.argv[outDirFlag + 1]) : null;
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-panel-snapshot-bench-'));
const rendererPath = path.join(scratch, 'panel-snapshot-bench.js');
const htmlPath = path.join(scratch, 'index.html');
const globalStylesheetPath = path.join(scratch, 'globals.css');
const mainPath = path.join(scratch, 'main.cjs');
const resultPath = path.join(scratch, 'result.json');
const userDataPath = path.join(scratch, 'electron-user-data');
const sessionDataPath = path.join(scratch, 'electron-session-data');
const rendererTimeoutMs = 180_000;
fs.mkdirSync(userDataPath, { recursive: true, mode: 0o700 });
fs.mkdirSync(sessionDataPath, { recursive: true, mode: 0o700 });

try {
  const build = await Bun.build({
    entrypoints: [path.join(repositoryRoot, 'scripts/session-transcripts/panel-snapshot-bench.tsx')],
    outdir: scratch,
    target: 'browser',
    format: 'esm',
    define: { 'process.env.NEXT_PUBLIC_API_URL': '""' },
    plugins: [{
      name: 'renderer-intl-root',
      setup(builder) {
        const shim = path.join(repositoryRoot, 'scripts/session-transcripts/intl-root.tsx');
        builder.onResolve({ filter: /^react-dom\/client$/ }, (args) => (args.importer === shim ? undefined : { path: shim }));
      },
    }, {
      name: 'renderer-svg-component',
      setup(builder) {
        builder.onLoad({ filter: /\.svg$/ }, () => ({
          contents: "import React from 'react'; export default function RendererSvg(props) { return React.createElement('svg', props); }",
          loader: 'jsx',
        }));
      },
    }],
  });
  assert.equal(build.success, true, build.logs.map(String).join('\n'));
  assert.equal(fs.existsSync(rendererPath), true, 'The bench renderer bundle was not emitted.');
  const stylesheet = build.outputs.find((output) => output.path.endsWith('.css'));
  assert(stylesheet && fs.existsSync(stylesheet.path), 'The bench renderer stylesheet was not emitted.');
  const globalStyles = fs.readFileSync(path.join(repositoryRoot, 'app', 'globals.css'), 'utf8')
    .replace(/^@import\s+['"]@xterm\/xterm\/css\/xterm\.css['"];?\s*/m, '');
  fs.writeFileSync(globalStylesheetPath, globalStyles);
  fs.writeFileSync(htmlPath, `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="${path.basename(stylesheet.path)}"><link rel="stylesheet" href="globals.css"></head><body>
<script>
globalThis.process = globalThis.process || { env: {} };
globalThis.process.env = globalThis.process.env || {};
window.addEventListener('error', (event) => { window.__panelSnapshotBenchResult = { ok: false, error: 'renderer error: ' + (event.error && event.error.stack || event.message) }; });
window.addEventListener('unhandledrejection', (event) => { window.__panelSnapshotBenchResult = { ok: false, error: 'renderer rejection: ' + (event.reason && event.reason.stack || event.reason) }; });
</script>
<script type="module" src="panel-snapshot-bench.js"></script></body></html>`);
  fs.writeFileSync(mainPath, `
const fs = require('node:fs');
const { app, BrowserWindow } = require('electron');
const resultPath = process.env.CORTEX_RENDERER_RESULT_PATH;
const userDataPath = process.env.CORTEX_RENDERER_USER_DATA;
const sessionDataPath = process.env.CORTEX_RENDERER_SESSION_DATA;
if (!userDataPath || !sessionDataPath) throw new Error('Renderer isolation paths are required.');
app.setPath('userData', userDataPath);
app.setPath('sessionData', sessionDataPath);
const partition = 'cortex-panel-snapshot-bench-' + process.pid;
app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: process.env.CORTEX_RENDERER_VISIBLE === '1', width: 1200, height: 900, webPreferences: { contextIsolation: true, sandbox: true, backgroundThrottling: false, partition } });
  const logs = [];
  window.webContents.on('console-message', (event) => logs.push(event.message));
  window.webContents.on('render-process-gone', (_event, details) => logs.push('render-process-gone:' + JSON.stringify(details)));
  try {
    await window.loadFile(${JSON.stringify(htmlPath)});
  } catch (error) {
    fs.writeFileSync(resultPath, JSON.stringify({ ok: false, error: 'loadFile failed: ' + (error && error.stack || error) }));
    app.quit();
    return;
  }
  const deadline = Date.now() + ${rendererTimeoutMs};
  while (Date.now() < deadline) {
    const result = await window.webContents.executeJavaScript('window.__panelSnapshotBenchResult || null');
    if (result) {
      fs.writeFileSync(resultPath, JSON.stringify(result));
      app.quit();
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  fs.writeFileSync(resultPath, JSON.stringify({ ok: false, error: 'Timed out waiting for the bench harness. Logs: ' + logs.join(' | ') }));
  app.quit();
});
`);

  const application = Bun.spawn([electronPath, mainPath], {
    cwd: repositoryRoot,
    env: {
      ...process.env,
      CORTEX_RENDERER_RESULT_PATH: resultPath,
      CORTEX_RENDERER_USER_DATA: userDataPath,
      CORTEX_RENDERER_SESSION_DATA: sessionDataPath,
      CORTEX_RENDERER_VISIBLE: visible ? '1' : '0',
    },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const exitCode = await Promise.race([
    application.exited,
    new Promise((_, reject) => setTimeout(() => reject(new Error('Electron bench process timed out.')), rendererTimeoutMs + 5_000)),
  ]);
  const stdout = await new Response(application.stdout).text();
  const stderr = await new Response(application.stderr).text();
  assert.equal(exitCode, 0, `${stdout}\n${stderr}`);
  assert.equal(fs.existsSync(resultPath), true, `Bench produced no result.\n${stdout}\n${stderr}`);
  const result = JSON.parse(fs.readFileSync(resultPath, 'utf8'));
  assert.equal(result?.ok, true, result?.error || 'Bench failed without an error.');
  if (outDir) {
    fs.mkdirSync(outDir, { recursive: true });
    const manifest = {};
    for (const [name, panel] of Object.entries(result.panels)) {
      const file = `${name}.html`;
      fs.writeFileSync(path.join(outDir, file), panel.html);
      manifest[name] = { file, textLength: panel.textLength, bytes: panel.html.length, error: panel.error ?? null };
      delete panel.html;
    }
    fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify({ ok: true, panels: manifest }, null, 2));
    console.log(`Wrote ${Object.keys(manifest).length} snapshots to ${outDir}`);
  }
  console.log(JSON.stringify(result, null, 2).slice(0, 2000));
} finally {
  fs.rmSync(scratch, { recursive: true, force: true });
}
