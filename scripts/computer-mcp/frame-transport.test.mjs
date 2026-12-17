import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { encodeFrame, helloFrame, FRAME_HELLO, FRAME_SCREENSHOT, FRAME_RESULT } from './frame.mjs';
import { startFrameServer, sendFrame, closeFrameServer } from './frame-transport.mjs';

function socketPath(tag) {
  return path.join(os.tmpdir(), `frame-test-${process.pid}-${tag}.sock`);
}

test('HELLO round-trip over a real unix socket', async () => {
  const sock = socketPath('hello');
  const server = await startFrameServer(sock, {
    onFrame: (frame, reply) => {
      assert.equal(frame.type, FRAME_HELLO);
      reply({ type: FRAME_HELLO, fields: { capabilities: frame.fields.capabilities } });
    },
  });
  try {
    const reply = await sendFrame(sock, { type: FRAME_HELLO, fields: { capabilities: { shots: true } } });
    assert.equal(reply.type, FRAME_HELLO);
    assert.deepEqual(reply.fields.capabilities, { shots: true });
  } finally {
    await closeFrameServer(server);
  }
});

test('a frame split across two TCP chunks still arrives whole', async () => {
  const sock = socketPath('split');
  const received = [];
  const server = await startFrameServer(sock, {
    onFrame: (frame, reply) => {
      received.push(frame);
      reply({ type: FRAME_RESULT, fields: { ok: true } });
    },
  });
  try {
    const raw = await new Promise((resolve, reject) => {
      const socket = net.createConnection(sock);
      let pending = Buffer.alloc(0);
      socket.on('data', (chunk) => { pending = Buffer.concat([pending, chunk]); });
      socket.once('error', reject);
      const bytes = helloFrame({ shots: true });
      const half = Math.floor(bytes.length / 2);
      socket.write(bytes.subarray(0, half));
      setTimeout(() => socket.write(bytes.subarray(half)), 20);
      setTimeout(() => { socket.end(); resolve(pending); }, 300);
    });
    assert.equal(received.length, 1);
    assert.equal(received[0].type, FRAME_HELLO);
    assert.ok(raw.length > 0, 'server replied');
  } finally {
    await closeFrameServer(server);
  }
});

test('screenshot marker frame survives the loopback', async () => {
  const sock = socketPath('shot');
  const server = await startFrameServer(sock, {
    onFrame: (frame, reply) => {
      reply({ type: FRAME_RESULT, fields: { seen: frame.type, digest: frame.fields.digest } });
    },
  });
  try {
    const reply = await sendFrame(sock, {
      type: FRAME_SCREENSHOT,
      fields: { digest: 'abc123', backend: 'nutjs' },
    });
    assert.equal(reply.type, FRAME_RESULT);
    assert.equal(reply.fields.seen, FRAME_SCREENSHOT);
    assert.equal(reply.fields.digest, 'abc123');
  } finally {
    await closeFrameServer(server);
  }
});
