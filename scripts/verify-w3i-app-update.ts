import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as childProcess from 'node:child_process';
import { createRequire } from 'node:module';
import w3iProfile from '../products/w3i/profile.json';
const { mock } = createRequire(import.meta.url)('bun:test');

if (process.platform !== 'win32') {
  console.log('W3I Windows updater orchestration skipped on this platform.');
  process.exit(0);
}

// Exercise the real updater in an isolated state root. No installer is launched.
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'w3i-updater-test-'));
process.env.CORTEX_DATA_DIR = scratch;
process.env.APP_PRODUCT_ID = 'w3i';
process.env.NEXT_PUBLIC_APP_PRODUCT_ID = 'w3i';
delete process.env.CORTEX_PUBLIC_REPO;
const nativeOs = { ...os, machine: () => 'x86_64' };
mock.module('os', () => ({ ...nativeOs, default: nativeOs }));
const launches: unknown[][] = [];
mock.module('child_process', () => ({
  ...childProcess,
  spawn: (...args: unknown[]) => { launches.push(args); return { unref() {} }; },
}));
const urls: string[] = [];
globalThis.fetch = (async (url: string | URL | Request) => {
  urls.push(String(url));
  const release = (tag: string, names: string[]) => ({
    tag_name: tag, draft: false, prerelease: false,
    assets: names.map((name) => ({ name, state: 'uploaded' })),
  });
  return Response.json([
    release('w3i-v3', ['W3I-arm64.zip', 'support.tar.gz', 'install.sh']),
    release('cortex-v3', ['Cortex-win-x64.zip', 'support.tar.gz', 'install.ps1']),
    release('w3i-v2', ['W3I-win-x64.zip', 'support.tar.gz', 'install.ps1']),
  ]);
}) as typeof fetch;

try {
  const updater = await import('../lib/app-updater');
  assert.deepEqual(await updater.checkForUpdate('w3i-v1'), {
    current: 'w3i-v1', latest: 'w3i-v2', updateAvailable: true,
  });
  const repository = w3iProfile.release.distributionRepository;
  assert.equal(urls[0], `https://api.github.com/repos/${repository}/releases?per_page=100&page=1`);
  assert.equal((await updater.checkForUpdate('w3i-v2')).updateAvailable, false);
  assert.deepEqual(await updater.startUpdate({ repairLocalVoice: true }), { ok: true, state: 'running' });
  assert.equal(launches.length, 1);
  const args = launches[0][1] as string[];
  const wrapper = args.at(-1)!;
  assert.ok(wrapper.includes(`https://github.com/${repository}/releases/download/w3i-v2/install.ps1?download=1`));
  assert.ok(wrapper.includes("$env:CORTEX_VERSION = 'w3i-v2'"));
  assert.ok(wrapper.includes("$env:CORTEX_INSTALL_LOCAL_VOICE = '1'"));
  assert.ok(wrapper.includes('$env:GH_TOKEN = $null'));
  assert.equal((launches[0][2] as { cwd: string }).cwd, scratch);
  await updater.startUpdate();
  assert.equal(launches.length, 1);
  console.log('W3I updater channel, archive, pinning, and voice repair verification passed.');
} finally {
  fs.rmSync(path.join(scratch, 'update.log'), { force: true });
  fs.rmdirSync(scratch);
}
