const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const {
  MAC_STATIC_RESOURCE_SIGN_IGNORE,
  inspectMachOTree,
  pruneNativeTree,
  assertNativePackages,
  targetPackages,
  normalizeMacStaticResourceModes,
} = require('./native-arch-policy');

function fixture(run) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-native-arch-'));
  const write = (name, content) => { const file = path.join(root, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, content); return file; };
  const readArch = (file) => file.endsWith('.node') ? fs.readFileSync(file, 'utf8').split(',') : null;
  try { run({ root, write, readArch }); } finally { fs.rmSync(root, { recursive: true, force: true }); }
}
test('gate finds foreign binaries, universal binaries, packages and external symlinks', () => fixture(({ root, write, readArch }) => {
  write('Contents/Resources/standalone/native.node', 'arm64');
  write('Contents/Resources/app.asar.unpacked/universal.node', 'arm64,x64');
  write('node_modules/@img/sharp-darwin-arm64/package.json', '{}');
  const arm = inspectMachOTree(root, 'arm64', { readArch });
  assert.equal(arm.failures.length, 0);
  assert.equal(arm.universal.length, 1);
  assert.equal(inspectMachOTree(root, 'x64', { readArch }).failures.length, 2);
  assert.equal(inspectMachOTree(root, null, { readArch, noMachO: true }).failures.length, 2);
  fs.symlinkSync('/etc/hosts', path.join(root, 'escape'));
  assert.ok(inspectMachOTree(root, 'arm64', { readArch }).failures.some((x) => x.includes('escapes')));
}));
test('pruning removes build precedence and foreign prebuilds in both directions', () => {
  for (const arch of ['arm64', 'x64']) fixture(({ root, write, readArch }) => {
    const other = arch === 'arm64' ? 'x64' : 'arm64';
    for (const name of ['node-pty', 'bufferutil', 'utf-8-validate', 'uiohook-napi']) {
      write(`${name}/build/Release/addon.node`, other);
      write(`${name}/prebuilds/darwin-${arch}/addon.node`, arch);
      write(`${name}/prebuilds/darwin-${other}/addon.node`, other);
    }
    write(`@img/sharp-darwin-${other}/package.json`, '{}');
    pruneNativeTree(root, arch, { readArch });
    assert.equal(inspectMachOTree(root, arch, { readArch }).failures.length, 0);
    assert.ok(!fs.existsSync(path.join(root, 'node-pty/build')));
    assert.ok(!fs.existsSync(path.join(root, `@img/sharp-darwin-${other}`)));
  });
});
test('pruning fails closed without a target prebuild; required packages are checked', () => fixture(({ root, write, readArch }) => {
  write('node-pty/build/Release/addon.node', 'arm64');
  assert.throws(() => pruneNativeTree(root, 'x64', { readArch }), /needs a darwin-x64/);
  assert.throws(() => assertNativePackages(root, targetPackages('x64')), /Missing target runtime package/);
}));
test('macOS sign-ignore resources lose executable bits without touching native code', () => fixture(({ root, write }) => {
  const image = write('Contents/Resources/font.png', Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  const addon = write('Contents/Resources/addon.node', 'native');
  const helper = write('Contents/Resources/spawn-helper', 'native');
  for (const file of [image, addon, helper]) fs.chmodSync(file, 0o755);
  assert.equal(normalizeMacStaticResourceModes(root), 1);
  assert.equal(fs.statSync(image).mode & 0o111, 0);
  assert.notEqual(fs.statSync(addon).mode & 0o111, 0);
  assert.notEqual(fs.statSync(helper).mode & 0o111, 0);
  const ignored = new RegExp(MAC_STATIC_RESOURCE_SIGN_IGNORE, 'i');
  assert.equal(ignored.test(image), true);
  assert.equal(ignored.test(addon), false);
  assert.equal(ignored.test(helper), false);
}));
