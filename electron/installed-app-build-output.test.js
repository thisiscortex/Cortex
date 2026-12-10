'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { copyBuildOutput, runCortexBuild, safeBuildPlan } = require('./installed-app-build-output');

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-build-output-'));
  const sourceRoot = path.join(root, 'source');
  const bunExecutable = path.join(root, 'tools', 'bun');
  fs.mkdirSync(sourceRoot, { recursive: true });
  fs.mkdirSync(path.dirname(bunExecutable), { recursive: true });
  fs.writeFileSync(bunExecutable, 'fixture bun', { mode: 0o755 });
  return {
    root,
    sourceRoot,
    bunExecutable,
    plan: {
      packageManager: 'bun@1.3.14', buildScript: 'cortex:build', bunExecutable, sourceRoot,
      env: { PATH: path.dirname(bunExecutable), HOME: path.join(root, 'home'), NODE_ENV: 'production' },
    },
  };
}

test('standard cortex:build recreates and copies one bounded dist tree', async () => {
  const value = fixture();
  try {
    fs.mkdirSync(path.join(value.sourceRoot, 'dist'), { recursive: true });
    fs.writeFileSync(path.join(value.sourceRoot, 'dist', 'stale.txt'), 'stale');
    const calls = [];
    const output = await runCortexBuild(value.plan, async (command, args, options) => {
      calls.push({ command, args, options });
      assert.equal(fs.existsSync(path.join(value.sourceRoot, 'dist', 'stale.txt')), false);
      fs.mkdirSync(path.join(value.sourceRoot, 'dist', 'assets'), { recursive: true });
      fs.writeFileSync(path.join(value.sourceRoot, 'dist', 'index.html'), '<!doctype html><title>Built</title>');
      fs.writeFileSync(path.join(value.sourceRoot, 'dist', 'assets', 'app.js'), 'console.log("ok")');
      return { stdout: 'built', stderr: '' };
    });
    assert.deepEqual(calls.map(({ command, args }) => [command, ...args]), [[value.bunExecutable, 'run', 'cortex:build']]);
    assert.equal(calls[0].options.cwd, value.sourceRoot);
    const copied = path.join(value.root, 'copied');
    const copiedState = copyBuildOutput(output, copied);
    assert.equal(copiedState.files, 2);
    assert(copiedState.bytes > 0);
    assert.match(fs.readFileSync(path.join(copied, 'index.html'), 'utf8'), /Built/);
  } finally { fs.rmSync(value.root, { recursive: true, force: true }); }
});

test('build output refuses missing entry, symlinks and unsafe environment', async () => {
  const value = fixture();
  try {
    await assert.rejects(() => runCortexBuild(value.plan, async () => {
      fs.mkdirSync(path.join(value.sourceRoot, 'dist'), { recursive: true });
      fs.writeFileSync(path.join(value.sourceRoot, 'dist', 'other.html'), 'missing entry');
      return { stdout: '', stderr: '' };
    }), /dist\/index\.html/);
    await assert.rejects(() => runCortexBuild(value.plan, async () => {
      const output = path.join(value.sourceRoot, 'dist');
      fs.mkdirSync(output, { recursive: true });
      fs.writeFileSync(path.join(output, 'index.html'), '<!doctype html>');
      fs.symlinkSync(path.join(output, 'index.html'), path.join(output, 'linked.html'));
      return { stdout: '', stderr: '' };
    }), /symlinks/);
    assert.throws(() => safeBuildPlan({ ...value.plan, env: { ...value.plan.env, GITHUB_TOKEN: 'secret' } }), /forbidden variable/);
  } finally { fs.rmSync(value.root, { recursive: true, force: true }); }
});
