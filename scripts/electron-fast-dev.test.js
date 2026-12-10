'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { prepareFastRendererAssets } = require('./electron-fast-dev');

test('fast dev stages the reviewed runtime assets beside the standalone server', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-fast-dev-'));
  try {
    fs.mkdirSync(path.join(root, '.next', 'standalone'), { recursive: true });
    fs.writeFileSync(path.join(root, '.next', 'standalone', 'server.js'), 'server');
    let invocation;
    const run = (command, args, options) => {
      invocation = { command, args, options };
      const generated = path.join(root, '.next', 'standalone', 'scripts', 'session-transcripts', 'generated');
      fs.mkdirSync(generated, { recursive: true });
      for (const asset of ['codex-parser.manifest.json', 'codex-parser.mjs', 'page-contract.mjs']) {
        fs.writeFileSync(path.join(generated, asset), asset);
      }
      return { status: 0 };
    };
    assert.equal(prepareFastRendererAssets(root, { stage: true, run }), path.join(root, '.next', 'standalone', 'server.js'));
    assert.equal(invocation.command, process.execPath);
    assert.deepEqual(invocation.args, [path.join(root, 'electron', 'copy-assets.mjs')]);
    assert.equal(invocation.options.cwd, root);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('fast dev refuses a standalone copy missing the transcript parser manifest', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-fast-dev-parser-'));
  try {
    fs.mkdirSync(path.join(root, '.next', 'standalone'), { recursive: true });
    fs.writeFileSync(path.join(root, '.next', 'standalone', 'server.js'), 'server');
    assert.throws(() => prepareFastRendererAssets(root), /parser asset is missing/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('fast dev refuses a missing production renderer', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-fast-dev-missing-'));
  try {
    assert.throws(() => prepareFastRendererAssets(root), /electron:dev:fast:rebuild/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
