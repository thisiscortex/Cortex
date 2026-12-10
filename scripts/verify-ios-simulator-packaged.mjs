import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const [rawApp, rawArch] = process.argv.slice(2).filter((arg) => arg !== '--');
assert(rawApp && ['arm64', 'x64'].includes(rawArch), 'Usage: verify-ios-simulator-packaged.mjs <Cortex.app> <arm64|x64>');
const app = path.resolve(rawApp);
const root = path.join(app, 'Contents', 'Resources', 'standalone', 'ios-simulator');
const descriptor = JSON.parse(fs.readFileSync(path.join(root, 'runtime-descriptor.json'), 'utf8'));
const expectedArch = rawArch === 'x64' ? 'x86_64' : rawArch;
const binaries = [
  path.join(root, 'axe'),
  ...descriptor.frameworkNames.map((name) => path.join(root, 'Frameworks', name, 'Versions', 'A', name.replace(/\.framework$/, ''))),
];

for (const binary of binaries) {
  const stat = fs.lstatSync(binary);
  assert(stat.isFile() && !stat.isSymbolicLink(), `${binary} must be a real file`);
  assert((stat.mode & 0o111) !== 0, `${binary} must be executable`);
  assert.equal(execFileSync('/usr/bin/lipo', ['-archs', binary], { encoding: 'utf8' }).trim(), expectedArch);
  execFileSync('/usr/bin/codesign', ['--verify', '--strict', binary], { stdio: 'pipe' });
}

assert.equal(execFileSync(binaries[0], ['--version'], { encoding: 'utf8' }).trim(), descriptor.axeVersion);
for (const notice of ['LICENSE.AXe', 'THIRD_PARTY_LICENSES.AXe', 'UPSTREAM.md']) {
  assert(fs.statSync(path.join(root, notice)).isFile(), `missing ${notice}`);
}
execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', app], { stdio: 'pipe' });

console.log(`Packaged iOS Simulator verified in ${app}: AXe ${descriptor.axeVersion}, ${expectedArch}, helper/framework signatures valid.`);
