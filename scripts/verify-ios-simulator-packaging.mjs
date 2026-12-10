import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  inspectIosSimulatorBuildInput,
  readDescriptor,
} = require('../electron/ios-simulator-assets.js');

const root = path.resolve(import.meta.dirname, '..');
const descriptor = readDescriptor(root);
const packageJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const lock = fs.readFileSync(path.join(root, 'bun.lock'), 'utf8');
const copyAssets = fs.readFileSync(path.join(root, 'electron', 'copy-assets.mjs'), 'utf8');
const afterPack = fs.readFileSync(path.join(root, 'electron', 'after-pack.js'), 'utf8');
const runtime = fs.readFileSync(path.join(root, 'electron', 'ios-simulator-main.js'), 'utf8');
const localSigner = fs.readFileSync(path.join(root, 'scripts', 'sign-macos-local-adhoc.mjs'), 'utf8');

assert.equal(packageJson.devDependencies?.mobilebuildmcp, descriptor.mobileBuildMcpVersion);
assert.match(
  lock,
  new RegExp(`mobilebuildmcp@${descriptor.mobileBuildMcpVersion.replace(/\./g, '\\.')}`),
  'bun.lock must contain the exact MobileBuildMCP package',
);
assert.match(lock, /"mobilebuildmcp": \["mobilebuildmcp@2\.7\.1"[^\n]+"sha512-[A-Za-z0-9+/=]+"\]/,
  'MobileBuildMCP lock entry must retain npm integrity');

const inspected = inspectIosSimulatorBuildInput({ projectDir: root });
assert.equal(inspected.descriptor.axeSha256, descriptor.axeSha256);
assert(copyAssets.includes('copyIosSimulatorAssetsToStandalone'), 'standalone build must copy the reviewed helper');
assert(afterPack.includes('thinPackagedIosSimulatorHelper'), 'afterPack must thin the helper before app signing');
assert(afterPack.includes("path.join('scripts', 'cortex-mcp', 'ios-simulator-tools.mjs')"), 'afterPack must require the simulator MCP module');
assert(runtime.includes("if (packaged) return packagedCandidate ? isExecutableFile(packagedCandidate) : null;"),
  'packaged runtime must fail closed instead of resolving a global helper');
assert(!runtime.includes("candidates.push(path.join(directory, 'axe'))"), 'runtime must never execute a bare PATH axe');
assert.match(
  localSigner,
  /path\.join\(app, 'Contents', 'Resources', 'standalone', 'ios-simulator', 'axe'\)/,
  'local ad-hoc signing must target only the packaged AXe helper',
);
assert.match(
  localSigner,
  /'com\.apple\.security\.cs\.disable-library-validation': true/,
  'local ad-hoc AXe must be able to load its separately signed reviewed frameworks',
);

for (const notice of ['LICENSE.AXe', 'THIRD_PARTY_LICENSES.AXe', 'UPSTREAM.md']) {
  assert(fs.existsSync(path.join(root, 'native', 'ios-simulator', notice)), `missing ${notice}`);
}

console.log(`iOS Simulator packaging verified: mobilebuildmcp ${descriptor.mobileBuildMcpVersion}, AXe ${descriptor.axeVersion}, ${descriptor.axeSha256}`);
