import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative) => readFileSync(path.join(root, relative), 'utf8');
const pkg = JSON.parse(read('package.json'));
const releaseConfig = read('electron-builder.call-audio-release.cjs');
const releasePolicy = read('electron/local-concierge-call-audio-app-release.js');
const releaseRunner = read('scripts/release-local-concierge-call-audio-app.mjs');
const afterPack = read('electron/after-pack.js');
const afterSign = read('electron/local-concierge-call-audio-after-sign.js');

assert.equal(pkg.scripts.dist, 'bun run clean && bun run build:standalone && electron-builder', 'generic dist must remain unchanged');
assert.equal(pkg.scripts['dist:dir'], 'bun run clean && bun run build:standalone && electron-builder --dir', 'generic dist:dir must remain unchanged');
assert.equal(pkg.build.afterPack, 'electron/after-pack.js', 'generic afterPack must remain unchanged');
assert.equal(pkg.build.forceCodeSigning, undefined, 'generic packaging must not inherit the production-only signing gate');
assert.equal(pkg.build.afterSign, undefined, 'generic packaging must not inherit the production-only afterSign gate');
assert.equal(pkg.build.mac.identity, undefined, 'generic packaging must not pin a production identity');
assert.equal(pkg.build.mac.notarize, undefined, 'generic packaging must not require release credentials');

for (const anchor of [
  "extends: 'file:package.json'",
  'forceCodeSigning: true',
  "type: 'distribution'",
  'hardenedRuntime: true',
  'strictVerify: true',
  'notarize: true',
  "afterSign: 'electron/local-concierge-call-audio-after-sign.js'",
]) assert(releasePolicy.includes(anchor), `missing production release gate: ${anchor}`);
assert(releaseConfig.includes('createElectronBuilderReleaseConfig'), 'release config must be generated only after preflight');
assert(releaseRunner.includes("['bun', ['run', 'build:standalone']]"), 'release runner must build standalone before electron-builder');
assert(releaseRunner.includes("['zsh', ['native/macos-call-audio-doctor/scripts/build.sh']]"), 'release runner must build the fixed universal doctor');
assert(releaseRunner.includes("'electron-builder.call-audio-release.cjs'"), 'release runner must select the production-only config');
assert(afterPack.includes('copyReleaseAssetsBeforeSigning'), 'afterPack must embed exact Call Audio release assets before signing');
assert(afterPack.includes('copyCallAudioDoctorBeforeSigning'), 'afterPack must embed the fixed doctor before signing');
assert(afterSign.includes('assertSignedNotarizedCallAudioApp'), 'afterSign must verify the signed/notarized app and embedded resources');
assert(releasePolicy.includes("['APPLE_ID', env.APPLE_ID]"), 'Apple ID notarization strategy must be validated');
assert(releasePolicy.includes("['APPLE_API_KEY', env.APPLE_API_KEY]"), 'API key notarization strategy must be validated');
assert(releasePolicy.includes("['APPLE_KEYCHAIN_PROFILE', env.APPLE_KEYCHAIN_PROFILE]"), 'Keychain profile notarization strategy must be validated');
assert(releasePolicy.includes('inspectPackagedReleaseAssets'), 'afterSign must consume the fixed manifest digest/package/doctor contract');
assert(releasePolicy.includes("['stapler', 'validate', appPath]"), 'afterSign must validate the stapled app ticket');
assert(releasePolicy.includes("['--assess', '--type', 'execute'"), 'afterSign must require Gatekeeper app acceptance');

const tests = spawnSync('node', ['--test', path.join(root, 'electron/local-concierge-call-audio-app-release.test.js')], {
  cwd: root,
  stdio: 'inherit',
});
assert.equal(tests.status, 0, 'Call Audio app release policy tests failed');

console.log('PASS: Call Audio app/DMG uses a dedicated fail-closed Developer ID/notarization lane while generic dist remains unchanged.');
