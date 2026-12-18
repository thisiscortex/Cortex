'use strict';
// Locates and checks the DeskDive binary that ships inside the app
// (scripts/prepare-deskdive.mjs stages it, electron-builder bundles it under
// <resources>/deskdive). Pure and injectable so it runs in Electron main, in a
// plain Node MCP proxy and in tests. There is nothing to install or uninstall.
//
// Integrity: the archive sha256 is proven at build time. electron-builder
// re-signs the binary with the app identity, so its bytes differ from the pin
// and a runtime hash would be wrong; instead check the code signature (packaged
// macOS) and that the binary reports the pinned version.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const VERSION_TIMEOUT_MS = 5000;

function targetIdFor(platform, arch) {
  const osName = platform === 'darwin' ? 'mac' : platform === 'win32' ? 'win' : null;
  if (!osName || (arch !== 'arm64' && arch !== 'x64')) return null;
  return `${osName}-${arch}`;
}

function readDescriptor(descriptorPath, fsImpl) {
  try {
    const descriptor = JSON.parse(fsImpl.readFileSync(descriptorPath, 'utf8'));
    return descriptor && descriptor.schemaVersion === 1 && descriptor.targets ? descriptor : null;
  } catch { return null; }
}

/**
 * @param {object} options
 * @param {boolean} options.isPackaged   app.isPackaged
 * @param {string}  options.resourcesPath process.resourcesPath (packaged)
 * @param {string}  options.repoRoot      checkout root (development)
 * @returns {{ok:boolean, binaryPath:string|null, targetId:string|null, version:string|null,
 *            verification:string|null, signature:'valid'|'invalid'|'unchecked', problems:string[]}}
 */
function resolveDeskDive(options = {}) {
  const {
    isPackaged = false,
    resourcesPath = '',
    repoRoot = path.resolve(__dirname, '..'),
    platform = process.platform,
    arch = process.arch,
    env = process.env,
    fsImpl = fs,
    exec = (file, args, opts) => execFileSync(file, args, opts),
  } = options;
  const result = { ok: false, binaryPath: null, targetId: null, version: null, verification: null, signature: 'unchecked', problems: [] };
  const problem = (code) => { result.problems.push(code); return result; };

  const targetId = targetIdFor(platform, arch);
  if (!targetId) return problem('platform_unsupported');
  result.targetId = targetId;

  const descriptorPath = isPackaged
    ? path.join(resourcesPath, 'standalone', 'addons', 'deskdive', 'runtime-descriptor.json')
    : path.join(repoRoot, 'addons', 'deskdive', 'runtime-descriptor.json');
  const descriptor = readDescriptor(descriptorPath, fsImpl);
  if (!descriptor) return problem('descriptor_unreadable');
  const target = descriptor.targets[targetId];
  if (!target) return problem('target_not_pinned');
  result.verification = target.verification;

  // A packaged app never honors an environment override: it would let any
  // process that can set Cortex's environment choose which binary controls the desktop.
  const override = !isPackaged && typeof env.CORTEX_DESKDIVE_BIN === 'string' ? env.CORTEX_DESKDIVE_BIN : '';
  const candidate = override && path.isAbsolute(override)
    ? override
    : isPackaged
      ? path.join(resourcesPath, 'deskdive', target.binaryName)
      : path.join(repoRoot, 'build-resources', 'deskdive', targetId, target.binaryName);

  let stat;
  try { stat = fsImpl.lstatSync(candidate); } catch { return problem('binary_missing'); }
  if (stat.isSymbolicLink() || !stat.isFile()) return problem('binary_not_regular_file');
  if (platform !== 'win32') {
    try { fsImpl.accessSync(candidate, fs.constants.X_OK); } catch { return problem('binary_not_executable'); }
  }
  result.binaryPath = candidate;

  if (platform === 'darwin' && isPackaged) {
    try {
      exec('/usr/bin/codesign', ['--verify', '--strict', candidate], { stdio: 'ignore', timeout: 10000 });
      result.signature = 'valid';
    } catch {
      result.signature = 'invalid';
      return problem('signature_invalid');
    }
  }

  let output = '';
  try {
    output = String(exec(candidate, ['--version'], { encoding: 'utf8', timeout: VERSION_TIMEOUT_MS, stdio: ['ignore', 'pipe', 'ignore'] })).trim();
  } catch { return problem('version_probe_failed'); }
  const match = /^deskdive (\d+\.\d+\.\d+)$/.exec(output);
  if (!match) return problem('version_output_unrecognized');
  result.version = match[1];
  if (match[1] !== descriptor.productVersion) return problem('version_mismatch');

  result.ok = true;
  return result;
}

module.exports = { resolveDeskDive, targetIdFor };
