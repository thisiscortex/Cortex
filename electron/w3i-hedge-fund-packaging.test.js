'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
  assertPackagedW3iRuntimeAssets,
  copyW3iRuntimeAssets,
  createW3iRuntimePackagingPlan,
} = require('./w3i-hedge-fund-packaging');

function createFixture() {
  const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-w3i-packaging-'));
  const sourceRoot = path.join(fixtureRoot, 'source');
  const destinationRoot = path.join(fixtureRoot, 'destination');
  fs.mkdirSync(sourceRoot, { recursive: true });
  fs.writeFileSync(path.join(sourceRoot, 'bundle.js'), 'x'.repeat(100_001));
  fs.writeFileSync(path.join(sourceRoot, 'icon.png'), 'icon');
  fs.writeFileSync(path.join(sourceRoot, 'index.html'), '<script src="bundle.js"></script>');
  fs.writeFileSync(path.join(sourceRoot, 'manifest.json'), '{"id":"w3i-hedge-fund"}');
  fs.writeFileSync(path.join(sourceRoot, 'font.woff2'), 'font');
  return { fixtureRoot, sourceRoot, destinationRoot };
}

test('copies and byte-verifies the exact reviewed W3I runtime inventory', (t) => {
  const fixture = createFixture();
  t.after(() => fs.rmSync(fixture.fixtureRoot, { recursive: true, force: true }));
  const plan = createW3iRuntimePackagingPlan(fixture.sourceRoot);
  assert.deepEqual(copyW3iRuntimeAssets(plan, fixture.destinationRoot), { fileCount: 5 });
  assert.equal(fs.readFileSync(path.join(fixture.destinationRoot, 'font.woff2'), 'utf8'), 'font');
});

test('rejects missing, unsupported, symlinked, and hard-linked source assets', async (t) => {
  await t.test('missing required asset', () => {
    const fixture = createFixture();
    t.after(() => fs.rmSync(fixture.fixtureRoot, { recursive: true, force: true }));
    fs.rmSync(path.join(fixture.sourceRoot, 'index.html'));
    assert.throws(() => createW3iRuntimePackagingPlan(fixture.sourceRoot), /missing: index\.html/);
  });
  await t.test('unsupported extension', () => {
    const fixture = createFixture();
    t.after(() => fs.rmSync(fixture.fixtureRoot, { recursive: true, force: true }));
    fs.writeFileSync(path.join(fixture.sourceRoot, 'secret.env'), 'nope');
    assert.throws(() => createW3iRuntimePackagingPlan(fixture.sourceRoot), /unsupported extension/);
  });
  await t.test('symlink', () => {
    const fixture = createFixture();
    t.after(() => fs.rmSync(fixture.fixtureRoot, { recursive: true, force: true }));
    fs.symlinkSync('index.html', path.join(fixture.sourceRoot, 'linked.html'));
    assert.throws(() => createW3iRuntimePackagingPlan(fixture.sourceRoot), /must not be a symlink/);
  });
  await t.test('symlinked root', () => {
    const fixture = createFixture();
    t.after(() => fs.rmSync(fixture.fixtureRoot, { recursive: true, force: true }));
    const linkedRoot = path.join(fixture.fixtureRoot, 'linked-root');
    fs.symlinkSync(fixture.sourceRoot, linkedRoot, 'dir');
    assert.throws(() => createW3iRuntimePackagingPlan(linkedRoot), /root must be a regular directory/);
  });
  await t.test('hard link', () => {
    const fixture = createFixture();
    t.after(() => fs.rmSync(fixture.fixtureRoot, { recursive: true, force: true }));
    fs.linkSync(path.join(fixture.sourceRoot, 'index.html'), path.join(fixture.sourceRoot, 'linked.html'));
    assert.throws(() => createW3iRuntimePackagingPlan(fixture.sourceRoot), /must not be hard-linked/);
  });
});

test('rejects tampered and extra packaged runtime assets', async (t) => {
  await t.test('tampered asset', () => {
    const fixture = createFixture();
    t.after(() => fs.rmSync(fixture.fixtureRoot, { recursive: true, force: true }));
    const plan = createW3iRuntimePackagingPlan(fixture.sourceRoot);
    copyW3iRuntimeAssets(plan, fixture.destinationRoot);
    fs.chmodSync(path.join(fixture.destinationRoot, 'index.html'), 0o644);
    fs.writeFileSync(path.join(fixture.destinationRoot, 'index.html'), 'tampered');
    assert.throws(
      () => assertPackagedW3iRuntimeAssets(plan, fixture.destinationRoot),
      /differs from reviewed source/,
    );
  });
  await t.test('extra asset', () => {
    const fixture = createFixture();
    t.after(() => fs.rmSync(fixture.fixtureRoot, { recursive: true, force: true }));
    const plan = createW3iRuntimePackagingPlan(fixture.sourceRoot);
    copyW3iRuntimeAssets(plan, fixture.destinationRoot);
    fs.writeFileSync(path.join(fixture.destinationRoot, 'extra.js'), 'extra');
    assert.throws(
      () => assertPackagedW3iRuntimeAssets(plan, fixture.destinationRoot),
      /inventory differs/,
    );
  });
});
