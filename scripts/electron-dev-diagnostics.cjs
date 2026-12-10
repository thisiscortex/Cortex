'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { isNativeError } = require('node:util').types;

function installDevDiagnostics(filePath) {
  const key = Symbol.for('cortex.dev.exception-diagnostics');
  if (!filePath || process[key]) return;
  process[key] = true;
  let recorded = 0;
  let reporting = false;
  process.on('uncaughtExceptionMonitor', (error, origin) => {
    if (reporting || recorded >= 16) return;
    reporting = true;
    try {
      recorded++;
      const native = isNativeError(error);
      const code = native ? Object.getOwnPropertyDescriptor(error, 'code')?.value : undefined;
      const message = native ? Object.getOwnPropertyDescriptor(error, 'message')?.value : undefined;
      const name = native ? Object.getOwnPropertyDescriptor(error, 'name')?.value
        ?? Object.getOwnPropertyDescriptor(Object.getPrototypeOf(error), 'name')?.value : undefined;
      // Never invoke a lazy stack getter/custom inspector in an exception
      // monitor. That can be the failing path itself or mutate the error stack.
      const stack = native ? Object.getOwnPropertyDescriptor(error, 'stack')?.value : undefined;
      const frames = typeof stack === 'string' ? stack.split('\n').slice(1)
        .filter(line => /^\s*at /.test(line))
        .map(line => line.match(/((?:file:\/\/)?(?:\/|[A-Za-z]:[\\/])[^()\r\n]*:\d+:\d+)\)?$/)?.[1])
        .filter(frame => frame && !/[?#]/.test(frame)).slice(0, 12).map(frame => frame.slice(0, 512)) : [];
      fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
      const record = JSON.stringify({
        time: new Date().toISOString(), pid: process.pid, origin,
        errorType: typeof name === 'string' && /^(?:[A-Za-z]+)?Error$/.test(name) ? name : 'unknown',
        code: typeof code === 'string' && /^[A-Z0-9_]{1,64}$/.test(code) ? code : null,
        messageDigest: typeof message === 'string' ? createHash('sha256').update(message.slice(0, 4096)).digest('hex') : null,
        frames,
      }) + '\n';
      const fd = fs.openSync(filePath, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_APPEND | (fs.constants.O_NOFOLLOW || 0), 0o600);
      try {
        const stat = fs.fstatSync(fd);
        if (!stat.isFile() || stat.size + Buffer.byteLength(record, 'utf8') > 65536) return;
        fs.writeSync(fd, record);
      } finally { fs.closeSync(fd); }
    } catch { /* Reporting failure must not recurse into the broken logger. */ }
    finally { reporting = false; }
  });
}

/**
 * Keep a dead stdout/stderr from becoming an exception loop.
 *
 * When whatever reads the dev server's output goes away — a closed terminal, or
 * a tool session that launched the app and then ended — every later write fails
 * with EPIPE. With no `error` listener that surfaces as `uncaughtException`, and
 * Next's handler for it calls `console.error`, which writes to the same dead
 * stream and fails again. Each turn also source-maps the error stack, so the
 * loop pins the event loop, balloons the heap and stops the server answering.
 * Reproduced at roughly 47,000 exceptions in 1.5 s against a Next-like handler.
 *
 * A log stream that can no longer be written has no recovery path, and
 * re-raising its failure is exactly what feeds the loop, so failures on these
 * two streams are absorbed. Output that cannot be delivered is dropped.
 */
function installStdioPipeGuard(streams = [process.stdout, process.stderr]) {
  const key = Symbol.for('cortex.dev.stdio-pipe-guard');
  if (process[key]) return;
  process[key] = true;
  for (const stream of streams) {
    if (!stream || typeof stream.on !== 'function') continue;
    stream.on('error', () => { /* The reader is gone; see above. */ });
  }
}

module.exports = { installDevDiagnostics, installStdioPipeGuard };
installStdioPipeGuard();
installDevDiagnostics(process.env.CORTEX_DEV_DIAGNOSTIC_FILE);
