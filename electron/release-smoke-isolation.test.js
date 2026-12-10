const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { applyReleaseSmokeIsolation } = require('./release-smoke-isolation');

test('normal startup keeps product appData', () => {
  assert.equal(applyReleaseSmokeIsolation({ setPath() { throw new Error('must not change paths'); } }, {}), false);
});
test('packaged smoke needs a marked live-owner temporary directory', { skip: !['darwin', 'win32'].includes(process.platform) }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-isolation-test-'));
  const env = process.platform === 'win32'
    ? { CORTEX_WINDOWS_RELEASE_SMOKE_DIR: root, CORTEX_WINDOWS_RELEASE_SMOKE: '1', CORTEX_WINDOWS_RELEASE_SMOKE_FILE: path.join(root, 'report.json') }
    : { CORTEX_MACOS_RELEASE_SMOKE_DIR: root };
  let selected;
  const app = { isPackaged: true, setPath(name, target) { selected = [name, target]; } };
  try {
    assert.throws(() => applyReleaseSmokeIsolation({ ...app, isPackaged: false }, env), /Invalid/);
    assert.throws(() => applyReleaseSmokeIsolation(app, env));
    fs.writeFileSync(path.join(root, '.cortex-release-smoke.json'), JSON.stringify({ pid: process.pid }));
    assert.equal(applyReleaseSmokeIsolation(app, env), true);
    assert.deepEqual(selected, ['appData', path.join(fs.realpathSync(root), 'app-data')]);
    const key = process.platform === 'win32' ? 'CORTEX_WINDOWS_RELEASE_SMOKE_DIR' : 'CORTEX_MACOS_RELEASE_SMOKE_DIR';
    assert.throws(() => applyReleaseSmokeIsolation(app, { ...env, [key]: os.homedir() }), /temporary/);
    if (process.platform === 'win32') {
      assert.throws(() => applyReleaseSmokeIsolation(app, { ...env, CORTEX_WINDOWS_RELEASE_SMOKE: '0' }), /Invalid/);
      assert.throws(() => applyReleaseSmokeIsolation(app, { ...env, CORTEX_WINDOWS_RELEASE_SMOKE_FILE: path.join(os.homedir(), 'report.json') }), /inside the owned/);
    }
    fs.writeFileSync(path.join(root, '.cortex-release-smoke.json'), JSON.stringify({ pid: 99999999 }));
    assert.throws(() => applyReleaseSmokeIsolation(app, env), /ESRCH|no such process/i);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
