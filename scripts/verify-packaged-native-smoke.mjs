// Invoked by packaged Electron as Node, so native ABI and resolution are real.
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';

const [app, arch] = process.argv.slice(2);
assert.equal(process.arch, arch);
const resources = path.resolve(app, 'Contents', 'Resources');
const require = createRequire(path.join(resources, 'app.asar', 'package.json'));
const pty = require('node-pty');
const terminal = pty.spawn('/bin/sh', ['-c', 'printf CORTEX_INTEL_PTY_OK'], { cols: 80, rows: 24, env: process.env });
await new Promise((resolve, reject) => {
  let output = '';
  const timeout = setTimeout(() => { terminal.kill(); reject(new Error('PTY smoke timed out')); }, 10_000);
  terminal.onData((data) => { output += data; });
  terminal.onExit(({ exitCode }) => {
    clearTimeout(timeout);
    try { assert.equal(exitCode, 0); assert.match(output, /CORTEX_INTEL_PTY_OK/); resolve(); } catch (error) { reject(error); }
  });
});
const serverRequire = createRequire(path.join(resources, 'standalone', 'server.js'));
const png = await serverRequire('sharp')({ create: { width: 2, height: 2, channels: 4, background: '#123456' } }).png().toBuffer();
assert.equal((await serverRequire('sharp')(png).metadata()).width, 2);
console.log(`Packaged ${arch}: node-pty + sharp PASS`);
