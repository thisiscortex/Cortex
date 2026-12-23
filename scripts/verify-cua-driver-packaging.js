#!/usr/bin/env node

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  assertPackagedCuaDriverAssets,
  createBundledAddonCopyPolicy,
  createCuaDriverPackagingPlan,
} = require('../electron/copy-assets-policy');

const cortexRoot = path.resolve(__dirname, '..');
const realAddonsRoot = path.join(cortexRoot, 'addons');
const required = [
  'LICENSE',
  'README.cortex.md',
  'THIRD_PARTY_NOTICES.md',
  'UPSTREAM.md',
  'runtime-descriptor.json',
];

function main() {
  const realPlan = createCuaDriverPackagingPlan(realAddonsRoot);
  assert.deepEqual([...realPlan.files.keys()].sort(), required);

  const copyAssets = fs.readFileSync(path.join(cortexRoot, 'electron', 'copy-assets.mjs'), 'utf8');
  assert.match(copyAssets, /assertPackagedCuaDriverAssets\(/);
  for (const relative of required) assert.match(copyAssets, new RegExp(relative.replace('.', '\\.')));
  for (const runtimePackage of ['yauzl', 'buffer-crc32', 'fd-slicer', 'pend']) {
    assert.match(copyAssets, new RegExp(`['\"]${runtimePackage}['\"]`), `${runtimePackage} must ship beside the standalone archive worker`);
  }

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-cua-driver-packaging-'));
  try {
    const sourceAddons = path.join(tempRoot, 'source', 'addons');
    const packagedAddons = path.join(tempRoot, 'packaged', 'addons');
    fs.mkdirSync(sourceAddons, { recursive: true });
    fs.cpSync(path.join(realAddonsRoot, 'cua-driver'), path.join(sourceAddons, 'cua-driver'), { recursive: true });
    const policy = createBundledAddonCopyPolicy(sourceAddons);
    fs.cpSync(sourceAddons, packagedAddons, { recursive: true, filter: policy.filter });
    assert.deepEqual(assertPackagedCuaDriverAssets(policy.cuaDriverPlan, packagedAddons), {
      fileCount: required.length,
      totalBytes: [...policy.cuaDriverPlan.files.values()].reduce((sum, item) => sum + item.size, 0),
    });

    const descriptor = path.join(packagedAddons, 'cua-driver', 'runtime-descriptor.json');
    fs.appendFileSync(descriptor, '\n');
    assert.throws(() => assertPackagedCuaDriverAssets(policy.cuaDriverPlan, packagedAddons), /packaged bytes differ/);
    fs.copyFileSync(path.join(sourceAddons, 'cua-driver', 'runtime-descriptor.json'), descriptor);

    fs.writeFileSync(path.join(packagedAddons, 'cua-driver', 'unexpected.bin'), 'must fail');
    assert.throws(() => assertPackagedCuaDriverAssets(policy.cuaDriverPlan, packagedAddons), /packaged graph mismatch/);
    console.log(`cua-driver packaging PASS (${required.length} exact metadata/license files; no runtime binary bundled).`);
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
