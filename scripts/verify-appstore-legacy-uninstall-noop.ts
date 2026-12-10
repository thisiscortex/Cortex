import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Uninstalling a legacy script product that was never installed used to fail
 * with `spawn bash ENOENT` (the product directory, which is the spawn cwd, did
 * not exist). It must be a clear no-op success instead.
 */
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-legacy-uninstall-'));
process.env.CORTEX_POSTIZ_DIR = path.join(root, 'postiz');
process.env.CORTEX_OPENBOT_DIR = path.join(root, 'openbot');
process.env.CORTEX_PROJECT_DIR = root;
process.env.CORTEX_DATA_DIR = path.join(root, 'data');
process.env.CORTEX_APPS_ROOT = path.join(root, 'appstore');

async function main(): Promise<void> {
  const cwd = await import('../lib/script-installer-cwd');
  assert.equal(cwd.isTeardownOperation('uninstall'), true);
  assert.equal(cwd.isTeardownOperation('stack-down'), true);
  assert.equal(cwd.isTeardownOperation('install'), false);
  const missing = path.join(root, 'nope');
  assert.equal(cwd.prepareScriptCwd('uninstall', missing), 'noop-not-installed');
  assert.ok(!fs.existsSync(missing), 'teardown must not create the directory');
  assert.equal(cwd.prepareScriptCwd('install', missing), 'ready');
  assert.ok(fs.existsSync(missing), 'a non-teardown op gets its directory');

  assert.ok(!fs.existsSync(process.env.CORTEX_POSTIZ_DIR!));
  const postiz = await import('../lib/postiz-installer');
  const p = postiz.startPostizUninstall();
  assert.equal(p.ok, true, JSON.stringify(p));
  assert.equal(p.state, 'success');
  assert.equal(p.error, undefined);

  assert.ok(!fs.existsSync(process.env.CORTEX_OPENBOT_DIR!));
  const openbot = await import('../lib/openbot-installer');
  const o = openbot.startOpenbotUninstall();
  assert.equal(o.ok, true, JSON.stringify(o));
  assert.equal(o.state, 'success');
  console.log('verify:appstore-legacy-uninstall-noop OK');
}

main()
  .catch((error) => { console.error(error instanceof Error ? error.stack || error.message : error); process.exitCode = 1; })
  .finally(() => { fs.rmSync(root, { recursive: true, force: true }); });
