// Disk-only "is the driver installed, and where's its executable" resolver
// for Electron's main process (Stage C). Independent CJS port of the same
// receipt+pin+expected-paths check as lib/cua-driver/doctor.ts's
// isCuaDriverInstalled() (TypeScript, Next server) and
// scripts/computer-mcp/cua-capability.mjs's resolveCuaCapability() (ESM, MCP
// server) -- each runtime/trust boundary gets its own copy rather than a
// shared module (D2 in plans/cortex-chat-hud/08-cua-driver-integration.md).

'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

function safeReadFile(filePath, maxBytes) {
  try {
    const stat = fs.lstatSync(filePath);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > maxBytes) return null;
    return fs.readFileSync(filePath);
  } catch {
    return null;
  }
}

function safeReadJson(filePath, maxBytes) {
  const bytes = safeReadFile(filePath, maxBytes);
  if (!bytes) return null;
  try {
    return JSON.parse(bytes.toString('utf8'));
  } catch {
    return null;
  }
}

function receiptPayload(receipt) {
  return JSON.stringify({
    schemaVersion: receipt.schemaVersion,
    product: receipt.product,
    descriptorId: receipt.descriptorId,
    productVersion: receipt.productVersion,
    runtimeRevision: receipt.runtimeRevision,
    targetId: receipt.targetId,
    artifactSha256: receipt.artifactSha256,
    installRoot: receipt.installRoot,
    driverHost: receipt.driverHost,
    installedAt: receipt.installedAt,
  });
}

function cuaDriverTargetId() {
  if (process.platform === 'darwin' && process.arch === 'arm64') return 'darwin-arm64';
  if (process.platform === 'darwin' && process.arch === 'x64') return 'darwin-x64';
  if (process.platform === 'linux' && process.arch === 'x64') return 'linux-x64';
  if (process.platform === 'win32' && process.arch === 'x64') return 'win32-x64';
  if (process.platform === 'win32' && process.arch === 'arm64') return 'win32-arm64';
  return null;
}

/**
 * @param {object} options
 * @param {string} options.driverRoot CUA_DRIVER_ROOT
 * @param {string} options.receiptKeyFile CUA_DRIVER_INSTALL_RECEIPT_KEY_FILE
 * @param {string} options.descriptorFile absolute path to the bundled runtime-descriptor.json
 * @returns {{ installed: boolean, driverExecutable: string | null, descriptorId: string | null }}
 */
function resolveCuaDriverInstall({ driverRoot, receiptKeyFile, descriptorFile }) {
  const targetId = cuaDriverTargetId();
  if (!targetId) return { installed: false, driverExecutable: null, descriptorId: null };
  const descriptor = safeReadJson(descriptorFile, 256 * 1024);
  const target = descriptor && descriptor.targets ? descriptor.targets[targetId] : null;
  if (!target || target.status !== 'active') return { installed: false, driverExecutable: null, descriptorId: descriptor?.descriptorId || null };

  const pin = safeReadJson(path.join(driverRoot, 'active.json'), 64 * 1024);
  const receipt = safeReadJson(path.join(driverRoot, 'receipts', `${descriptor.descriptorId}.json`), 64 * 1024);
  const key = safeReadFile(receiptKeyFile, 128);
  if (
    !pin || !receipt || !key || key.length !== 32
    || pin.descriptorId !== descriptor.descriptorId || pin.targetId !== targetId
    || receipt.descriptorId !== descriptor.descriptorId || receipt.targetId !== targetId
    || receipt.artifactSha256 !== target.artifact.sha256
  ) {
    return { installed: false, driverExecutable: null, descriptorId: descriptor.descriptorId };
  }
  const expected = Buffer.from(crypto.createHmac('sha256', key).update(receiptPayload(receipt)).digest('hex'), 'hex');
  const actual = Buffer.from(receipt.authTag || '', 'hex');
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) {
    return { installed: false, driverExecutable: null, descriptorId: descriptor.descriptorId };
  }
  const installRoot = path.resolve(driverRoot, 'installs', descriptor.descriptorId);
  if (path.resolve(pin.installRoot || '') !== installRoot || path.resolve(receipt.installRoot || '') !== installRoot) {
    return { installed: false, driverExecutable: null, descriptorId: descriptor.descriptorId };
  }
  const allExpectedPathsPresent = target.expectedInstalledPaths.every((relative) => {
    const candidate = path.resolve(installRoot, ...relative.split('/'));
    if (!candidate.startsWith(`${installRoot}${path.sep}`)) return false;
    try {
      const stat = fs.lstatSync(candidate);
      return (stat.isFile() || stat.isDirectory()) && !stat.isSymbolicLink();
    } catch {
      return false;
    }
  });
  if (!allExpectedPathsPresent) return { installed: false, driverExecutable: null, descriptorId: descriptor.descriptorId };

  const driverExecutable = path.resolve(installRoot, ...target.probe.relativeExecutable.split('/'));
  return {
    installed: true,
    driverExecutable,
    driverBinary: resolveEmbeddedBinary(installRoot, target) || driverExecutable,
    descriptorId: descriptor.descriptorId,
  };
}

/**
 * The plain CLI binary, as opposed to the copy nested inside `CuaDriver.app`.
 * `probe.relativeExecutable` points at the app-bundle copy because that is
 * what the installer probes; the embedded host in electron/cua-driver-main.js
 * wants the bare executable instead, since the daemon is now a child of
 * Electron and takes its TCC identity from `--host-bundle-id`, not from an
 * app bundle of its own.
 *
 * Derived from the descriptor's own `expectedInstalledPaths` -- all of which
 * were verified present above -- rather than a hard-coded filename, so a
 * layout change in a future pinned driver shows up as data, not as a path
 * this module silently guesses wrong.
 */
function resolveEmbeddedBinary(installRoot, target) {
  const relative = target.expectedInstalledPaths.find((entry) => {
    if (entry.includes('.app/')) return false;
    const base = path.basename(entry);
    return base === 'cua-driver' || base === 'cua-driver.exe';
  });
  return relative ? path.resolve(installRoot, ...relative.split('/')) : null;
}

module.exports = { resolveCuaDriverInstall, cuaDriverTargetId };
