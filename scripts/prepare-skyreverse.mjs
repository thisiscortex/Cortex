#!/usr/bin/env node
// Usage: node scripts/prepare-skyreverse.mjs --target mac-arm64 [--target current]
//        [--out build-resources/skyreverse] [--bin <path-to-skyreverse>]
// Stages the locally built skyreverse binary (native/skyreverse/tools/
// build-release.sh) so electron-builder bundles it
// under <resources>/skyreverse. macOS-only: the binary drives screencapture
// and the local input stack.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const checkoutBin = path.join(root, 'native', 'skyreverse', 'target', 'release', 'skyreverse');

const args = process.argv.slice(2);
let target = null;
let out = path.join(root, 'build-resources', 'skyreverse');
let bin = process.env.SKYREVERSE_BIN || checkoutBin;
for (let i = 0; i < args.length; i += 1) {
  const arg = args[i];
  if (arg === '--target') target = args[++i];
  else if (arg === '--out') out = path.resolve(args[++i]);
  else if (arg === '--bin') bin = path.resolve(args[++i]);
  else { console.error(`Unknown argument: ${arg}`); process.exit(2); }
}
if (target === 'current') target = process.platform === 'darwin' && process.arch === 'arm64' ? 'mac-arm64' : null;
if (target !== 'mac-arm64') {
  console.error('Pass --target mac-arm64 (skyreverse is macOS arm64 only).');
  process.exit(2);
}
try {
  fs.accessSync(bin, fs.constants.X_OK);
} catch {
  console.error(`[skyreverse] binary not executable at ${bin} (cargo build --release it first, or pass --bin).`);
  process.exit(1);
}
const destDir = path.join(out, target);
fs.mkdirSync(destDir, { recursive: true });
const dest = path.join(destDir, 'skyreverse');
fs.copyFileSync(bin, dest);
fs.chmodSync(dest, 0o755);
// Re-sign the staged copy with the team Developer ID (same identity as
// skyreverse/tools/build-release.sh produces). A stable
// (com.cortex.skyreverse, team) identity is what keeps the user's one-time
// Screen Recording / Accessibility grant valid across rebuilds; an ad-hoc
// signature would make macOS re-prompt after every build.
try {
  execFileSync('codesign', [
    '--force',
    '--sign', 'Developer ID Application: CORTEX AG (669H94U5Z4)',
    '--identifier', 'com.cortex.skyreverse',
    '--timestamp',
    dest,
  ], { stdio: 'inherit' });
} catch {
  console.error('[skyreverse] codesign failed — the staged binary keeps its old signature and macOS may re-prompt for permissions.');
  process.exit(1);
}
console.log(`[skyreverse] ${target}: ${path.relative(root, dest)}`);
