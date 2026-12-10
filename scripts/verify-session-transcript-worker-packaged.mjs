#!/usr/bin/env node

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';

const standaloneRootArg = process.argv[2];
assert(standaloneRootArg, 'Pass the standalone root explicitly.');
const standaloneRoot = path.resolve(standaloneRootArg);
const workerPath = path.join(standaloneRoot, 'scripts', 'session-transcripts', 'worker.mjs');
assert(fs.lstatSync(workerPath).isFile(), 'Packaged standalone worker script is missing.');
assert(!fs.lstatSync(workerPath).isSymbolicLink(), 'Packaged standalone worker script must not be a symbolic link.');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-session-worker-packaged-'));
try {
  const fixture = path.join(root, 'fixture.jsonl');
  const text = 'packaged fixture\n';
  fs.writeFileSync(fixture, text);
  const result = await new Promise((resolve, reject) => {
    const worker = new Worker(workerPath, { env: {} });
    const timer = setTimeout(() => {
      void worker.terminate();
      reject(new Error('Packaged worker timed out.'));
    }, 5_000);
    worker.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    worker.on('message', (value) => {
      if (value?.protocolVersion === 6 && value?.type === 'ready') {
        const stat = fs.statSync(fixture);
        const identity = fs.statSync(fixture, { bigint: true });
        const realRoot = fs.realpathSync(root);
        const realFixture = fs.realpathSync(fixture);
        const rootStat = fs.statSync(realRoot, { bigint: true });
        worker.postMessage({
          protocolVersion: 6,
          type: 'read',
          jobId: 'packaged-fixture',
          attempt: 0,
          maxBytes: 1024,
          capability: {
            root: { realPath: realRoot, dev: rootStat.dev.toString(), ino: rootStat.ino.toString() },
            file: {
              realPath: realFixture,
              dev: identity.dev.toString(),
              ino: identity.ino.toString(),
              size: stat.size,
              mtimeMs: stat.mtimeMs,
              ctimeMs: stat.ctimeMs,
              revision: `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`,
            },
          },
        });
        return;
      }
      clearTimeout(timer);
      Promise.resolve(worker.terminate()).then(() => resolve(value), reject);
    });
  });
  assert.equal(result.protocolVersion, 6);
  assert.equal(result.type, 'result');
  assert.equal(result.jobId, 'packaged-fixture');
  assert.equal(result.attempt, 0);
  assert.equal(result.bytes, Buffer.byteLength(text));
  assert.equal(result.sha256, crypto.createHash('sha256').update(text).digest('hex'));
  assert.equal(result.lineCount, 1);
  assert.match(result.fileRevision, /^\d+:\d+:\d+:/);
  console.log(`Packaged session transcript worker verification passed from ${standaloneRoot} (Node ${process.version}; Electron ${process.versions.electron || 'not-present'}).`);
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
