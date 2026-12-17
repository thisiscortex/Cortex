import net from 'node:net';
import fs from 'node:fs';
import { encodeFrame, splitFrames } from './frame.mjs';

// Loopback transport for frame.mjs (PLAN.md step 9): a unix-socket server
// plus a one-shot request/reply client. The MCP servers still speak stdio;
// this is the wire format's first real transport, used by the daemon and
// any future socket consumer, and proven here by loopback tests.
export function startFrameServer(socketPath, { onFrame } = {}) {
  try { fs.rmSync(socketPath, { force: true }); } catch {}
  const server = net.createServer((socket) => {
    let pending = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      pending = Buffer.concat([pending, chunk]);
      let step;
      try {
        step = splitFrames(pending);
      } catch {
        socket.destroy();
        return;
      }
      pending = step.tail;
      for (const frame of step.frames) {
        try {
          onFrame?.(frame, (reply) => socket.write(encodeFrame(reply)));
        } catch {
          // A bad handler must not kill the socket.
        }
      }
    });
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(socketPath, () => resolve(server));
  });
}

export function sendFrame(socketPath, frame, { timeoutMs = 5000 } = {}) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(socketPath);
    let pending = Buffer.alloc(0);
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error('frame: reply timeout'));
    }, timeoutMs);
    socket.once('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    socket.on('data', (chunk) => {
      pending = Buffer.concat([pending, chunk]);
      try {
        const { frames } = splitFrames(pending);
        if (frames.length > 0) {
          clearTimeout(timer);
          socket.end();
          resolve(frames[0]);
        }
      } catch (err) {
        clearTimeout(timer);
        socket.destroy();
        reject(err);
      }
    });
    socket.write(encodeFrame(frame));
  });
}

export function closeFrameServer(server) {
  return new Promise((resolve) => server.close(() => resolve()));
}
