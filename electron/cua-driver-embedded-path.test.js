'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { cuaDriverPackageSpecifier } = require('./cua-driver-main');

function withResourcesPath(value, fn) {
  const had = Object.prototype.hasOwnProperty.call(process, 'resourcesPath');
  const prev = process.resourcesPath;
  try {
    if (value === undefined) delete process.resourcesPath;
    else process.resourcesPath = value;
    return fn();
  } finally {
    if (had) process.resourcesPath = prev;
    else delete process.resourcesPath;
  }
}

test('falls back to the bare specifier without a packaged layout', () => {
  assert.equal(withResourcesPath(undefined, cuaDriverPackageSpecifier), '@trycua/cua-driver');
});

test('falls back when the unpacked entry is absent', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-cua-path-'));
  try {
    assert.equal(withResourcesPath(dir, cuaDriverPackageSpecifier), '@trycua/cua-driver');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('prefers the unpacked entry by file URL when packaged', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-cua-path-'));
  const entry = path.join(dir, 'app.asar.unpacked', 'node_modules', '@trycua', 'cua-driver', 'dist', 'index.js');
  try {
    fs.mkdirSync(path.dirname(entry), { recursive: true });
    fs.writeFileSync(entry, 'export {};\n');
    const spec = withResourcesPath(dir, cuaDriverPackageSpecifier);
    assert.ok(spec.startsWith('file://'), `expected file URL, got ${spec}`);
    assert.ok(spec.endsWith('app.asar.unpacked/node_modules/@trycua/cua-driver/dist/index.js'), spec);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
