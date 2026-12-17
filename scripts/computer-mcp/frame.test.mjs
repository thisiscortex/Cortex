import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';

import {
  FRAME_HELLO,
  FRAME_RESULT,
  FRAME_SCREENSHOT,
  decodeFrame,
  encodeFrame,
  helloFrame,
  splitFrames,
} from './frame.mjs';

test('round-trips type, fields and raw payload', () => {
  const payload = randomBytes(256);
  const decoded = decodeFrame(encodeFrame({ type: FRAME_SCREENSHOT, fields: { display: 1 }, payload }));
  assert.equal(decoded.version, 1);
  assert.equal(decoded.type, FRAME_SCREENSHOT);
  assert.deepEqual(decoded.fields, { display: 1 });
  assert.ok(decoded.payload.equals(payload));
});

test('screenshot frame beats base64 JSON on size', () => {
  const payload = randomBytes(300_000);
  const framed = encodeFrame({ type: FRAME_SCREENSHOT, fields: { display: 1 }, payload });
  const jsonish = Buffer.byteLength(JSON.stringify({ data: payload.toString('base64') }), 'utf8');
  assert.ok(framed.length < jsonish * 0.8, `framed ${framed.length} vs json ${jsonish}`);
});

test('unknown metadata fields survive the round trip', () => {
  const decoded = decodeFrame(encodeFrame({ type: FRAME_RESULT, fields: { ok: true, future: [1, { two: 'three' }] } }));
  assert.deepEqual(decoded.fields, { ok: true, future: [1, { two: 'three' }] });
});

test('hello carries the capability manifest', () => {
  const decoded = decodeFrame(helloFrame({ screenshot: true, ax: false }));
  assert.equal(decoded.type, FRAME_HELLO);
  assert.deepEqual(decoded.fields, { capabilities: { screenshot: true, ax: false } });
});

test('truncated and corrupt frames fail closed', () => {
  const good = encodeFrame({ type: FRAME_RESULT, fields: { ok: true }, payload: randomBytes(16) });
  assert.throws(() => decodeFrame(good.subarray(0, 5)), /truncated/);
  assert.throws(() => decodeFrame(good.subarray(0, good.length - 3)), /truncated/);
  const badMagic = Buffer.from(good);
  badMagic[0] = 0x00;
  assert.throws(() => decodeFrame(badMagic), /magic/);
});

test('splitFrames parses a stream and keeps the tail', () => {
  const first = encodeFrame({ type: FRAME_RESULT, fields: { n: 1 } });
  const second = encodeFrame({ type: FRAME_SCREENSHOT, fields: {}, payload: randomBytes(32) });
  const partial = first.subarray(0, 10);
  const { frames, tail } = splitFrames(Buffer.concat([first, second, partial]));
  assert.equal(frames.length, 2);
  assert.deepEqual(frames[0].fields, { n: 1 });
  assert.equal(frames[1].type, FRAME_SCREENSHOT);
  assert.ok(tail.equals(partial));
});
