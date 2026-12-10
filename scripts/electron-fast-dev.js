#!/usr/bin/env node
'use strict';

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = fs.realpathSync(path.resolve(__dirname, '..'));

function prepareFastRendererAssets(root = ROOT, { stage = false, run = spawnSync } = {}) {
  const nextRoot = path.join(root, '.next');
  const standalone = path.join(nextRoot, 'standalone');
  const server = path.join(standalone, 'server.js');
  if (!fs.existsSync(server)) {
    throw new Error('Fast dev renderer is missing. Run `bun run electron:dev:fast:rebuild` first.');
  }
  if (stage) {
    const copied = run(process.execPath, [path.join(root, 'electron', 'copy-assets.mjs')], {
      cwd: root, stdio: 'inherit', env: process.env,
    });
    if (copied.error || copied.status !== 0) throw new Error('Could not stage the fast dev runtime assets.');
  }
  for (const asset of ['codex-parser.manifest.json', 'codex-parser.mjs', 'page-contract.mjs']) {
    if (!fs.existsSync(path.join(standalone, 'scripts', 'session-transcripts', 'generated', asset))) {
      throw new Error(`Fast dev transcript parser asset is missing: ${asset}`);
    }
  }
  return server;
}

function rebuildFastRenderer() {
  const parser = spawnSync(process.execPath, [path.join(ROOT, 'build-session-transcript-parser.mjs')], {
    cwd: ROOT, stdio: 'inherit', env: process.env,
  });
  if (parser.error || parser.status !== 0) process.exit(parser.status || 1);
  const build = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'next-build-low-memory.mjs')], {
    cwd: ROOT, stdio: 'inherit', env: process.env,
  });
  if (build.error || build.status !== 0) process.exit(build.status || 1);
}

function run(args = process.argv.slice(2)) {
  if (args.some((value) => value !== '--rebuild')) throw new Error('Usage: electron-fast-dev.js [--rebuild]');
  const rebuild = args.includes('--rebuild');
  if (rebuild) rebuildFastRenderer();
  else console.log('[electron:dev:fast] Reusing the existing production renderer; run electron:dev:fast:rebuild after source changes.');
  prepareFastRendererAssets(ROOT, { stage: rebuild });
  process.env.CORTEX_DEV_RENDERER_MODE = 'production';
  require('./electron-dev.js');
}

if (require.main === module) run();

module.exports = { prepareFastRendererAssets, run };
