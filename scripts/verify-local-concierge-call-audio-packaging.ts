import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative: string) => readFileSync(path.join(root, relative), 'utf8');

const assets = read('electron/local-concierge-call-audio-assets.js');
const afterPack = read('electron/after-pack.js');
const preload = read('electron/preload.js');
const main = read('electron/main.js');

for (const fixedResource of [
  "const RESOURCE_DIRECTORY = 'cortex-call-audio'",
  "const PACKAGED_MANIFEST_NAME = 'CortexCallAudio.release.json'",
  "const PACKAGED_SHA256_NAME = 'CortexCallAudio.release.sha256'",
  "const PACKAGED_DOCTOR_NAME = 'cortex-call-audio-doctor'",
]) assert(assets.includes(fixedResource), `missing fixed signed resource contract: ${fixedResource}`);

for (const forbidden of [
  'CortexCallAudioDevelopment.pkg',
  'BlackHole',
  "require('child_process')",
  'sudo ',
  '/usr/sbin/installer',
]) assert(!assets.includes(forbidden), `production installer boundary contains forbidden fallback/action: ${forbidden}`);

assert(assets.includes('sha256FileSync(packagePath) !== manifest.package.sha256'), 'runtime must hash the fixed packaged installer');
assert(assets.includes('stat.isSymbolicLink() || !stat.isFile()'), 'runtime must reject symlink/non-file assets');
assert(assets.includes('event.senderFrame !== event.sender.mainFrame'), 'IPC must require the top frame');
assert(assets.includes('new URL(event.senderFrame.url).href === new URL(appUrl).href'), 'IPC must require the exact app URL');
assert(assets.includes('await shell.openPath(assets.packagePath)'), 'explicit setup must delegate only the fixed package to macOS Installer');

assert(afterPack.includes('CORTEX_CALL_AUDIO_RELEASE_ASSET_DIR'), 'afterPack must accept the release asset directory only as a build input');
assert(afterPack.includes('copyReleaseAssetsBeforeSigning'), 'afterPack must copy verified release assets before signing');
assert(afterPack.includes('copyCallAudioDoctorBeforeSigning'), 'afterPack must copy the fixed production probe into signed resources');
assert(!main.includes('CORTEX_CALL_AUDIO_RELEASE_ASSET_DIR'), 'runtime main must not read a release build directory');

assert(preload.includes("process.platform === 'darwin' && !process.defaultApp"), 'dev/non-mac preload must omit production setup');
assert(preload.includes('openInstaller: () => ipcRenderer.invoke'), 'preload must expose a no-argument explicit installer action');
assert(main.includes("app.isPackaged && process.platform === 'darwin'"), 'main must register setup only in packaged macOS');
assert(main.includes('enablePackagedCallAudioFeatureDefaults'), 'packaged signed assets must enable product defaults before the Next child starts');
assert(main.includes('createPackagedCallAudioInstalledStateReader'), 'packaged status must use the fixed CoreAudio doctor instead of trusting files alone');

const tests = spawnSync('node', ['--test', path.join(root, 'electron/local-concierge-call-audio-assets.test.js')], {
  cwd: root,
  stdio: 'inherit',
});
assert.equal(tests.status, 0, 'packaged Call Audio asset/IPC tests failed');

console.log('PASS: production Call Audio assets are pinned, hash-verified, signed-resource-only, and opened solely by an exact trusted renderer click.');
