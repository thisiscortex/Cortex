const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {
  PROFILES,
  applyProductEnvironment,
  productStateDirectory,
  productUserDataDirectory,
  resolveProductProfile,
  validateProductProfile,
} = require('./product-profile');

test('explicit product selection wins over baked and branch identity', () => {
  const resourcesPath = fs.mkdtempSync(path.join(os.tmpdir(), 'product-profile-'));
  fs.writeFileSync(path.join(resourcesPath, 'product-profile.json'), JSON.stringify(PROFILES.cortex));
  assert.equal(resolveProductProfile({ explicitId: 'w3i', resourcesPath, branchName: 'main' }).id, 'w3i');
});

test('packaged profile wins over checkout branch', () => {
  const resourcesPath = fs.mkdtempSync(path.join(os.tmpdir(), 'product-profile-'));
  fs.writeFileSync(path.join(resourcesPath, 'product-profile.json'), JSON.stringify(PROFILES.w3i));
  assert.equal(resolveProductProfile({ resourcesPath, branchName: 'main' }).id, 'w3i');
});

test('checkout branch selects W3I and fallback selects Cortex', () => {
  assert.equal(resolveProductProfile({ branchName: 'w3i-main' }).id, 'w3i');
  assert.equal(resolveProductProfile({ branchName: '' }).id, 'cortex');
  assert.equal(resolveProductProfile({ branchName: 'feature/example' }).id, 'cortex');
});

test('source identity supports detached W3I releases and Cortex Development builds', () => {
  assert.equal(resolveProductProfile({
    branchName: '',
    configuredIdentity: { productName: 'W3I', appId: 'com.appfactory123.w3i' },
  }).id, 'w3i');
  const development = resolveProductProfile({
    branchName: 'feature/build',
    configuredIdentity: { productName: 'Cortex Development', appId: 'com.local.cortex.development' },
  });
  assert.equal(development.id, 'cortex');
  assert.equal(development.productName, 'Cortex Development');
  assert.equal(development.stateDirectoryName, '.cortex-ai-sessions-development');
  // The official profile is unbranded, so the display name follows productName.
  assert.equal(development.marketingName, 'Cortex Development');
  assert.equal(development.branding.documentTitle, 'Cortex Development');
});

test('invalid explicit ids and unsafe profiles fail closed', () => {
  assert.throws(() => resolveProductProfile({ explicitId: 'other', branchName: 'main' }), /must be one of/);
  assert.throws(() => validateProductProfile({ ...PROFILES.w3i, stateDirectoryName: '../shared' }), /hidden home-directory/);
  assert.throws(() => validateProductProfile({ ...PROFILES.w3i, browserPartition: 'temporary' }), /persistent/);
});

test('environment, state, and Electron userData remain product-isolated', () => {
  const environment = {};
  applyProductEnvironment(PROFILES.w3i, environment);
  assert.deepEqual(environment, {
    APP_PRODUCT_ID: 'w3i',
    NEXT_PUBLIC_APP_PRODUCT_ID: 'w3i',
    APP_BROWSER_PARTITION: PROFILES.w3i.browserPartition,
    APP_BROWSER_NAME: PROFILES.w3i.browserName,
  });
  assert.equal(productStateDirectory(PROFILES.cortex, '/home/test'), path.join('/home/test', '.cortex-ai-sessions'));
  assert.equal(productStateDirectory(PROFILES.w3i, '/home/test'), path.join('/home/test', '.cortex-ai-sessions-w3i'));
  assert.notEqual(
    productUserDataDirectory(PROFILES.cortex, '/app-data'),
    productUserDataDirectory(PROFILES.w3i, '/app-data'),
  );
});

test('desktop and App Store port ranges are product- and mode-isolated', () => {
  assert.deepEqual(PROFILES.cortex.loopbackPorts.desktop.development, [31000, 31999]);
  assert.deepEqual(PROFILES.cortex.loopbackPorts.desktop.production, [32000, 32999]);
  assert.deepEqual(PROFILES.w3i.loopbackPorts.desktop.development, [33000, 33999]);
  assert.deepEqual(PROFILES.w3i.loopbackPorts.desktop.production, [34000, 34999]);
  assert.deepEqual(PROFILES.cortex.loopbackPorts.appStore.development, [35000, 35999]);
  assert.deepEqual(PROFILES.cortex.loopbackPorts.appStore.production, [36000, 36999]);
  assert.deepEqual(PROFILES.w3i.loopbackPorts.appStore.development, [37000, 37999]);
  assert.deepEqual(PROFILES.w3i.loopbackPorts.appStore.production, [38000, 38999]);
  assert.throws(
    () => validateProductProfile({
      ...PROFILES.w3i,
      loopbackPorts: {
        ...PROFILES.w3i.loopbackPorts,
        desktop: { ...PROFILES.w3i.loopbackPorts.desktop, development: [33000, 70000] },
      },
    }),
    /ordered ports/,
  );
});

