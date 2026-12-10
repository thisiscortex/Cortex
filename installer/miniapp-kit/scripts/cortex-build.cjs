'use strict';
// cortex:build for a plain HTML mini app: copies the app's files into dist/.
// Written once by Cortex Builder; it is part of this project and yours to change,
// for example when the app gets a bundler.

const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const out = path.join(root, 'dist');
// Packaging, tooling and secret files are not part of the app.
const SKIP = new Set(['dist', 'dist-electron', 'node_modules', 'electron', 'scripts', 'mini-apps', 'appstore', 'package.json', 'bun.lock', 'electron-builder.cortex.cjs', 'miniapp-release.json']);
const SECRET = /\.(pem|p8|p12|key)$/i;

function copy(from, to, top) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || SECRET.test(entry.name) || (top && (SKIP.has(entry.name) || /\.md$/i.test(entry.name)))) continue;
    const source = path.join(from, entry.name);
    // The CLI SDK belongs to the main process (package.json dependencies), not to the page.
    if (path.relative(root, source) === path.join('vendor', 'miniapp-cli-sdk')) continue;
    const target = path.join(to, entry.name);
    if (entry.isDirectory()) copy(source, target, false);
    else if (entry.isFile()) fs.copyFileSync(source, target);
  }
}

fs.rmSync(out, { recursive: true, force: true });
copy(root, out, true);
// vendor/ may hold nothing but the SDK skipped above.
try { fs.rmdirSync(path.join(out, 'vendor')); } catch { /* absent, or the app's own files are in it */ }
