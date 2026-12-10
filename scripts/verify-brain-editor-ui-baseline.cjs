'use strict';
// Baseline characterization only: mounts the real manager with deterministic callbacks.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');

function saveReport(file, report) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, JSON.stringify(report, null, 2) + '\n', { mode: 0o600 });
}
function errorReport(message) {
  return { schemaVersion: 1, suite: 'brain-editor-ui-baseline', subject: 'mounted PerspectiveManager',
    cases: [{ id: 'brain_editor.ui.fixture_bootstrap', status: 'fail', error: message, details: { message } }],
    summary: { pass: 0, fail: 1, todo: 0 } };
}

if (!process.versions.electron) {
  const outputIndex = process.argv.indexOf('--result');
  const output = outputIndex >= 0 ? process.argv[outputIndex + 1] : process.argv[2];
  if (!output || !path.isAbsolute(output)) {
    console.error('Usage: node scripts/verify-brain-editor-ui-baseline.cjs --result /absolute/report.json');
    process.exitCode = 2;
  } else {
    const root = path.resolve(__dirname, '..');
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-brain-editor-ui-baseline-'));
    const fixture = path.join(root, 'tests/perspectives/brain-editor-ui-baseline.fixture.tsx');
    try {
      execFileSync('bun', ['build', fixture, '--target=browser', '--format=esm', '--outdir', scratch,
        '--define', 'process.env.NODE_ENV="development"'], { cwd: root, stdio: 'pipe' });
      const name = 'brain-editor-ui-baseline.fixture';
      fs.writeFileSync(path.join(scratch, 'index.html'), `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="${name}.css"></head><body><div id="root"></div><script type="module" src="${name}.js"></script></body></html>`);
      const childEnv = { ...process.env, NODE_ENV: 'development' };
      delete childEnv.ELECTRON_RUN_AS_NODE;
      const child = spawn(require('electron'), [__filename, '--electron-fixture', scratch, output], {
        cwd: root, stdio: 'inherit', env: childEnv,
      });
      const timeout = setTimeout(() => {
        saveReport(output, errorReport('Electron baseline exceeded the 60-second fixture deadline.'));
        child.kill('SIGKILL');
      }, 60000);
      child.on('error', error => {
        clearTimeout(timeout); saveReport(output, errorReport(error.message));
        fs.rmSync(scratch, { recursive: true, force: true }); process.exitCode = 1;
      });
      child.on('exit', code => {
        clearTimeout(timeout);
        if (!fs.existsSync(output)) saveReport(output, errorReport(`Electron exited ${code} without a report.`));
        const report = JSON.parse(fs.readFileSync(output, 'utf8'));
        console.log(JSON.stringify({ suite: report.suite, summary: report.summary, result: output }));
        fs.rmSync(scratch, { recursive: true, force: true });
        process.exitCode = code === 0 && report.summary.fail === 0 ? 0 : 1;
      });
    } catch (error) {
      saveReport(output, errorReport(error.message));
      fs.rmSync(scratch, { recursive: true, force: true }); process.exitCode = 1;
    }
  }
} else {
  const { app, BrowserWindow } = require('electron');
  const marker = process.argv.indexOf('--electron-fixture');
  const scratch = process.argv[marker + 1], output = process.argv[marker + 2];
  fs.mkdirSync(path.join(scratch, 'user-data'), { recursive: true, mode: 0o700 });
  fs.mkdirSync(path.join(scratch, 'session-data'), { recursive: true, mode: 0o700 });
  app.setPath('userData', path.join(scratch, 'user-data'));
  app.setPath('sessionData', path.join(scratch, 'session-data'));
  app.whenReady().then(async () => {
    const window = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, backgroundThrottling: false } });
    try {
      await window.loadFile(path.join(scratch, 'index.html'));
      const report = await window.webContents.executeJavaScript('window.__runBrainEditorUiBaseline()');
      saveReport(output, report);
      window.destroy(); app.exit(report.summary.fail ? 1 : 0);
    } catch (error) { saveReport(output, errorReport(error.message)); window.destroy(); app.exit(1); }
  }).catch(error => { saveReport(output, errorReport(error.message)); app.exit(1); });
}
