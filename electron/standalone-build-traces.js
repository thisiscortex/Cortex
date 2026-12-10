const fs = require('node:fs');
const path = require('node:path');

// NFT has already materialized the standalone dependency tree. The per-route
// deployment traces are build evidence, not a Next server runtime input.
function removeStandaloneBuildTraces(standalone) {
  const report = { files: 0, bytes: 0 };
  const pending = [path.join(standalone, '.next', 'server')];
  while (pending.length) {
    const directory = pending.pop();
    if (!fs.existsSync(directory)) continue;
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) pending.push(file);
      else if (entry.isFile() && entry.name.endsWith('.nft.json')) {
        report.bytes += fs.statSync(file).size;
        fs.unlinkSync(file);
        report.files++;
      }
    }
  }
  return report;
}
module.exports = { removeStandaloneBuildTraces };
