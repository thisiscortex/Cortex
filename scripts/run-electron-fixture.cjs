const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const workspace = path.resolve(__dirname, '..');
const requested = path.resolve(workspace, process.argv[2] || '');
const fixtures = ['verify-ai-trader-page-bridge.cjs', 'verify-ai-trader-platform-isolation.cjs'];
if (path.dirname(requested) !== __dirname || !fixtures.includes(path.basename(requested))) throw Error('Select a supported Electron fixture.');
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-electron-fixture-'));
const env = { ...process.env, CORTEX_ELECTRON_FIXTURE_ROOT: temporary };
delete env.ELECTRON_RUN_AS_NODE;
const child = spawn(require('electron'), [requested], { cwd: workspace, env, windowsHide: true, stdio: 'inherit' });
let timedOut = false;
const timer = setTimeout(() => {
  timedOut = true;
  if (process.platform === 'win32' && child.pid) {
    spawn('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => child.kill());
  } else child.kill('SIGKILL');
}, 30_000);
child.once('error', error => { clearTimeout(timer); console.error(error.message); process.exitCode = 1; });
child.once('close', code => {
  clearTimeout(timer);
  // Electron's profile handles close after process exit. Removing userData in
  // will-quit can throw on Windows and leave the test in a native error dialog.
  const resolved = path.resolve(temporary);
  if (path.dirname(resolved) !== path.resolve(os.tmpdir()) || !path.basename(resolved).startsWith('cortex-electron-fixture-')) throw Error('Invalid fixture cleanup root.');
  try { fs.rmSync(resolved, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
  catch (error) { console.error(`Fixture cleanup failed: ${error.message}`); process.exitCode = 1; }
  if (timedOut) console.error('Electron fixture exceeded its process deadline.');
  process.exitCode = process.exitCode || (timedOut ? 1 : code ?? 1);
});
