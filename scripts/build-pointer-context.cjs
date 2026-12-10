'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

// Same toolchain contract as build-claude-desktop-bridge.cjs. ScreenCaptureKit is
// weak-linked: the addon loads on macOS 11–13 and its capture op reports
// capture_unavailable there instead of failing to load.
function buildPointerContext({ output, arch = process.arch } = {}) {
  if (process.platform !== 'darwin') return null;
  if (!['arm64', 'x64', 'universal'].includes(arch)) throw new Error('Unsupported pointer-context architecture.');
  const root = path.resolve(__dirname, '..');
  const source = path.join(root, 'native/pointer-context/pointer.mm');
  const destination = output || path.join(root, 'native/pointer-context/build/pointer.node');
  const cache = path.join(os.homedir(), 'Library/Caches/node-gyp');
  const candidates = [path.resolve(process.execPath, '../../include/node'),
    ...(fs.existsSync(cache) ? fs.readdirSync(cache).map(version => path.join(cache, version, 'include/node')) : [])];
  const headers = candidates.find(candidate => fs.existsSync(path.join(candidate, 'node_api.h')));
  if (!headers) throw new Error('Node-API headers unavailable; install the qualified Node 22 development runtime.');
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  const staged = `${destination}.${process.pid}.tmp`;
  const sdkRoot = execFileSync('/usr/bin/xcrun', ['--sdk', 'macosx', '--show-sdk-path'], { encoding: 'utf8' }).trim();
  if (!path.isAbsolute(sdkRoot) || !fs.existsSync(sdkRoot)) throw new Error('Xcode macOS SDK unavailable.');
  const arches = arch === 'universal' ? ['arm64', 'x86_64'] : [arch === 'x64' ? 'x86_64' : arch];
  try {
    execFileSync('/usr/bin/xcrun', ['--sdk', 'macosx', 'clang++', '-std=c++17', '-fobjc-arc', '-dynamiclib', '-undefined', 'dynamic_lookup',
      '-mmacosx-version-min=11.0', '-Wall', '-Wunguarded-availability-new', '-Werror=unguarded-availability-new',
      ...arches.flatMap(value => ['-arch', value]), '-isysroot', sdkRoot, '-I', headers,
      '-framework', 'Foundation', '-framework', 'AppKit', '-framework', 'ApplicationServices', '-framework', 'CoreGraphics',
      '-framework', 'ImageIO', '-weak_framework', 'ScreenCaptureKit', source, '-o', staged], { stdio: 'inherit' });
    fs.renameSync(staged, destination);
  } finally { fs.rmSync(staged, { force: true }); }
  return destination;
}
if (require.main === module) console.log(buildPointerContext());
module.exports = { buildPointerContext };
