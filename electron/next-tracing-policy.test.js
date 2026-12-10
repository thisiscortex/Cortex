'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const picomatch = require('next/dist/compiled/picomatch');
const { nodeFileTrace } = require('next/dist/compiled/@vercel/nft');
const { TraceEntryPointsPlugin } = require('next/dist/build/webpack/plugins/next-trace-entrypoints-plugin');
const { UNBOUNDED_ROOT_ASSET_GLOB, constrainNextAssetTracing } = require('./next-tracing-policy');

test('the pinned Next tracer rejects root wildcards but retains imports and bounded asset discovery', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'next-tracing-policy-'));
  try {
    fs.mkdirSync(path.join(root, 'assets'));
    fs.mkdirSync(path.join(root, 'private-runtime'));
    fs.writeFileSync(path.join(root, 'assets', 'model.txt'), 'bundled asset');
    fs.writeFileSync(path.join(root, 'private-runtime', 'state.json'), '{}');
    fs.writeFileSync(path.join(root, 'dependency.js'), 'module.exports = 1;');
    fs.writeFileSync(path.join(root, 'entry.js'), `
      const fs = require('fs');
      const path = require('path');
      require('./dependency');
      fs.readFileSync(path.join(process.cwd(), process.env.RUNTIME_DIRECTORY, 'state.json'));
      fs.readdirSync(path.join(__dirname, 'assets'));
    `);
    const tracer = new TraceEntryPointsPlugin({ rootDir: root, traceIgnores: [] });
    constrainNextAssetTracing({ plugins: [tracer] }, { dev: false, isServer: true, nextRuntime: 'nodejs' });
    const ignores = picomatch(tracer.traceIgnores, { contains: true, dot: true });
    assert.equal(ignores('**/*/state.json'), true);
    assert.equal(ignores('**/*.jsonl'), true);
    assert.equal(ignores('assets/**/*'), false);
    const rejected = [];
    const result = await nodeFileTrace([path.join(root, 'entry.js')], {
      base: root,
      processCwd: root,
      ignore(candidate) {
        const ignored = ignores(candidate);
        if (ignored) rejected.push(candidate);
        return ignored;
      },
    });
    assert(rejected.some((candidate) => candidate.startsWith('**/')), 'NFT must reject the inferred glob before expanding it');
    assert(result.fileList.has('dependency.js'), 'real imports must remain traced');
    assert(result.fileList.has('assets/model.txt'), 'bounded directory assets must remain traced');
    assert(!result.fileList.has('private-runtime/state.json'), 'runtime data must never become a bundled asset');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('tracing guard leaves development and edge builds alone and detects a changed Next hook', () => {
  const config = { plugins: [] };
  for (const context of [{ dev: true, isServer: true }, { dev: false, isServer: false }, { dev: false, isServer: true, nextRuntime: 'edge' }]) {
    assert.equal(constrainNextAssetTracing(config, context), config);
  }
  assert.throws(() => constrainNextAssetTracing(config, { dev: false, isServer: true }), /tracing hook changed/);
  assert.equal(picomatch(UNBOUNDED_ROOT_ASSET_GLOB, { contains: true, dot: true })('lib/models/stores.ts'), false);
});
