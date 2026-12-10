const fs = require('fs');
const path = require('path');

function ensureNodePtySpawnHelpersExecutable(nodePtyRoot) {
  const helpers = findNamedFiles(nodePtyRoot, 'spawn-helper');
  for (const helper of helpers) {
    fs.chmodSync(helper, 0o755);
    fs.accessSync(helper, fs.constants.X_OK);
  }
  return helpers;
}

function findNamedFiles(root, name) {
  const matches = [];
  const pending = [path.join(root, 'build'), path.join(root, 'prebuilds')];
  while (pending.length > 0) {
    const current = pending.pop();
    let entries;
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const candidate = path.join(current, entry.name);
      if (entry.isDirectory()) pending.push(candidate);
      else if (entry.isFile() && entry.name === name) matches.push(candidate);
    }
  }
  return matches.sort();
}

module.exports = { ensureNodePtySpawnHelpersExecutable };
