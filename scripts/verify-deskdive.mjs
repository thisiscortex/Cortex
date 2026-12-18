#!/usr/bin/env node
// Offline checks for the bundled DeskDive pin and its build-time preparation.
// `--live` also downloads the real pinned macOS archive for the current arch.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { prepareDeskDiveTarget, validateDescriptor } from './deskdive-prepare-lib.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const addonDir = path.join(root, 'addons', 'deskdive');
const real = JSON.parse(fs.readFileSync(path.join(addonDir, 'runtime-descriptor.json'), 'utf8'));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-deskdive-'));
let passed = 0;
const check = async (name, fn) => { await fn(); passed += 1; console.log(`ok - ${name}`); };
const rejects = async (promise, code) => {
  await assert.rejects(promise, (error) => { assert.equal(error.code, code, `${error.code}: ${error.message}`); return true; });
};

try {
  await check('the committed descriptor validates and pins every bundled target', () => {
    validateDescriptor(real);
    assert.deepEqual(Object.keys(real.targets).sort(), ['mac-arm64', 'mac-x64', 'win-x64']);
    assert.equal(real.upstreamTag, `v${real.productVersion}`);
    for (const [id, t] of Object.entries(real.targets)) {
      assert.ok(t.artifact.url.includes(`/download/v${real.productVersion}/`), `${id} URL is not the pinned tag`);
    }
  });
  await check('licenses and notices ship with the pin', () => {
    for (const f of ['LICENSE-MIT', 'LICENSE-APACHE', 'NOTICE', 'UPSTREAM.md', 'README.cortex.md', 'licenses/Apache-2.0.txt']) {
      assert.ok(fs.statSync(path.join(addonDir, f)).size > 0, f);
    }
  });
  await check('descriptor validation rejects unpinned or unsafe entries', () => {
    const bad = (mutate) => { const c = structuredClone(real); mutate(c); return () => validateDescriptor(c); };
    assert.throws(bad((d) => { d.targets['mac-arm64'].artifact.sha256 = 'abc'; }), /pin is invalid/);
    assert.throws(bad((d) => { d.targets['mac-arm64'].artifact.url = 'http://github.com/x'; }), /https github.com/);
    assert.throws(bad((d) => { d.targets['mac-arm64'].artifact.url = 'https://evil.example/x.tar.gz'; }), /https github.com/);
    assert.throws(bad((d) => { d.targets['mac-arm64'].verification = 'trusted'; }), /verification level/);
    assert.throws(bad((d) => { d.targets.beos = d.targets['mac-arm64']; }), /Unknown target/);
  });

  // Synthetic archive standing in for the release asset.
  const content = Buffer.from('#!/bin/sh\necho "deskdive 0.3.0"\n');
  const stage = path.join(tmp, 'stage');
  fs.mkdirSync(stage);
  fs.writeFileSync(path.join(stage, 'deskdive'), content, { mode: 0o755 });
  const archive = path.join(tmp, 'a.tar.gz');
  execFileSync('tar', ['-czf', archive, '-C', stage, 'deskdive']);
  const archiveBytes = fs.readFileSync(archive);
  const fakeDescriptor = (overrides = {}) => {
    const d = structuredClone(real);
    d.targets['mac-arm64'] = {
      ...d.targets['mac-arm64'],
      machoArch: null,
      binaryBytes: content.length,
      artifact: {
        ...d.targets['mac-arm64'].artifact,
        bytes: archiveBytes.length,
        sha256: crypto.createHash('sha256').update(archiveBytes).digest('hex'),
        ...overrides,
      },
    };
    return d;
  };
  const serve = (body, { redirectTo } = {}) => {
    const urls = [];
    const fetchImpl = async (url) => {
      urls.push(url);
      if (redirectTo && urls.length === 1) return new Response(null, { status: 302, headers: { location: redirectTo } });
      return new Response(body, { status: 200 });
    };
    return { fetchImpl, urls };
  };
  const run = (descriptor, extra = {}) => prepareDeskDiveTarget({
    descriptor, targetId: 'mac-arm64', outRoot: path.join(tmp, `out-${Math.random()}`), cacheDir: path.join(tmp, `cache-${Math.random()}`),
    addonDir, ...extra,
  });

  await check('prepare downloads, verifies, extracts, stages licenses and a pin file', async () => {
    const { fetchImpl, urls } = serve(archiveBytes, { redirectTo: 'https://release-assets.githubusercontent.com/x' });
    const result = await run(fakeDescriptor(), { fetchImpl });
    assert.equal(urls.length, 2);
    assert.equal(fs.readFileSync(result.binaryPath, 'utf8'), content.toString());
    assert.equal(fs.statSync(result.binaryPath).mode & 0o777, 0o755);
    const dir = path.dirname(result.binaryPath);
    for (const f of ['LICENSE-MIT', 'LICENSE-APACHE', 'NOTICE', 'pin.json']) assert.ok(fs.existsSync(path.join(dir, f)), f);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'pin.json'), 'utf8')).archiveSha256, fakeDescriptor().targets['mac-arm64'].artifact.sha256);
  });
  await check('a second prepare with the same cache does not download again', async () => {
    const cacheDir = path.join(tmp, 'shared-cache');
    const first = serve(archiveBytes);
    await run(fakeDescriptor(), { fetchImpl: first.fetchImpl, cacheDir });
    const second = serve(archiveBytes);
    const result = await run(fakeDescriptor(), { fetchImpl: second.fetchImpl, cacheDir });
    assert.equal(second.urls.length, 0);
    assert.equal(result.cached, true);
  });
  await check('a tampered download is rejected', async () => {
    const tampered = Buffer.from(archiveBytes);
    tampered[tampered.length - 1] ^= 0xff;
    await rejects(run(fakeDescriptor(), { fetchImpl: serve(tampered).fetchImpl }), 'download_sha256_mismatch');
  });
  await check('a wrong-size download is rejected', async () => {
    await rejects(run(fakeDescriptor(), { fetchImpl: serve(archiveBytes.subarray(0, 10)).fetchImpl }), 'download_size_mismatch');
    await rejects(run(fakeDescriptor(), { fetchImpl: serve(Buffer.concat([archiveBytes, Buffer.from('x')])).fetchImpl }), 'download_size_mismatch');
  });
  await check('a redirect to a host outside the allowlist is rejected', async () => {
    await rejects(run(fakeDescriptor(), { fetchImpl: serve(archiveBytes, { redirectTo: 'https://evil.example/x' }).fetchImpl }), 'download_host_rejected');
    await rejects(run(fakeDescriptor(), { fetchImpl: serve(archiveBytes, { redirectTo: 'http://github.com/x' }).fetchImpl }), 'download_host_rejected');
  });
  await check('an archive with extra entries is rejected', async () => {
    fs.writeFileSync(path.join(stage, 'extra'), 'x');
    const bad = path.join(tmp, 'bad.tar.gz');
    execFileSync('tar', ['-czf', bad, '-C', stage, 'deskdive', 'extra']);
    const bytes = fs.readFileSync(bad);
    await rejects(run(fakeDescriptor({ bytes: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex') }), { fetchImpl: serve(bytes).fetchImpl }), 'archive_layout_invalid');
    fs.rmSync(path.join(stage, 'extra'));
  });
  await check('an archive whose entry is a symlink is rejected', async () => {
    const dir = path.join(tmp, 'linkstage');
    fs.mkdirSync(dir);
    fs.symlinkSync('/bin/sh', path.join(dir, 'deskdive'));
    const link = path.join(tmp, 'link.tar.gz');
    execFileSync('tar', ['-czf', link, '-C', dir, 'deskdive']);
    const bytes = fs.readFileSync(link);
    await rejects(run(fakeDescriptor({ bytes: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex') }), { fetchImpl: serve(bytes).fetchImpl }), 'archive_entry_invalid');
  });
  await check('an extracted binary of the wrong size is rejected', async () => {
    const d = fakeDescriptor();
    d.targets['mac-arm64'].binaryBytes += 1;
    await rejects(run(d, { fetchImpl: serve(archiveBytes).fetchImpl }), 'binary_size_mismatch');
  });
  await check('an unverified target is refused unless explicitly allowed', async () => {
    await rejects(prepareDeskDiveTarget({
      descriptor: real, targetId: 'win-x64', outRoot: path.join(tmp, 'o'), cacheDir: path.join(tmp, 'c'), addonDir,
      fetchImpl: async () => { throw new Error('must not download'); },
    }), 'target_unverified');
  });

  if (process.argv.includes('--live')) {
    await check('live: real pinned archive prepares and runs', async () => {
      const id = process.arch === 'arm64' ? 'mac-arm64' : 'mac-x64';
      const result = await prepareDeskDiveTarget({ descriptor: real, targetId: id, outRoot: path.join(tmp, 'live'), cacheDir: path.join(tmp, 'live-cache'), addonDir });
      assert.equal(execFileSync(result.binaryPath, ['--version'], { encoding: 'utf8' }).trim(), `deskdive ${real.productVersion}`);
    });
  }
  console.log(`verify-deskdive: ${passed} checks passed`);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
