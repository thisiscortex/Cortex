import net from 'node:net';
import fs from 'node:fs';
import { execFile } from 'node:child_process';
import { encodeFrame, splitFrames, FRAME_SCREENSHOT } from './frame.mjs';
import { createScreenshotGate, screenshotKey } from './screenshot-gate.mjs';

// Skydive-style screen stream (ground truth from its own artifacts):
// - No video-codec stream protocol exists in the driver, Sky docs, or CUA
//   service binary. The observation protocol IS rapid state + screenshot
//   polling (one Skydive session: 330 waits + 110 js calls) with diff-first
//   AX trees ("listing only the elements that were removed, added, or
//   changed") and screenshots on demand.
// - This module turns that poll loop into a real publish/subscribe stream:
//   the publisher captures at N fps, the change gate decides full-frame vs
//   short unchanged-marker, and frames go out over frame-transport framing.

function defaultCapture() {
  return new Promise((resolve) => {
    if (process.platform !== 'darwin') return resolve(null);
    const tmp = `/tmp/stream-frame-${process.pid}.jpg`;
    execFile('screencapture', ['-x', '-t', 'jpg', '-m', tmp], { timeout: 10000 }, () => {
      try {
        const bytes = fs.readFileSync(tmp);
        resolve(bytes);
      } catch {
        resolve(null);
      } finally {
        try { fs.rmSync(tmp, { force: true }); } catch {}
      }
    });
  });
}

export function startScreenStream(socketPath, {
  fps = 2,
  capture = defaultCapture,
  key = screenshotKey({}),
  onError = () => {},
  onTick = null,
} = {}) {
  try { fs.rmSync(socketPath, { force: true }); } catch {}
  const gate = createScreenshotGate();
  const clients = new Set();
  let stopped = false;
  let timer = null;
  let tick = 0;

  const server = net.createServer((socket) => {
    clients.add(socket);
    socket.on('close', () => clients.delete(socket));
    socket.on('error', () => clients.delete(socket));
  });

  function broadcast(frame) {
    const bytes = encodeFrame(frame);
    for (const socket of clients) {
      try { socket.write(bytes); } catch { clients.delete(socket); }
    }
  }

  async function poll() {
    if (stopped) return;
    tick += 1;
    let bytes = null;
    try {
      bytes = await capture(tick);
    } catch (err) {
      onError(err);
    }
    if (bytes && bytes.length > 0) {
      const decision = gate.check(key, bytes);
      if (decision.changed) {
        broadcast({ type: FRAME_SCREENSHOT, fields: { digest: decision.digest, tick }, payload: bytes });
      } else {
        broadcast({ type: FRAME_SCREENSHOT, fields: { unchanged: true, digest: decision.digest, tick } });
      }
      try {
        onTick?.({ tick, digest: decision.digest, changed: decision.changed, bytes: decision.changed ? bytes : null });
      } catch (err) {
        onError(err);
      }
    }
    if (!stopped) timer = setTimeout(poll, Math.max(50, Math.floor(1000 / fps)));
  }

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(socketPath, () => {
      timer = setTimeout(poll, 0);
      resolve({
        server,
        get ticks() { return tick; },
        get subscribers() { return clients.size; },
        async stop() {
          stopped = true;
          if (timer) clearTimeout(timer);
          for (const socket of clients) { try { socket.destroy(); } catch {} }
          clients.clear();
          await new Promise((done) => server.close(() => done()));
        },
      });
    });
  });
}

export function subscribeScreenStream(socketPath, onFrame) {
  const socket = net.createConnection(socketPath);
  let pending = Buffer.alloc(0);
  socket.on('data', (chunk) => {
    pending = Buffer.concat([pending, chunk]);
    try {
      const { frames, tail } = splitFrames(pending);
      pending = tail;
      for (const frame of frames) {
        try { onFrame?.(frame); } catch {}
      }
    } catch {
      socket.destroy();
    }
  });
  return {
    socket,
    close() { try { socket.end(); } catch {} },
  };
}
