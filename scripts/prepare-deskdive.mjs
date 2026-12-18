#!/usr/bin/env node
// Usage: node scripts/prepare-deskdive.mjs --target mac-arm64 [--target mac-x64] [--target current]
//        [--allow-unverified] [--out build-resources/deskdive] [--cache <dir>]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { currentTargetId, defaultCacheDir, prepareDeskDiveTarget } from './deskdive-prepare-lib.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const addonDir = path.join(root, 'addons', 'deskdive');
const args = process.argv.slice(2);
const targets = [];
let allowUnverified = false;
let out = path.join(root, 'build-resources', 'deskdive');
let cache = process.env.CORTEX_DESKDIVE_CACHE || defaultCacheDir();
for (let i = 0; i < args.length; i += 1) {
  const arg = args[i];
  if (arg === '--target') targets.push(args[++i]);
  else if (arg === '--allow-unverified') allowUnverified = true;
  else if (arg === '--out') out = path.resolve(args[++i]);
  else if (arg === '--cache') cache = path.resolve(args[++i]);
  else { console.error(`Unknown argument: ${arg}`); process.exit(2); }
}
if (!targets.length) { console.error('Pass at least one --target (mac-arm64, mac-x64, win-x64 or current).'); process.exit(2); }

const descriptor = JSON.parse(fs.readFileSync(path.join(addonDir, 'runtime-descriptor.json'), 'utf8'));
try {
  for (const requested of targets) {
    const targetId = requested === 'current' ? currentTargetId() : requested;
    if (!targetId) throw new Error(`No DeskDive target for ${process.platform}-${process.arch}.`);
    const result = await prepareDeskDiveTarget({
      descriptor, targetId, outRoot: out, cacheDir: cache, addonDir, allowUnverified, log: (m) => console.log(`[deskdive] ${m}`),
    });
    console.log(`[deskdive] ${targetId}: ${path.relative(root, result.binaryPath)} (archive sha256 ${result.archiveSha256.slice(0, 12)}…${result.cached ? ', cached' : ''})`);
  }
} catch (error) {
  console.error(`[deskdive] ${error.code || 'error'}: ${error.message}`);
  process.exit(1);
}
