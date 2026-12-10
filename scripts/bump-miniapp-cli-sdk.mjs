#!/usr/bin/env node
// Move Cortex to another immutable tag of @cortex/miniapp-cli-sdk.
//   node scripts/bump-miniapp-cli-sdk.mjs v0.4.1
// The standalone repository (github.com/thisiscortex/cortex-miniapp-sdk) is
// the source of truth; this script only changes which tag Cortex pins, installs
// it, keeps both lockfiles in step and runs the integration proof.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = 'https://github.com/thisiscortex/cortex-miniapp-sdk.git';
const NAME = '@cortex/miniapp-cli-sdk';
const tag = process.argv[2] ?? '';
if (!/^v\d+\.\d+\.\d+$/.test(tag)) {
  console.error('usage: node scripts/bump-miniapp-cli-sdk.mjs vX.Y.Z');
  process.exit(64);
}
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const run = (command, args, options = {}) => execFileSync(command, args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], ...options });

// Annotated tags list twice; the peeled ref is the commit npm records.
const refs = run('git', ['ls-remote', '--tags', REPO, `refs/tags/${tag}`, `refs/tags/${tag}^{}`]).trim().split('\n').filter(Boolean);
if (!refs.length) { console.error(`error: ${tag} does not exist on ${REPO}`); process.exit(1); }
const commit = (refs.find((line) => line.endsWith('^{}')) ?? refs[0]).split('\t')[0];

const spec = `git+${REPO.replace(/^https:/, 'https:')}#${tag}`;
console.log(`→ pinning ${NAME} to ${tag} (${commit.slice(0, 12)})`);
run('bun', ['add', '--ignore-scripts', `${NAME}@${spec}`], { stdio: 'inherit' });

const lockFile = path.join(root, 'package-lock.json');
const lock = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
const installed = JSON.parse(fs.readFileSync(path.join(root, 'node_modules', NAME, 'package.json'), 'utf8'));
if (`v${installed.version}` !== tag) { console.error(`error: ${tag} installs version ${installed.version}; the tag and package.json disagree`); process.exit(1); }
lock.packages[''].dependencies[NAME] = spec;
lock.packages[`node_modules/${NAME}`] = {
  version: installed.version, resolved: `git+${REPO}#${commit}`, license: installed.license,
  ...(installed.bin ? { bin: Object.fromEntries(Object.entries(installed.bin).map(([k, v]) => [k, v.replace(/^\.\//, '')])) } : {}),
  ...(installed.engines ? { engines: installed.engines } : {}),
};
fs.writeFileSync(lockFile, `${JSON.stringify(lock, null, 2)}\n`);

console.log('→ verifying the integration against the pinned tag');
run('bun', ['run', 'verify:miniapp-cli-sdk'], { stdio: 'inherit' });
run('bun', ['scripts/verify-cortex-builder-miniapp-package.ts'], { stdio: 'inherit' });
console.log(`\nPinned ${NAME} ${tag}. Review the SDK CHANGELOG, then update the version mentions in docs/ if they changed:\n  ${REPO.replace(/\.git$/, '')}/blob/${tag}/CHANGELOG.md`);
