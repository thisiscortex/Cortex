import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const main = fs.readFileSync(path.join(root, 'electron', 'installed-app-main.js'), 'utf8');
const preload = fs.readFileSync(path.join(root, 'electron', 'preload.js'), 'utf8');
const installer = fs.readFileSync(path.join(root, 'electron', 'installed-app-native-runtime.js'), 'utf8');
const route = fs.readFileSync(path.join(root, 'app', 'api', 'installed-apps', '[id]', 'runtime', 'install', 'route.ts'), 'utf8');
const service = fs.readFileSync(path.join(root, 'lib', 'installed-apps', 'local-runtime', 'service.ts'), 'utf8');
// The install dialog is split across a shell, its state hook and the native setup steps.
const component = ['InstallAsAppButton.tsx', 'useInstallAsAppState.ts', 'NativeSetupSteps.tsx']
  .map((file) => fs.readFileSync(path.join(root, 'components', 'installed-apps', file), 'utf8'))
  .join('\n');

assert.match(preload, /nativeInstallStatus:\s*\(id\)\s*=>\s*ipcRenderer\.invoke\('installed-apps:native-install-status', id\)/);
assert.match(preload, /installNative:\s*\(id, options\)\s*=>\s*ipcRenderer\.invoke\('installed-apps:native-install', id, options\)/);
assert.doesNotMatch(preload, /installPlan|artifactBundle|installReceiptFile/);

assert.match(main, /nativeSetupDialog\(\{\s*kind: 'install'[\s\S]*updating/);
assert.match(main, /joinStep\(`install:\$\{record\.id\}`/);
assert.match(main, /setupConsent\.clear\(record\.id\);\s*if \(!chained\)/, 'a chained install consumes its consent once');
assert.match(main, /No DMG, notarization, publication, GitHub or Cortex Builder action runs/);
const prepare = main.indexOf('transaction = await prepareNativeInstall');
const promote = main.indexOf('transaction.promoteReceipt()', prepare);
const complete = main.indexOf('body: { installCompleted: true }', promote);
const commit = main.indexOf('transaction.commit()', complete);
assert.ok(prepare >= 0 && prepare < promote && promote < complete && complete < commit, 'native install must promote receipt, commit record, then discard rollback state');
assert.match(main, /recoveredAfterResponseLoss/);
assert.match(main, /recovered\.runtime\.artifactHash !== expected\.artifactHash/);
assert.match(main, /if \(transaction\) await transaction\.rollback\(\)\.catch/);
assert.match(main, /spotlightIndexed: transaction\.receipt\.spotlightIndexed !== false/);
assert.match(main, /async function openNative\(record\)[\s\S]*restartRunning: !connected[\s\S]*record\.runtime\?\.kind === 'electron'[\s\S]*openNative\(record\)\.finally/);
assert.match(main, /removeNativeInstall\([\s\S]*installReceiptFile/);

assert.match(installer, /const installedExecutable = path\.join\(installedBundle/);
assert.match(installer, /await launch\(installedExecutable, launchEnvironment\(/);
assert.match(installer, /registerMacApplicationBundle\(installedBundle, plan\.bundleId, exec\)/);
assert.match(installer, /spawnProcess\(executable, \[\],/);
assert.match(installer, /cwd: path\.dirname\(executable\), env: environment/);
assert.doesNotMatch(installer, /await launch\(installedBundle\)/);
assert.match(installer, /await verifyBundle\(stagingBundle, plan, exec\)[\s\S]*fs\.renameSync\(staging, owner\)/);
assert.match(installer, /if \(fs\.existsSync\(backup\)\) fs\.renameSync\(backup, owner\)/);
assert.match(installer, /match\[2\]\.startsWith\(`\$\{owner\}\$\{path\.sep\}`\)/);
assert.match(installer, /fs\.rmSync\(owner, \{ recursive: true, force: true \}\)/);

assert.match(route, /requireInstalledAppsHost\(req\)/);
assert.match(route, /body\.installCompleted === true/);
assert.match(service, /completeInstalledAppNativeInstall/);
assert.match(service, /saveInstalledApp\(\{ \.\.\.app, runtime/);
// The dialog's words live in messages/*.json; every locale carries them.
for (const locale of ['en', 'vi', 'fr']) {
  const steps = JSON.parse(fs.readFileSync(path.join(root, 'messages', `${locale}.json`), 'utf8')).installApp;
  for (const key of ['actionUpdate', 'done']) assert.ok(steps.steps.native[key], `${locale} installApp.steps.native.${key}`);
  assert.ok(steps.spotlightTitle && steps.steps.build.checking && steps.runAll && steps.progress.closeHint, `${locale} native setup strings`);
}
const english = JSON.parse(fs.readFileSync(path.join(root, 'messages', 'en.json'), 'utf8')).installApp;
assert.equal(english.steps.native.actionUpdate, 'Install verified update');
assert.match(english.steps.native.done, /Native app installed/);
assert.equal(english.spotlightTitle, 'Spotlight has not indexed this app.');
assert.match(component, /steps\.native\.actionUpdate/);
assert.match(component, /spotlightTitle/);
assert.match(component, /result\.spotlightIndexed/);
assert.match(component, /steps\.build\.checking/);
assert.match(component, /runRemaining/);
assert.match(component, /cancelStep/);
assert.match(component, /setInstalledId\(result\.installedAppId!\)/);
assert.match(component, /setInstalledId\(id\)/);

console.log('PASS renderer carries only app ID; Electron owns default-Cancel native install/update');
console.log('PASS two-phase bundle, receipt and Installed App record commit has last-known-good rollback');
console.log('PASS native open and uninstall stay inside the exact Installed App owner');
console.log('PASS installed Mini App native install verification');
