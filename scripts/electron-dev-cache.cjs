'use strict';

const fs = require('node:fs');
const path = require('node:path');

function selectedWindowsDevelopmentCachePath(root, port) {
  if (!path.isAbsolute(root)) {
    throw new Error('Electron development cache root must be absolute.');
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid Electron development cache port: ${JSON.stringify(port)}.`);
  }
  return path.join(root, '.next-dev', String(port), 'cache');
}

function pruneSelectedWindowsDevelopmentCache({
  root,
  port,
  platform = process.platform,
  filesystem = fs,
}) {
  if (platform !== 'win32') return Object.freeze({ removed: false, path: null });

  const cachePath = selectedWindowsDevelopmentCachePath(root, port);
  const relative = path.relative(root, cachePath);
  if (!relative || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error('Electron development cache path escaped the checkout.');
  }

  const generatedRoot = path.join(root, '.next-dev');
  const portRoot = path.dirname(cachePath);
  for (const candidate of [generatedRoot, portRoot, cachePath]) {
    let entry;
    try {
      entry = filesystem.lstatSync(candidate);
    } catch (error) {
      if (error?.code === 'ENOENT') return Object.freeze({ removed: false, path: cachePath });
      throw error;
    }
    if (entry.isSymbolicLink() || !entry.isDirectory()) {
      throw new Error(`Refusing unsafe Electron development cache path: ${candidate}`);
    }
  }

  filesystem.rmSync(cachePath, {
    recursive: true,
    force: true,
    maxRetries: 3,
    retryDelay: 50,
  });
  return Object.freeze({ removed: true, path: cachePath });
}

module.exports = {
  pruneSelectedWindowsDevelopmentCache,
  selectedWindowsDevelopmentCachePath,
};
