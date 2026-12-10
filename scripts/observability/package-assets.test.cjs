const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { removePackagedSourceMaps } = require('../../electron/observability/package-assets');

test('shipping map pruning preserves JS/debug IDs, original build maps and unrelated assets', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-map-assets-'));
  try {
    const shipping = path.join(root, 'shipping');
    const entries = ['.next/server/chunks/1.js', '.next/server/chunks/1.js.map', '.next/static/chunks/2.js.map', 'public/diagram.map'];
    for (const entry of entries) {
      const file = path.join(shipping, entry); fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, 'immutable-debug-id');
    }
    fs.writeFileSync(path.join(root, 'original.js.map'), 'upload-artifact');
    assert.equal(removePackagedSourceMaps(shipping).files, 2);
    assert.equal(fs.readFileSync(path.join(shipping, entries[0]), 'utf8'), 'immutable-debug-id');
    assert.equal(fs.readFileSync(path.join(root, 'original.js.map'), 'utf8'), 'upload-artifact');
    assert(fs.existsSync(path.join(shipping, 'public/diagram.map')));
    assert.equal(removePackagedSourceMaps(shipping).files, 0);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
