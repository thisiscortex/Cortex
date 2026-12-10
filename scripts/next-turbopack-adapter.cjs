'use strict';

const { existsSync, readdirSync, readFileSync, writeFileSync } = require('node:fs');
const { dirname, isAbsolute, join, relative, resolve, sep } = require('node:path');
const picomatch = require('next/dist/compiled/picomatch');
const {
  isForbiddenStandaloneStatePath,
  NEXT_OUTPUT_FILE_TRACING_EXCLUDES,
  STANDALONE_ROOT_ALLOWLIST,
} = {
  ...require('../electron/standalone-state-policy.js'),
  ...require('./next-output-file-tracing-policy.cjs'),
};

const PROJECT_ROOT = resolve(__dirname, '..');
const ALLOWED_ROOTS = new Set(STANDALONE_ROOT_ALLOWLIST.map((entry) => entry.toLowerCase()));
const excluded = picomatch(NEXT_OUTPUT_FILE_TRACING_EXCLUDES, { dot: true });

function traceManifests(serverRoot) {
  const manifests = [];
  if (!existsSync(serverRoot)) return manifests;
  const visit = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const absolute = join(directory, entry.name);
      if (entry.isDirectory()) visit(absolute);
      else if (entry.isFile() && entry.name.endsWith('.nft.json')) manifests.push(absolute);
    }
  };
  visit(serverRoot);
  return manifests;
}

function normalizedRelative(root, absolute) {
  return relative(root, absolute).split(sep).join('/');
}

function keepTracedFile(root, tracePath, tracedFile) {
  const absolute = resolve(dirname(tracePath), tracedFile);
  const projectRelative = normalizedRelative(root, absolute);
  if (!projectRelative || isAbsolute(projectRelative) || projectRelative === '..' || projectRelative.startsWith('../')) {
    return false;
  }
  const top = projectRelative.split('/')[0].toLowerCase();
  return ALLOWED_ROOTS.has(top)
    && !isForbiddenStandaloneStatePath(projectRelative)
    && !excluded(projectRelative);
}

function pruneTurbopackTraceFiles({ root = PROJECT_ROOT, distDir = join(root, '.next') } = {}) {
  let manifestCount = 0;
  let keptCount = 0;
  let removedCount = 0;
  for (const tracePath of traceManifests(join(distDir, 'server'))) {
    const trace = JSON.parse(readFileSync(tracePath, 'utf8'));
    if (!Array.isArray(trace.files)) throw new Error(`Invalid Next trace manifest: ${tracePath}`);
    const files = [];
    for (const tracedFile of trace.files) {
      if (typeof tracedFile === 'string' && keepTracedFile(root, tracePath, tracedFile)) {
        files.push(tracedFile);
        keptCount += 1;
      } else {
        removedCount += 1;
      }
    }
    writeFileSync(tracePath, JSON.stringify({ ...trace, files }));
    manifestCount += 1;
  }
  return { manifestCount, keptCount, removedCount };
}

module.exports = {
  name: 'Cortex desktop Turbopack trace policy',
  async onBuildComplete() {
    const result = pruneTurbopackTraceFiles();
    console.log(`Pruned Turbopack traces: ${result.manifestCount} manifests, ${result.removedCount} excluded references, ${result.keptCount} retained.`);
  },
  pruneTurbopackTraceFiles,
};
