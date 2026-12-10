// Verifier for scripts/electron-dev-branded-app.cjs: on macOS the development
// launcher runs a copy of Electron.app named and iconed after the product
// profile, without touching node_modules/electron, keeping the bundle id, and
// reusing the copy until its inputs change. Uses the real installed Electron
// (an APFS clone, so cheap) and a throwaway cache directory.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = fs.realpathSync(fileURLToPath(new URL('..', import.meta.url)));
const { prepareBrandedElectronApp, displayNameFor } = require('./electron-dev-branded-app.cjs');
const stock = require(path.join(root, 'node_modules', 'electron'));
const quiet = { log() {}, warn() {} };

const plistValue = (app, key) => execFileSync('/usr/bin/plutil', ['-extract', key, 'raw', path.join(app, 'Contents', 'Info.plist')], { encoding: 'utf8' }).trim();
const appOf = (executable) => path.dirname(path.dirname(path.dirname(executable)));
const profile = (marketingName, icon = 'assets/icon.icns') => ({ productName: 'Cortex', marketingName, mac: { icon } });

// Names: invalid or "Electron" fall back to productName, then to nothing.
assert.equal(displayNameFor(profile('Love W3I')), 'Love W3I');
assert.equal(displayNameFor(profile('bad/name')), 'Cortex');
assert.equal(displayNameFor({ productName: 'Electron' }), null);

// Non-macOS and the opt-out return the stock executable untouched.
const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-dev-electron-verify-'));
try {
  assert.equal(prepareBrandedElectronApp({ root, electronExecutable: stock, profile: profile('X'), platform: 'linux', cacheDir, log: quiet }), stock);
  assert.equal(prepareBrandedElectronApp({ root, electronExecutable: stock, profile: profile('X'), env: { CORTEX_DEV_BRANDED_ELECTRON: '0' }, cacheDir, log: quiet }), stock);

  if (process.platform === 'darwin') {
    const stockPlist = fs.readFileSync(path.join(appOf(stock), 'Contents', 'Info.plist'));
    const stockIcon = fs.readFileSync(path.join(appOf(stock), 'Contents', 'Resources', 'electron.icns'));

    const first = prepareBrandedElectronApp({ root, electronExecutable: stock, profile: profile('Love W3I'), cacheDir, log: quiet });
    assert.notEqual(first, stock);
    const app = appOf(first);
    assert.equal(path.basename(app), 'Love W3I.app');
    assert.ok(fs.existsSync(first), 'branded executable exists');
    assert.equal(plistValue(app, 'CFBundleName'), 'Love W3I');
    assert.equal(plistValue(app, 'CFBundleDisplayName'), 'Love W3I');
    assert.equal(plistValue(app, 'CFBundleIdentifier'), plistValue(appOf(stock), 'CFBundleIdentifier'), 'bundle id unchanged');
    assert.deepEqual(fs.readFileSync(path.join(app, 'Contents', 'Resources', 'electron.icns')), fs.readFileSync(path.join(root, 'assets', 'icon.icns')));
    assert.match(execFileSync(first, ['-e', 'process.stdout.write(process.versions.electron)'], { encoding: 'utf8', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }), /^\d+\./);
    // node_modules/electron is never modified.
    assert.deepEqual(fs.readFileSync(path.join(appOf(stock), 'Contents', 'Info.plist')), stockPlist);
    assert.deepEqual(fs.readFileSync(path.join(appOf(stock), 'Contents', 'Resources', 'electron.icns')), stockIcon);

    // Same inputs: the copy is reused, not rebuilt.
    const marker = path.join(app, 'Contents', '.verify-marker');
    fs.writeFileSync(marker, '');
    assert.equal(prepareBrandedElectronApp({ root, electronExecutable: stock, profile: profile('Love W3I'), cacheDir, log: quiet }), first);
    assert.ok(fs.existsSync(marker), 'unchanged inputs reuse the copy');

    // A rename rebuilds and leaves only the new copy.
    const renamed = prepareBrandedElectronApp({ root, electronExecutable: stock, profile: profile('Other Name'), cacheDir, log: quiet });
    assert.equal(plistValue(appOf(renamed), 'CFBundleName'), 'Other Name');
    assert.ok(!fs.existsSync(app), 'the old copy is removed');

    // A missing icon still renames and keeps Electron's icon.
    const noIcon = prepareBrandedElectronApp({ root, electronExecutable: stock, profile: profile('No Icon', 'assets/missing.icns'), cacheDir, log: quiet });
    assert.deepEqual(fs.readFileSync(path.join(appOf(noIcon), 'Contents', 'Resources', 'electron.icns')), stockIcon);

    // A broken source falls back to whatever executable was given.
    const bogus = path.join(cacheDir, 'Nope.app', 'Contents', 'MacOS', 'Electron');
    assert.equal(prepareBrandedElectronApp({ root, electronExecutable: bogus, profile: profile('Love W3I'), cacheDir, log: quiet }), bogus);
  }
  console.log('verify:electron-dev-branded-app passed');
} finally {
  fs.rmSync(cacheDir, { recursive: true, force: true });
}
