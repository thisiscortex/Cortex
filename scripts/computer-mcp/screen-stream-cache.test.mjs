import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  writeCacheFrame, writeHeartbeat, readCache, claimPublisherPid,
  publisherAlive, ensurePublisher, publisherSpawnEnv,
} from './screen-stream-cache.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stream-cache-test-'));
process.env.CORTEX_SCREEN_STREAM_DIR = dir;

test('warm frame round-trips through the cache', () => {
  assert.equal(readCache(), null);
  writeHeartbeat();
  // Heartbeat alone is not enough: no pixels yet.
  assert.equal(readCache(), null);
  assert.equal(writeCacheFrame({ digest: 'abc', bytes: Buffer.from('pixels') }), true);
  const hit = readCache();
  assert.ok(hit);
  assert.equal(hit.digest, 'abc');
  assert.equal(hit.bytes.toString(), 'pixels');
  assert.ok(hit.ageMs < 1500);
});

test('stale heartbeat reads as a miss', () => {
  fs.writeFileSync(path.join(dir, 'heartbeat.txt'), String(Date.now() - 60_000));
  assert.equal(readCache(1500), null);
});

test('publisher child boots node, not electron', () => {
  const env = publisherSpawnEnv({ PATH: '/usr/bin', FOO: 'bar' });
  assert.equal(env.ELECTRON_RUN_AS_NODE, '1');
  assert.equal(env.PATH, '/usr/bin');
  assert.equal(env.FOO, 'bar');
});

test('publisher lifecycle: claim, alive, kill, dead', async () => {
  assert.equal(publisherAlive(), false);
  // Claim a fake pid (our own) without starting a real publisher.
  claimPublisherPid();
  assert.equal(publisherAlive(), true);
  fs.rmSync(path.join(dir, 'publisher.pid'), { force: true });
  assert.equal(publisherAlive(), false);
});

test('ensurePublisher starts a real publisher process', async () => {
  const status = ensurePublisher({ ttlSec: 35, fps: 1 });
  assert.ok(status === 'already-running' || status === 'started');
  // Give the detached runner a moment to claim its pidfile.
  let alive = false;
  for (let i = 0; i < 50 && !alive; i += 1) {
    await new Promise((r) => setTimeout(r, 100));
    alive = publisherAlive();
  }
  assert.equal(alive, true);
  const pid = Number(fs.readFileSync(path.join(dir, 'publisher.pid'), 'utf8').trim());
  try { process.kill(pid, 'SIGTERM'); } catch {}
  // The pidfile is stale now: the runner is gone.
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(publisherAlive(), false);
});
