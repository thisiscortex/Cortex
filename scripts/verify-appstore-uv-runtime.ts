import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import * as tar from 'tar';
import { UV_TARGETS, MANAGED_UV_VERSION, ensureManagedUv, findManagedUv, ManagedUvError, type UvTarget } from '../lib/appstore/uv-runtime';
import { appStoreNodeEnvironment } from '../lib/appstore/node-runtime';

assert.deepEqual(Object.keys(UV_TARGETS).sort(), ['darwin-arm64', 'darwin-x64', 'win32-x64']);
for (const t of Object.values(UV_TARGETS)) assert.match(t.sha256, /^[0-9a-f]{64}$/);
await assert.rejects(() => ensureManagedUv({ platform: 'linux', arch: 'x64', dataDir: os.tmpdir() }), (e: unknown) => e instanceof ManagedUvError && e.code === 'uv_unsupported_platform');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-uv-runtime-'));
try {
  if (process.argv.includes('--live')) {
    const progress: string[] = [];
    const results = await Promise.all([1, 2, 3].map(() => ensureManagedUv({ dataDir: root, onProgress: (m) => progress.push(m) })));
    assert.equal(new Set(results.map((r) => r.uv)).size, 1);
    assert.equal(progress.filter((m) => m.startsWith('Downloading')).length, 1, 'downloaded once');
    const v = spawnSync(results[0].uv, ['--version'], { encoding: 'utf8', env: { PATH: '/usr/bin:/bin' } as unknown as NodeJS.ProcessEnv });
    assert(v.stdout.includes(MANAGED_UV_VERSION), v.stderr);
    const env = appStoreNodeEnvironment({ PATH: '/usr/bin:/bin', CORTEX_DATA_DIR: root } as unknown as NodeJS.ProcessEnv);
    assert.equal(spawnSync('uv', ['--version'], { encoding: 'utf8', env }).status, 0, 'bare uv resolves from the app PATH');
    assert.equal(env.CORTEX_APPSTORE_UV, results[0].uv);
    console.log(`Managed uv ${MANAGED_UV_VERSION} downloaded once for 3 concurrent callers and runs from the app PATH.`);
  } else if (process.platform !== 'win32') {
    const src = path.join(root, 'src', 'uv-test'); fs.mkdirSync(src, { recursive: true });
    fs.writeFileSync(path.join(src, 'uv'), `#!/bin/sh\necho "uv ${MANAGED_UV_VERSION}"\n`, { mode: 0o755 });
    const archive = path.join(root, 'fake.tar.gz');
    await tar.c({ gzip: true, file: archive, cwd: path.join(root, 'src') }, ['uv-test']);
    const body = fs.readFileSync(archive);
    const server = http.createServer((_q, res) => res.end(body)).listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const sha = crypto.createHash('sha256').update(body).digest('hex');
    const target = (s: string): UvTarget => ({ asset: 'fake.tar.gz', sha256: s, kind: 'tar.gz', windows: false });
    try {
      await assert.rejects(() => ensureManagedUv({ dataDir: root, baseUrl, targetOverride: target('0'.repeat(64)) }), (e: unknown) => e instanceof ManagedUvError && /checksum/.test((e as Error).message));
      assert.equal(findManagedUv({ dataDir: root, targetOverride: target(sha) }), null);
      assert.deepEqual(fs.readdirSync(path.join(root, 'runtimes', 'uv')), [], 'no staging leftovers');
      const ok = await ensureManagedUv({ dataDir: root, baseUrl, targetOverride: target(sha) });
      assert(fs.statSync(ok.uv).isFile());
      assert.equal(findManagedUv({ dataDir: root, targetOverride: target(sha) })?.uv, ok.uv);
    } finally { server.close(); }
    console.log('Managed uv pins (arm64, x64, win32-x64), unsupported platform, checksum rejection and install layout passed. Run with --live for the real download.');
  } else {
    console.log('Managed uv pins verified (offline fixture skipped on Windows).');
  }
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
