import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as tar from 'tar';
import { PYTHON_TARGETS, MANAGED_PYTHON_VERSION, ensureManagedPython, findManagedPython, ManagedPythonError } from '../lib/appstore/python-runtime';

// 1. every supported target is pinned: Apple Silicon, Intel Mac, Windows x64
assert.deepEqual(Object.keys(PYTHON_TARGETS).sort(), ['darwin-arm64', 'darwin-x64', 'win32-x64']);
for (const t of Object.values(PYTHON_TARGETS)) assert.match(t.sha256, /^[0-9a-f]{64}$/);
await assert.rejects(() => ensureManagedPython({ platform: 'linux', arch: 'x64', dataDir: os.tmpdir() }), (e: unknown) => e instanceof ManagedPythonError && e.code === 'python_unsupported_platform');

const live = process.argv.includes('--live');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-python-runtime-'));
try {
  if (live) {
    // Real download of the pinned archive for THIS machine, 3 apps at once.
    const progress: string[] = [];
    let shared = 0;
    const results = await Promise.all([1, 2, 3].map(() => ensureManagedPython({ dataDir: root, onProgress: (m) => progress.push(m), onShared: () => { shared += 1; } })));
    assert.equal(new Set(results.map((r) => r.pythonBin)).size, 1);
    assert.equal(progress.filter((m) => m.startsWith('Downloading')).length, 1, 'downloaded exactly once');
    assert.equal(shared, 2);
    const v = spawnSync(results[0].pythonBin, ['-c', 'import sys,ssl,sqlite3;print(sys.version.split()[0])'], { encoding: 'utf8' });
    assert.equal(v.stdout.trim(), MANAGED_PYTHON_VERSION, v.stderr);
    assert(findManagedPython({ dataDir: root }));
    console.log(`Managed Python ${MANAGED_PYTHON_VERSION} downloaded once for 3 concurrent callers and runs (ssl, sqlite3).`);
  } else {
    // Offline: a fake archive with the right shape, served locally; wrong checksum must be rejected.
    const key = `${process.platform}-${process.arch}`;
    const target = PYTHON_TARGETS[key];
    if (target) {
      const src = fs.mkdtempSync(path.join(root, 'src-'));
      const binRel = target.bin.split('/');
      fs.mkdirSync(path.join(src, 'python', ...binRel.slice(0, -1)), { recursive: true });
      fs.writeFileSync(path.join(src, 'python', ...binRel), `#!/bin/sh\necho "Python ${MANAGED_PYTHON_VERSION}"\n`, { mode: 0o755 });
      const archive = path.join(root, 'fake.tar.gz');
      await tar.c({ gzip: true, file: archive, cwd: src }, ['python']);
      const body = fs.readFileSync(archive);
      const server = http.createServer((_req, res) => { res.end(body); }).listen(0, '127.0.0.1');
      await new Promise((r) => server.once('listening', r));
      const baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
      try {
        // checksum mismatch (the fake is not the pinned archive) must be refused and leave nothing behind
        await assert.rejects(() => ensureManagedPython({ dataDir: root, baseUrl }), (e: unknown) => e instanceof ManagedPythonError && e.code === 'python_download_failed' && /checksum/.test(e.message));
        assert.equal(findManagedPython({ dataDir: root }), null);
        assert.deepEqual(fs.readdirSync(path.join(root, 'runtimes', 'python')), [], 'no staging leftovers');
        assert.equal(crypto.createHash('sha256').update(body).digest('hex') === target.sha256, false);
      } finally { server.close(); }
    }
    console.log('Managed Python pins (arm64, x64, win32-x64), unsupported-platform error and checksum rejection passed. Run with --live for the real download.');
  }
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
