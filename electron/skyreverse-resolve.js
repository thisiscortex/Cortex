'use strict';
// Locates the skyreverse binary: explicit SKYREVERSE_BIN wins, then the
// packaged <resources>/skyreverse copy (scripts/prepare-skyreverse.mjs
// stages it, electron-builder bundles it), then the crate in this
// checkout (native/skyreverse) used in development. Pure and injectable so it runs in Electron main, in
// the MCP server process and in tests. There is nothing to install.
//
// Callers differ in depth, so both climbs are explicit:
//   MCP server (scripts/computer-mcp): resourceUps 3, repoRoot ../../
//   Electron main (electron/):         resourceUps 2, repoRoot ../
const fs = require('node:fs');
const path = require('node:path');

function isExecutable(file, fsImpl) {
  try {
    fsImpl.accessSync(file, fsImpl.constants.X_OK);
    return fsImpl.statSync(file).isFile();
  } catch {
    return false;
  }
}

/**
 * @param {object} options
 * @param {string} options.ownDir  directory of the caller file
 * @param {number} options.resourceUps  how far up <resources> is when packaged
 * @param {string} options.repoRoot  checkout root when running from source
 * @param {object} [options.env] process.env (SKYREVERSE_BIN override)
 * @param {object} [options.fsImpl] fs for tests
 * @returns {{ok:boolean, binaryPath:string|null, source:'env'|'packaged'|'checkout'|null}}
 */
function resolveSkyreverse(options = {}) {
  const {
    ownDir = __dirname,
    resourceUps = 3,
    repoRoot = path.resolve(__dirname, '..'),
    env = process.env,
    fsImpl = fs,
    platform = process.platform,
    resourcesPath,
  } = options;
  const result = { ok: false, binaryPath: null, source: null };

  const name = platform === 'win32' ? 'skyreverse.exe' : 'skyreverse';
  const override = String(env.SKYREVERSE_BIN || '').trim();
  if (platform === 'win32' && override && (!path.isAbsolute(override) || !/\.exe$/i.test(override))) return result;
  if (override && isExecutable(override, fsImpl)) {
    result.ok = true;
    result.binaryPath = override;
    result.source = 'env';
    return result;
  }

  if (platform === 'win32' && override) return result;

  // Detect the packaged layout by presence, never by path sniffing: in a dev
  // checkout the same climb lands elsewhere, which simply will not contain
  // the bundled binary.
  const ups = Array(Math.max(0, resourceUps)).fill('..');
  const packaged = path.resolve(resourcesPath || path.resolve(ownDir, ...ups), 'skyreverse', name);
  if ((platform !== 'win32' || resourcesPath) && isExecutable(packaged, fsImpl)) {
    result.ok = true;
    result.binaryPath = packaged;
    result.source = 'packaged';
    return result;
  }

  if (platform === 'win32' && resourcesPath) return result;
  const checkout = path.resolve(
    repoRoot,
    'native', 'skyreverse', 'target', 'release', name,
  );
  if (isExecutable(checkout, fsImpl)) {
    result.ok = true;
    result.binaryPath = checkout;
    result.source = 'checkout';
    return result;
  }
  return result;
}

module.exports = { resolveSkyreverse };
