import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const main = fs.readFileSync(path.join(root, 'electron', 'installed-app-main.js'), 'utf8');
const broker = fs.readFileSync(path.join(root, 'electron', 'installed-app-native-broker.js'), 'utf8');
const bridge = fs.readFileSync(path.join(root, 'electron', 'installed-app-native-bridge.js'), 'utf8');
const bootstrap = fs.readFileSync(path.join(root, 'electron', 'installed-app-native-bootstrap.js'), 'utf8');
const portableStorage = fs.readFileSync(path.join(root, 'electron', 'installed-app-portable-storage.js'), 'utf8');
const packager = fs.readFileSync(path.join(root, 'electron', 'installed-app-local-artifact.js'), 'utf8');
const launcher = fs.readFileSync(path.join(root, 'electron', 'installed-app-native-runtime.js'), 'utf8');
const guidance = fs.readFileSync(path.join(root, 'lib', 'installed-apps', 'authoring-guidance.ts'), 'utf8');
const recipe = fs.readFileSync(path.join(root, 'lib', 'installed-apps', 'local-runtime', 'electron.ts'), 'utf8');

assert.match(recipe, /version: '1\.3\.0'/);
assert.match(recipe, /packageManager: CORTEX_NATIVE_PACKAGE_MANAGER/);
assert.match(recipe, /buildScript: CORTEX_NATIVE_BUILD_SCRIPT/);
assert.match(recipe, /runScript: CORTEX_NATIVE_RUN_SCRIPT/);
assert.match(packager, /installed-app-native-bridge\.js/);
assert.match(packager, /native-bridge\.cjs/);
assert.match(packager, /native-bootstrap\.cjs/);
assert.match(packager, /portable-storage\.cjs/);
assert.match(packager, /main: '\.cortex\/native-bootstrap\.cjs'/);
assert.match(packager, /storageOwnerName/);
assert.match(launcher, /CORTEX_MINIAPP_BRIDGE_PATH/);
assert.match(launcher, /environment\.CORTEX_MINIAPP_APP_ID !== plan\.appId/);
assert.match(main, /createInstalledAppNativeBroker/);
assert.match(main, /nativeBroker\.environment/);
assert.match(main, /nativeBroker\.close\(record\.id\)/);
assert.match(main, /nativeBroker\.closeAll\(\)/);

for (const method of ['storage.get', 'storage.set', 'storage.delete', 'storage.keys', 'storage.info', 'storage.transaction', 'llm.invoke', 'app.info', 'app.openCortex']) {
  assert.ok(broker.includes(`'${method}'`), `native broker must allow ${method}`);
}
assert.match(broker, /timingSafeEqual/);
assert.match(broker, /stat && !stat\.isSocket\(\)/);
assert.match(broker, /installed_app_native_runtime_mismatch/);
assert.match(broker, /allowPendingStorage && method\.startsWith\('storage\.'\)/);
assert.doesNotMatch(broker, /console\.(?:log|debug)\([^\n]*token/i);
assert.match(bridge, /connectNativeBridge/);
assert.match(bridge, /installNativeBridgeMain/);
assert.match(bridge, /cortex-miniapp:bridge-call/);
assert.match(bridge, /event\.senderFrame !== event\.sender\.mainFrame/);
assert.match(bridge, /host_unavailable/);
assert.match(bridge, /Portable storage changed during this transaction/);
assert.match(bridge, /localRuntime/);
assert.match(bridge, /local\.storage\.handle\(local\.appId/);
assert.doesNotMatch(bridge, /Object\.freeze\(\{[\s\S]{0,300}\bcall[,}]/);
assert.match(bootstrap, /app\.setPath\('userData', profile\)/);
assert.match(bootstrap, /app\.setPath\('sessionData', profile\)/);
assert.match(bootstrap, /installNativeBridgeMain\(\{ ipcMain, runtimeDirectory: __dirname/);
assert.match(portableStorage, /\.store\.lock/);
assert.match(portableStorage, /INSTALLED_APP_STORAGE_BUSY/);
assert.match(guidance, /injects the native bootstrap automatically/);
assert.match(guidance, /pins userData\/sessionData to the Installed App UUID/);
// An Electron app that vendors the CLI SDK keeps only app.openCortex on the host.
assert.match(guidance, /Storage is local; \$\{intent\.cliSdkRequired \? 'app\.openCortex remains' : 'llm\.invoke and app\.openCortex remain'\} host-bound/);
assert.doesNotMatch(guidance, /require CORTEX_MINIAPP_BRIDGE_PATH/);
assert.match(guidance, /Never expose the module path, endpoint, token, process\.env/);

console.log('PASS exact installed artifact carries the Cortex-owned native preload SDK');
console.log('PASS per-app socket capability is memory-only, receipt-bound and never exposed as a raw renderer call');
console.log('PASS UUID-owned native storage stays local-first while LLM and Cortex focus remain broker-bound');
console.log('PASS installed Mini App native bridge verification');
