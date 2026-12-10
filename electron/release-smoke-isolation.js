// Explicit, temporary app-data isolation for packaged release smoke.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function applyReleaseSmokeIsolation(app, env = process.env) {
  const root = env.CORTEX_MACOS_RELEASE_SMOKE_DIR || env.CORTEX_WINDOWS_RELEASE_SMOKE_DIR;
  if (!root) return false;
  const mac = process.platform === 'darwin' && env.CORTEX_MACOS_RELEASE_SMOKE_DIR && !env.CORTEX_WINDOWS_RELEASE_SMOKE_DIR;
  const windows = process.platform === 'win32' && env.CORTEX_WINDOWS_RELEASE_SMOKE_DIR && !env.CORTEX_MACOS_RELEASE_SMOKE_DIR
    && env.CORTEX_WINDOWS_RELEASE_SMOKE === '1';
  if ((!mac && !windows) || !app.isPackaged || !path.isAbsolute(root)) throw new Error('Invalid release smoke root');
  const real = fs.realpathSync(root);
  const temporary = fs.realpathSync(os.tmpdir());
  if (!real.startsWith(`${temporary}${path.sep}`)) throw new Error('Release smoke must use an OS temporary directory');
  const marker = path.join(real, '.cortex-release-smoke.json');
  const stat = fs.lstatSync(marker);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 1024) throw new Error('Release smoke marker is invalid');
  const owner = JSON.parse(fs.readFileSync(marker, 'utf8'));
  if (!Number.isSafeInteger(owner.pid) || owner.pid < 1) throw new Error('Release smoke owner is invalid');
  process.kill(owner.pid, 0);
  if (windows) {
    const report = env.CORTEX_WINDOWS_RELEASE_SMOKE_FILE;
    if (!report || !path.isAbsolute(report) || path.dirname(report) !== real) throw new Error('Release smoke report must be inside the owned temporary directory');
  }
  const appData = path.join(real, 'app-data');
  fs.mkdirSync(appData, { recursive: true });
  app.setPath('appData', appData);
  return true;
}
module.exports = { applyReleaseSmokeIsolation };
