// Called before signing by electron-builder. Always compile the locked crate,
// never pick up a developer's SKYREVERSE_BIN override or stale staged copy.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

function buildWindowsSkyreverse(root, resourcesDir) {
  if (process.platform !== 'win32' || process.arch !== 'x64') {
    throw new Error('Build the Windows x64 Skyreverse client on a Windows x64 host.');
  }
  const cwd = path.join(root, 'native', 'skyreverse');
  const output = execFileSync('cargo', [
    'build', '--locked', '--release', '--bin', 'skyreverse', '--message-format=json-render-diagnostics',
  ], {
    cwd, windowsHide: true, encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 16 * 1024 * 1024,
    // audiopus_sys bundles a pre-3.5 CMake project. Scope compatibility to Cargo.
    env: { ...process.env, CMAKE_POLICY_VERSION_MINIMUM: process.env.CMAKE_POLICY_VERSION_MINIMUM || '3.5' },
  });
  const artifact = output.trim().split(/\r?\n/).map(line => JSON.parse(line))
    .find(event => event.reason === 'compiler-artifact' && event.target?.name === 'skyreverse' && event.executable);
  if (!artifact) throw new Error('Cargo did not produce skyreverse.exe');
  const bytes = fs.readFileSync(artifact.executable);
  const pe = bytes.readUInt32LE(0x3c);
  if (bytes.readUInt16LE(0) !== 0x5a4d || bytes.readUInt32LE(pe) !== 0x4550 || bytes.readUInt16LE(pe + 4) !== 0x8664) {
    throw new Error('Expected a Windows x64 Skyreverse executable.');
  }
  const dest = path.join(resourcesDir, 'skyreverse', 'skyreverse.exe');
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(artifact.executable, dest);
  const help = execFileSync(dest, ['--help'], { cwd: path.dirname(dest), encoding: 'utf8', windowsHide: true, timeout: 15000 });
  if (!help.includes('--daemon') || !help.includes('--socket')) throw new Error('Skyreverse daemon unavailable');
  console.log('afterPack: verified Skyreverse Windows x64');
}

module.exports = { buildWindowsSkyreverse };
