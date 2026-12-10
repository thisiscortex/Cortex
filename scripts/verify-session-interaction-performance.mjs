import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import electronPath from 'electron';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-session-interaction-'));
const userData = path.join(scratch, 'user-data');
const sessionData = path.join(scratch, 'session-data');
const html = path.join(scratch, 'index.html');
const main = path.join(scratch, 'main.cjs');
const resultFile = path.join(scratch, 'result.json');
fs.mkdirSync(userData, { recursive: true, mode: 0o700 });
fs.mkdirSync(sessionData, { recursive: true, mode: 0o700 });

try {
  const build = await Bun.build({
    entrypoints: [path.join(root, 'scripts/session-transcripts/interaction-performance-harness.tsx')],
    outdir: scratch,
    target: 'browser',
    format: 'esm',
    plugins: [{
      name: 'perf-intl-root',
      setup(builder) {
        const shim = path.join(root, 'scripts/session-transcripts/intl-root.tsx');
        builder.onResolve({ filter: /^react-dom\/client$/ }, args => args.importer === shim ? undefined : { path: shim });
      },
    }, {
      name: 'perf-svg-component',
      setup(builder) {
        builder.onLoad({ filter: /\.svg$/ }, () => ({ contents: "import React from 'react'; export default function Svg(props){return React.createElement('svg',props)}", loader: 'jsx' }));
      },
    }],
  });
  assert.equal(build.success, true, build.logs.map(String).join('\n'));
  const js = build.outputs.find((output) => output.path.endsWith('.js'));
  const css = build.outputs.find((output) => output.path.endsWith('.css'));
  assert(js, 'Performance renderer bundle is incomplete.');
  const stylesheet = css ? `<link rel="stylesheet" href="${path.basename(css.path)}">` : '';
  fs.writeFileSync(html, `<!doctype html><html><head><meta charset="utf-8">${stylesheet}</head><body><script type="module" src="${path.basename(js.path)}"></script></body></html>`);
  fs.writeFileSync(main, `
const fs = require('node:fs');
const { app, BrowserWindow } = require('electron');
app.setPath('userData', process.env.CORTEX_PERF_USER_DATA);
app.setPath('sessionData', process.env.CORTEX_PERF_SESSION_DATA);
app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: false, width: 900, height: 700, webPreferences: { contextIsolation: true, sandbox: true, backgroundThrottling: false, partition: 'cortex-session-performance-' + process.pid } });
  await window.loadFile(${JSON.stringify(html)});
  const deadline = Date.now() + 8 * 60 * 1000;
  while (Date.now() < deadline) {
    const result = await window.webContents.executeJavaScript('window.__sessionInteractionPerformanceResult || null');
    if (result) {
      fs.writeFileSync(process.env.CORTEX_PERF_RESULT, JSON.stringify({ ...result, isolation: { home: app.getPath('home'), userData: app.getPath('userData'), sessionData: app.getPath('sessionData') } }));
      app.quit();
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  fs.writeFileSync(process.env.CORTEX_PERF_RESULT, JSON.stringify({ ok: false, error: 'performance harness timeout' }));
  app.quit();
});
`);
  const child = Bun.spawn([electronPath, main], {
    cwd: root,
    env: { ...process.env, CORTEX_PERF_RESULT: resultFile, CORTEX_PERF_USER_DATA: userData, CORTEX_PERF_SESSION_DATA: sessionData },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const exitCode = await child.exited;
  const stdout = await new Response(child.stdout).text();
  const stderr = await new Response(child.stderr).text();
  assert.equal(exitCode, 0, `${stdout}\n${stderr}`);
  const result = JSON.parse(fs.readFileSync(resultFile, 'utf8'));
  assert.equal(result.ok, true, result.error);
  assert.deepEqual(result.isolation, { home: os.homedir(), userData, sessionData });
  console.log(JSON.stringify(result));
} finally {
  fs.rmSync(scratch, { recursive: true, force: true });
}
