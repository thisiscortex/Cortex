'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

/** Node-API v8 is ABI-stable across the Node/Electron runtimes we ship. */
function buildNotificationPermission({ output, arch = process.arch } = {}) {
  if (process.platform !== 'darwin') return null;
  if (!['arm64', 'x64', 'universal'].includes(arch)) throw new Error('Unsupported notification adapter architecture.');
  const root = path.resolve(__dirname, '..');
  const source = path.join(root, 'native/notification-permission/permission.mm');
  const destination = output || path.join(root, 'native/notification-permission/build/permission.node');
  const cache = path.join(os.homedir(), 'Library/Caches/node-gyp');
  const candidates = [
    path.resolve(process.execPath, '../../include/node'),
    ...(fs.existsSync(cache) ? fs.readdirSync(cache).map(version => path.join(cache, version, 'include/node')) : []),
  ];
  let headers = candidates.find(candidate => fs.existsSync(path.join(candidate, 'node_api.h')));
  if (!headers) {
    execFileSync(process.execPath, [require.resolve('node-gyp/bin/node-gyp.js'), 'install'], { stdio: 'inherit' });
    headers = path.join(cache, process.versions.node, 'include/node');
  }
  if (!fs.existsSync(path.join(headers, 'node_api.h'))) throw new Error('Node-API headers unavailable.');
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  const sdkRoot = execFileSync('/usr/bin/xcrun', ['--sdk', 'macosx', '--show-sdk-path'], { encoding: 'utf8' }).trim();
  if (!path.isAbsolute(sdkRoot) || !fs.existsSync(sdkRoot)) throw new Error('Xcode macOS SDK unavailable.');
  const arches = arch === 'universal' ? ['arm64', 'x86_64'] : [arch === 'x64' ? 'x86_64' : arch];
  execFileSync('/usr/bin/xcrun', [
    '--sdk', 'macosx', 'clang++', '-std=c++17', '-fobjc-arc', '-dynamiclib', '-undefined', 'dynamic_lookup',
    '-mmacosx-version-min=11.0', ...arches.flatMap(value => ['-arch', value]),
    '-isysroot', sdkRoot,
    '-I', headers, '-framework', 'Foundation', '-framework', 'UserNotifications', source, '-o', destination,
  ], { stdio: 'inherit' });
  return destination;
}

if (require.main === module) buildNotificationPermission();
module.exports = { buildNotificationPermission };
