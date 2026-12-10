import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';

// Model two NTFS IDs that round to the same Number, on every test platform.
// Only stat identities are substituted; the production worker reads/parses a
// real descriptor and exercises its normal validation, cache and rotation paths.
const firstId = 9007199254740992n;
const secondId = firstId + 1n;
const rootId = 18446744073709551614n;
assert.equal(Number(firstId), Number(secondId));
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-file-identity-')));
const fixture = path.join(root, 'fixture.jsonl');
const wrapper = path.join(root, 'identity-worker.mjs');
const state = new SharedArrayBuffer(4);
const mode = new Int32Array(state);
const workerPath = path.resolve('scripts/session-transcripts/worker.mjs');
const parserArtifactSha256 = crypto.createHash('sha256')
  .update(fs.readFileSync(path.resolve('scripts/session-transcripts/generated/codex-parser.mjs'))).digest('hex');
let worker;
try {
  fs.writeFileSync(fixture, `${JSON.stringify({ type: 'response_item', payload: { id: 'identity-user', role: 'user', content: 'identity fixture' } })}\n`);
  fs.writeFileSync(wrapper, `
import fs from 'node:fs';
import { workerData } from 'node:worker_threads';
const state = new Int32Array(workerData.state);
const statSync = fs.statSync;
const fstatSync = fs.fstatSync;
const first = BigInt(workerData.firstId);
const second = first + 1n;
const root = BigInt(workerData.rootId);
const copy = (stat, ino, bigint) => Object.assign(Object.create(Object.getPrototypeOf(stat)), stat, {
  dev: bigint ? first : Number(first), ino: bigint ? ino : Number(ino),
});
fs.statSync = (target, options) => {
  const stat = statSync(target, options);
  if (target === workerData.root) return copy(stat, Atomics.load(state, 0) === 3 ? root - 1n : root, options?.bigint);
  if (target === workerData.fixture) return copy(stat, Atomics.load(state, 0) === 0 ? first : second, options?.bigint);
  return stat;
};
fs.fstatSync = (fd, options) => copy(fstatSync(fd, options), Atomics.load(state, 0) === 1 ? second : first, options?.bigint);
await import(workerData.workerUrl);
`);
  worker = new Worker(wrapper, { workerData: {
    state, firstId: firstId.toString(), rootId: rootId.toString(), root, fixture,
    workerUrl: pathToFileURL(workerPath).href,
  } });
  const receive = () => new Promise((resolve, reject) => {
    const timeout = setTimeout(() => { cleanup(); reject(new Error('File identity worker timed out.')); }, 5_000);
    const cleanup = () => { clearTimeout(timeout); worker.off('message', onMessage); worker.off('error', onError); };
    const onMessage = value => { cleanup(); resolve(value); };
    const onError = error => { cleanup(); reject(error); };
    worker.once('message', onMessage);
    worker.once('error', onError);
  });
  assert.deepEqual(await receive(), { protocolVersion: 6, type: 'ready' });
  const stat = fs.statSync(fixture);
  const revision = `${Number(firstId)}:${Number(firstId)}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;
  let sequence = 0;
  const request = async (ino = firstId.toString(), changes = {}, type = 'parse_digest') => {
    const response = receive();
    worker.postMessage({
      protocolVersion: 6, type, jobId: `identity-${sequence++}`, attempt: 0,
      maxBytes: 1024 * 1024, parserArtifactSha256,
      capability: {
        root: { realPath: root, dev: firstId.toString(), ino: rootId.toString(), ...changes.root },
        file: { realPath: fixture, dev: firstId.toString(), ino, size: stat.size,
          mtimeMs: stat.mtimeMs, ctimeMs: stat.ctimeMs, revision, ...changes.file },
      },
      ...changes.request,
    });
    return response;
  };
  const first = await request();
  assert.equal(first.type, 'parse_digest_result');
  assert.equal(first.messageCount, 1);
  assert.equal(first.cacheState, 'miss');
  assert.equal((await request()).cacheState, 'hit');

  for (const ino of [Number(firstId), '-1', '01', '+1', '1e16', ' 1', '0x10', '18446744073709551616', '9'.repeat(100)]) {
    assert.equal((await request(ino)).code, 'invalid_input', `Reject noncanonical/out-of-range identity ${ino}`);
  }
  assert.equal((await request(firstId.toString(), { root: { dev: Number(firstId) } })).code, 'invalid_input');
  assert.equal((await request(firstId.toString(), { request: { protocolVersion: 5 } })).code, 'invalid_input');
  assert.equal((await request(secondId.toString())).code, 'file_changed', 'Reject an adjacent exact ID even when its Number matches');

  Atomics.store(mode, 0, 1);
  assert.equal((await request()).code, 'file_changed', 'A warm cache cannot bypass exact path identity validation');
  const rotated = await request(secondId.toString());
  assert.equal(rotated.type, 'parse_digest_result');
  assert.equal(rotated.cacheState, 'miss', 'Colliding legacy numeric revisions must not share a cache entry');
  assert.equal(rotated.metrics.fallbackReason, 'rotation');
  assert.equal((await request(secondId.toString())).cacheState, 'hit');

  Atomics.store(mode, 0, 2);
  assert.equal((await request(secondId.toString(), {}, 'read')).code, 'file_changed', 'Descriptor identity must match the approved path identity');
  Atomics.store(mode, 0, 3);
  assert.equal((await request(secondId.toString())).code, 'file_changed', 'Root identity is also checked exactly');
  console.log('Session transcript exact 64-bit identity verification passed.');
} finally {
  if (worker) await worker.terminate();
  fs.rmSync(root, { recursive: true, force: true });
}
