import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as childProcess from 'node:child_process';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import w3iProfile from '../products/w3i/profile.json';
const { mock } = createRequire(import.meta.url)('bun:test');

const windows = process.platform === 'win32';
const repository = w3iProfile.release.distributionRepository;

// Exercise the real updater in an isolated state root. No installer is launched.
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'w3i-updater-test-'));
process.env.CORTEX_DATA_DIR = scratch;
process.env.APP_PRODUCT_ID = 'w3i';
process.env.NEXT_PUBLIC_APP_PRODUCT_ID = 'w3i';
process.env.CORTEX_PUBLIC_REPO = 'wrong/channel';
process.env.GH_TOKEN = process.env.CORTEX_TOKEN = process.env.GITHUB_TOKEN = 'synthetic-expired';
const nativeOs = { ...os, machine: () => 'x86_64', tmpdir: () => scratch };
mock.module('os', () => ({ ...nativeOs, default: nativeOs }));
const launches: unknown[][] = [];
mock.module('child_process', () => ({
  ...childProcess,
  spawn: (...args: unknown[]) => {
    launches.push(args);
    const child = Object.assign(new EventEmitter(), { unref() {} });
    queueMicrotask(() => child.emit('spawn'));
    return child;
  },
}));
const urls: string[] = [];
globalThis.fetch = (async (url: string | URL | Request) => {
  urls.push(String(url));
  const release = (tag: string, names: string[]) => ({
    url: `https://api.github.com/repos/${repository}/releases/1`, tag_name: tag, draft: false, prerelease: false,
    assets: names.map((name) => ({ name, state: 'uploaded', size: 3, digest: 'sha256:' + 'a'.repeat(64) })),
  });
  return Response.json([
    release('w3i-v1.1.4', ['W3I-arm64.zip', 'support.tar.gz', 'install.sh']),
    release('cortex-v1.1.4', ['Cortex-win-x64.zip', 'support.tar.gz', 'install.ps1']),
    release('w3i-v1.1.3', ['W3I-win-x64.zip', 'W3I-x64.zip', 'support.tar.gz', 'install.ps1', 'install.sh']),
  ]);
}) as typeof fetch;

try {
  const updater = await import('../lib/app-updater');
  assert.deepEqual(await updater.checkForUpdate('v1.1.2'), {
    current: 'v1.1.2', latest: 'w3i-v1.1.3', updateAvailable: true, checkFailure: undefined,
  });
  assert.equal(urls[0], `https://api.github.com/repos/${repository}/releases?per_page=100&page=1`);
  assert.equal((await updater.checkForUpdate('w3i-v1.1.3')).updateAvailable, false);
  assert.deepEqual(await updater.startUpdate({ repairLocalVoice: true }), { ok: true, state: 'running' });
  assert.equal(launches.length, 1);
  const args = launches[0][1] as string[];
  const wrapper = windows
    ? fs.readFileSync(path.join(scratch, fs.readdirSync(scratch).find(name => name.endsWith('.ps1'))!), 'utf8')
    : args.at(-1)!;
  const script = windows ? 'install.ps1' : 'install.sh';
  assert.ok(wrapper.includes(`https://github.com/${repository}/releases/download/w3i-v1.1.3/${script}?download=1`));
  assert.ok(wrapper.includes('a'.repeat(64)));
  assert.doesNotMatch(wrapper, /synthetic-expired|gh(?:\.exe)? release|wrong\/channel/);
  if (windows) {
    assert.ok(wrapper.includes("$env:CORTEX_VERSION = 'w3i-v1.1.3'"));
    assert.ok(wrapper.includes("$env:CORTEX_INSTALL_LOCAL_VOICE = '1'"));
    assert.ok(wrapper.includes('$env:GH_TOKEN = $null'));
  } else {
    assert.ok(wrapper.includes('CORTEX_INSTALL_LOCAL_VOICE=1'));
    assert.ok(wrapper.includes('CORTEX_TOKEN GH_TOKEN GITHUB_TOKEN'));
  }
  assert.equal((launches[0][2] as { cwd: string }).cwd, scratch);
  await updater.startUpdate();
  assert.equal(launches.length, 1);
  console.log('W3I updater channel, archive, pinning, and voice repair verification passed.');
} finally {
  fs.rmSync(scratch, { recursive: true, force: true });
}