test('W3I display name does not change executable, release or state identity', () => {
  const profile = PROFILES.w3i;
  assert.equal(profile.marketingName, 'Web3Intelligence');
  assert.equal(profile.productName, 'W3I');
  assert.equal(profile.electronUserDataName, 'W3I');
  assert.equal(profile.stateDirectoryName, '.cortex-ai-sessions-w3i');
  const previous = process.env.APP_PRODUCT_ID;
  try {
    process.env.APP_PRODUCT_ID = 'w3i';
    const builderConfig = require('../electron-builder.config.cjs');
    assert.equal(builderConfig.productName, profile.marketingName);
    assert.equal(builderConfig.executableName, profile.productName);
    assert.match(builderConfig.artifactName, /^W3I-/);
    assert.equal(builderConfig.mac.extendInfo.CFBundleDisplayName, profile.marketingName);
  } finally {
    if (previous === undefined) delete process.env.APP_PRODUCT_ID;
    else process.env.APP_PRODUCT_ID = previous;
  }
});

test('packaged product profile ships its CommonJS port policy dependency', () => {
  const builderConfig = require('../electron-builder.config.cjs');
  assert.equal(builderConfig.files.some((entry) => (
    entry && typeof entry === 'object'
      && entry.to === 'lib/product'
      && Array.isArray(entry.filter)
      && entry.filter.includes('port-policy.js')
  )), true);
});

test('desktop lifecycle leaves the retired ChatGPT browser daemon and profile alone', () => {
  const source = fs.readFileSync(path.join(__dirname, 'main.js'), 'utf8');
  assert.doesNotMatch(source, /killCodexDaemon|codex_browser_daemon\.py|\.codex-browser-profile/);
});

test('macOS signing ignores only the shared reviewed static-resource policy', () => {
  const { MAC_STATIC_RESOURCE_SIGN_IGNORE } = require('./native-arch-policy');
  const builderConfig = require('../electron-builder.config.cjs');
  assert(builderConfig.mac.signIgnore.includes(MAC_STATIC_RESOURCE_SIGN_IGNORE));
  const ignored = new RegExp(MAC_STATIC_RESOURCE_SIGN_IGNORE, 'i');
  assert.equal(ignored.test('/App.app/Contents/Resources/app.asar'), true);
  assert.equal(ignored.test('/App.app/Contents/Resources/addon.node'), false);
  assert.equal(ignored.test('/App.app/Contents/Frameworks/Helper.app'), false);
});

test('local macOS ad-hoc signing follows the active product and packager entitlements', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'scripts/sign-macos-local-adhoc.mjs'), 'utf8');
  assert.match(source, /resolveProductProfile\(\)/);
  assert.match(source, /require\('\.\.\/electron-builder\.config\.cjs'\)\.mac\.entitlements/);
  assert.match(source, /profile\.productName/);
  assert.match(source, /CFBundleExecutable/);
  assert.match(source, /\$\{helperBase\} Helper\$\{suffix\}\.app/);
  assert.match(source, /ignore: \(file\) => staticResource\.test\(file\)/);
  assert.doesNotMatch(source, /Cortex Helper/);
});

test('macOS bundle keeps W3I path and writes localized display metadata', () => {
  const plist = require('plist');
  const { writeMacDisplayName } = require('./after-pack');
  const bundle = fs.mkdtempSync(path.join(os.tmpdir(), 'W3I-display-'));
  const contents = path.join(bundle, 'Contents');
  fs.mkdirSync(contents);
  const infoPath = path.join(contents, 'Info.plist');
  fs.writeFileSync(infoPath, plist.build({ CFBundleExecutable: 'W3I', CFBundleIdentifier: PROFILES.w3i.appId }));
  writeMacDisplayName(bundle, PROFILES.w3i.marketingName);
  const info = plist.parse(fs.readFileSync(infoPath, 'utf8'));
  assert.equal(info.CFBundleExecutable, 'W3I');
  assert.equal(info.CFBundleDisplayName, 'Web3Intelligence');
  assert.equal(info.CFBundleName, 'Web3Intelligence');
  assert.equal(info.LSHasLocalizedDisplayName, true);
  assert.match(fs.readFileSync(path.join(contents, 'Resources/en.lproj/InfoPlist.strings'), 'utf8'),
    /CFBundleDisplayName = "Web3Intelligence";/);
});

test('user-facing product copy reads the marketing name', () => {
  for (const relative of [
    'electron/main.js', 'app/api/about/route.ts', 'components/AboutPage.tsx',
    'components/updater/AutoUpdater.tsx', 'components/SessionsApp.tsx',
  ]) {
    const source = fs.readFileSync(path.join(__dirname, '..', relative), 'utf8');
    assert.equal(/ACTIVE_PRODUCT_PROFILE\.productName\b/.test(source), false, `${relative} uses the technical name in visible copy`);
  }
});
