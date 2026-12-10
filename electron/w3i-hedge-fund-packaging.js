'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const ALLOWED_RUNTIME_EXTENSIONS = new Set([
  '.html',
  '.js',
  '.json',
  '.png',
  '.svg',
  '.txt',
  '.woff',
  '.woff2',
]);

const REQUIRED_RUNTIME_FILES = [
  'bundle.js',
  'icon.png',
  'index.html',
  'manifest.json',
];

function hashFile(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function collectRuntimeFiles(runtimeRoot) {
  const rootStat = fs.lstatSync(runtimeRoot);
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) {
    throw new Error(`W3I runtime root must be a regular directory: ${runtimeRoot}`);
  }

  const files = [];
  const visit = (currentRoot, relativeRoot = '') => {
    for (const entry of fs.readdirSync(currentRoot, { withFileTypes: true })) {
      const relativePath = path.join(relativeRoot, entry.name);
      const absolutePath = path.join(currentRoot, entry.name);
      const stat = fs.lstatSync(absolutePath);
      if (stat.isSymbolicLink()) {
        throw new Error(`W3I runtime asset must not be a symlink: ${relativePath}`);
      }
      if (stat.isDirectory()) {
        visit(absolutePath, relativePath);
        continue;
      }
      if (!stat.isFile()) {
        throw new Error(`W3I runtime asset must be a regular file: ${relativePath}`);
      }
      if (stat.nlink !== 1) {
        throw new Error(`W3I runtime asset must not be hard-linked: ${relativePath}`);
      }
      const extension = path.extname(entry.name).toLowerCase();
      if (!ALLOWED_RUNTIME_EXTENSIONS.has(extension)) {
        throw new Error(`W3I runtime asset has an unsupported extension: ${relativePath}`);
      }
      files.push({
        relativePath,
        size: stat.size,
        sha256: hashFile(absolutePath),
      });
    }
  };
  visit(runtimeRoot);
  files.sort((left, right) => left.relativePath.localeCompare(right.relativePath));
  return files;
}

function createW3iRuntimePackagingPlan(runtimeRoot) {
  const rootStat = fs.lstatSync(runtimeRoot);
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) {
    throw new Error(`W3I runtime root must be a regular directory: ${runtimeRoot}`);
  }
  const resolvedRoot = fs.realpathSync(runtimeRoot);
  const files = collectRuntimeFiles(runtimeRoot);
  const fileNames = new Set(files.map((file) => file.relativePath));
  for (const requiredFile of REQUIRED_RUNTIME_FILES) {
    if (!fileNames.has(requiredFile)) {
      throw new Error(`Required W3I runtime asset is missing: ${requiredFile}`);
    }
  }
  const bundle = files.find((file) => file.relativePath === 'bundle.js');
  if (!bundle || bundle.size <= 100_000) {
    throw new Error('W3I runtime bundle looks incomplete.');
  }
  return Object.freeze({
    runtimeRoot: resolvedRoot,
    files: Object.freeze(files.map((file) => Object.freeze(file))),
  });
}

function assertPackagedW3iRuntimeAssets(plan, destinationRoot) {
  const destinationFiles = collectRuntimeFiles(destinationRoot);
  if (destinationFiles.length !== plan.files.length) {
    throw new Error(
      `Packaged W3I runtime inventory differs: expected ${plan.files.length} files, found ${destinationFiles.length}.`,
    );
  }
  for (let index = 0; index < plan.files.length; index += 1) {
    const expected = plan.files[index];
    const actual = destinationFiles[index];
    if (
      actual.relativePath !== expected.relativePath
      || actual.size !== expected.size
      || actual.sha256 !== expected.sha256
    ) {
      throw new Error(`Packaged W3I runtime asset differs from reviewed source: ${expected.relativePath}`);
    }
  }
  return { fileCount: destinationFiles.length };
}

function copyW3iRuntimeAssets(plan, destinationRoot) {
  fs.rmSync(destinationRoot, { recursive: true, force: true });
  fs.mkdirSync(destinationRoot, { recursive: true });
  for (const file of plan.files) {
    const source = path.join(plan.runtimeRoot, file.relativePath);
    const destination = path.join(destinationRoot, file.relativePath);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.copyFileSync(source, destination);
    if (process.platform !== 'win32') {
      fs.chmodSync(destination, 0o444);
    }
  }
  return assertPackagedW3iRuntimeAssets(plan, destinationRoot);
}

module.exports = {
  assertPackagedW3iRuntimeAssets,
  copyW3iRuntimeAssets,
  createW3iRuntimePackagingPlan,
};
