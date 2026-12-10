'use strict';
const fs = require('node:fs');
const path = require('node:path');

// Debug IDs remain in immutable JS. CI uploads the original .next maps; only
// the shipping copy is pruned, before signing. No runtime state is inspected.
function removePackagedSourceMaps(standalone) {
  const report = { files: 0, bytes: 0 };
  const pending = ['server', 'static'].map(name => path.join(standalone, '.next', name));
  while (pending.length) {
    const directory = pending.pop();
    if (!fs.existsSync(directory)) continue;
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) pending.push(file);
      else if (entry.isFile() && entry.name.endsWith('.map')) {
        report.bytes += fs.statSync(file).size;
        fs.unlinkSync(file); report.files++;
      }
    }
  }
  return report;
}
module.exports = { removePackagedSourceMaps };
