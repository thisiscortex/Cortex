const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { removeStandaloneBuildTraces } = require('./standalone-build-traces');

test('prunes only deployment traces in packaged server output, preserving runtime manifests and source', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-build-traces-'));
  try {
    for (const name of ['.next/server/app/api/route.js.nft.json', '.next/server/app-paths-manifest.json', '.next/static/keep.nft.json', 'scripts/parser.manifest.json', 'source/route.js.nft.json']) {
      const file = path.join(root, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, '{}');
    }
    const before = removeStandaloneBuildTraces(root);
    assert.deepEqual(before, { files: 1, bytes: 2 });
    assert.ok(!fs.existsSync(path.join(root, '.next/server/app/api/route.js.nft.json')));
    for (const name of ['.next/server/app-paths-manifest.json', '.next/static/keep.nft.json', 'scripts/parser.manifest.json', 'source/route.js.nft.json']) assert.ok(fs.existsSync(path.join(root, name)));
    assert.deepEqual(removeStandaloneBuildTraces(root), { files: 0, bytes: 0 });
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
