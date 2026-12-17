import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { FRAME_SCREENSHOT } from './frame.mjs';
import { startScreenStream, subscribeScreenStream } from './screen-stream.mjs';

function socketPath(tag) {
  return path.join(os.tmpdir(), `stream-test-${process.pid}-${tag}.sock`);
}

function collect(subscriberTarget, count, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const frames = [];
    const sub = subscribeScreenStream(subscriberTarget, (frame) => {
      frames.push(frame);
      if (frames.length >= count) {
        clearTimeout(timer);
        sub.close();
        resolve(frames);
      }
    });
    const timer = setTimeout(() => {
      sub.close();
      reject(new Error(`only got ${frames.length}/${count} frames`));
    }, timeoutMs);
  });
}

test('unchanged pixels stream as markers, changed pixels as full frames', async () => {
  const sock = socketPath('gate');
  // X, X (marker), Y (full), Y (marker), then repeats Y (markers)
  const blobs = [Buffer.from('X-pixels'), Buffer.from('X-pixels'), Buffer.from('Y-pixels'), Buffer.from('Y-pixels')];
  const stream = await startScreenStream(sock, {
    fps: 50,
    capture: async (tick) => blobs[Math.min(tick - 1, blobs.length - 1)],
  });
  try {
    // The subscriber may join mid-stream; assert the pattern, not positions:
    // every full frame is followed by a marker carrying the same digest.
    const frames = await collect(sock, 6);
    for (const f of frames) assert.equal(f.type, FRAME_SCREENSHOT);
    const fullIdx = frames.findIndex((f) => f.payload.length > 0);
    assert.ok(fullIdx >= 0, 'stream contains a full frame');
    assert.ok(fullIdx + 1 < frames.length, 'a marker follows the full frame');
    const marker = frames[fullIdx + 1];
    assert.equal(marker.fields.unchanged, true);
    assert.equal(marker.payload.length, 0);
    assert.equal(marker.fields.digest, frames[fullIdx].fields.digest);
  } finally {
    await stream.stop();
  }
});

test('slow subscriber still gets whole frames (no split corruption)', async () => {
  const sock = socketPath('big');
  // Every tick differs, so every frame is full no matter when we join.
  const stream = await startScreenStream(sock, {
    fps: 50,
    capture: async (tick) => {
      const body = Buffer.alloc(200_000, 7);
      body.writeUInt32BE(tick, 0);
      return body;
    },
  });
  try {
    const frames = await collect(sock, 3);
    for (const f of frames) {
      assert.equal(f.type, FRAME_SCREENSHOT);
      assert.equal(f.payload.length, 200_000);
    }
    const ticks = frames.map((f) => f.payload.readUInt32BE(0));
    assert.ok(ticks[1] > ticks[0] && ticks[2] > ticks[1], 'frames arrive in tick order');
  } finally {
    await stream.stop();
  }
});
