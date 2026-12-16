import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { displayTag, isNewerReleaseTag, latestReleaseTagFromRedirect } from '../lib/version-tag';
import { assertW3iReleaseIdentity } from './configure-w3i-release-identity';
import { normalizeLf } from './lib/verification-platform.mjs';

const root = process.cwd();
const require = createRequire(import.meta.url);

const read = (relativePath: string) => normalizeLf(fs.readFileSync(path.join(root, relativePath), 'utf8'));
const requireText = (source: string, expected: string, message = expected) => {
  assert.ok(source.includes(expected), `missing W3I release invariant: ${message}`);
};
const rejectText = (source: string, rejected: string, message = rejected) => {
  assert.ok(!source.includes(rejected), `unexpected W3I release value: ${message}`);
};

const sourcePackage = JSON.parse(read('package.json'));
const profile = JSON.parse(read('products/w3i/profile.json'));
assertW3iReleaseIdentity(sourcePackage, profile);
const distributionRepository = profile.release.distributionRepository;
assert.equal(profile.marketingName, 'Web3Intelligence');

const {
  PROFILES,
  productStateDirectory,
  productUserDataDirectory,
  resolveProductProfile,
} = require('../electron/product-profile');
assert.equal(resolveProductProfile({ explicitId: 'w3i', branchName: 'main' }).id, 'w3i');
assert.equal(resolveProductProfile({ branchName: 'w3i-main' }).id, 'w3i');
assert.notEqual(productStateDirectory(PROFILES.w3i, '/tmp'), productStateDirectory(PROFILES.cortex, '/tmp'));
assert.notEqual(productUserDataDirectory(PROFILES.w3i, '/tmp'), productUserDataDirectory(PROFILES.cortex, '/tmp'));
assert.notEqual(PROFILES.w3i.browserPartition, PROFILES.cortex.browserPartition);

process.env.APP_PRODUCT_ID = 'w3i';
delete require.cache[require.resolve('../electron-builder.config.cjs')];
const builder = require('../electron-builder.config.cjs');
assert.equal(builder.appId, profile.appId);
assert.equal(builder.productName, profile.marketingName);
assert.equal(builder.executableName, profile.productName);
assert.equal(builder.mac.extendInfo.CFBundleDisplayName, profile.marketingName);
assert.equal(builder.extraMetadata.name, profile.packageName);
assert.equal(builder.mac.artifactName.replace('${arch}', 'arm64').replace('${ext}', 'zip'), profile.release.macArm64Artifact);
assert.equal(builder.mac.artifactName.replace('${arch}', 'x64').replace('${ext}', 'zip'), profile.release.macX64Artifact);
assert.equal(builder.win.artifactName, profile.release.windowsX64Artifact);

const electronMain = read('electron/main.js');
const sessionsApp = read('components/SessionsApp.tsx');
const chatComposer = read('components/chat/composer/ChatComposer.tsx');
const sharedPreload = read('electron/preload.js');
const electronExtensions = read('products/w3i/electron-extensions.js');
const preloadExtensions = read('products/w3i/preload-extensions.js');
const appStoreCatalog = read('lib/appstore.ts');
const w3iCatalog = read('products/w3i/extensions.ts');
requireText(electronMain, 'resolveProductProfile({');
requireText(electronMain, 'title: `About ${ACTIVE_PRODUCT_PROFILE.marketingName}`');
requireText(sessionsApp, '<h1 title={ACTIVE_PRODUCT_PROFILE.marketingName}>{ACTIVE_PRODUCT_PROFILE.marketingName}</h1>');
requireText(chatComposer, "{ label: ACTIVE_PRODUCT_PROFILE.marketingName, logo: '/cortex-logo.png' }");
requireText(electronMain, "explicitId: app.isPackaged ? null : (process.platform === 'win32' ? installedAppShellProductId() : null) || process.env.APP_PRODUCT_ID");
requireText(electronMain, 'applyDevelopmentInstanceIdentity(app, ACTIVE_PRODUCT_PROFILE)');
requireText(electronMain, "ACTIVE_PRODUCT_USER_DATA = app.getPath('userData')");
assert.ok(
  electronMain.indexOf('applyDevelopmentInstanceIdentity(app, ACTIVE_PRODUCT_PROFILE)') < electronMain.indexOf('claimSingleInstance(app)'),
  'W3I userData must be isolated before the single-instance lock',
);
// A packaged W3I keeps its released name and profile, even with the dev flag set.
const { applyDevelopmentInstanceIdentity } = require('../electron/development-instance');
const packagedAppData = path.join(os.tmpdir(), 'w3i-release-verify-app-data');
const packagedUserData = productUserDataDirectory(PROFILES.w3i, packagedAppData);
const packagedIdentityCalls: Array<[string, string]> = [];
const packagedIdentity = applyDevelopmentInstanceIdentity({
  isPackaged: true,
  getPath: () => packagedAppData,
  setName: (name: string) => packagedIdentityCalls.push(['name', name]),
  setPath: (name: string, value: string) => packagedIdentityCalls.push([name, value]),
}, PROFILES.w3i, { CORTEX_ELECTRON_DEV_INSTANCE: '1' });
assert.deepEqual(packagedIdentityCalls, [
  ['name', profile.marketingName],
  ['userData', packagedUserData],
  ['sessionData', packagedUserData],
]);
assert.equal(packagedIdentity.appUserModelId, profile.appId);
for (const directImport of [
  "require('./w3i-hedge-fund-main')",
  "require('./w3i-auction-main')",
  "require('./sweet-wallet-dashboard-main')",
  "require('./report-web-main')",
]) rejectText(electronMain, directImport, 'shared Electron main must not import W3I controllers');
for (const owner of [
  'createW3iHedgeFundController',
  'createW3iAuctionController',
  'createSweetWalletDashboardController',
  'createReportWebController',
]) requireText(electronExtensions, owner, `W3I Electron extension owns ${owner}`);
rejectText(sharedPreload, 'w3iHedgeFund: {', 'shared preload must not expose W3I bridges');
requireText(preloadExtensions, 'w3iHedgeFund: {');
requireText(preloadExtensions, 'sweetWalletDashboard: {');
requireText(preloadExtensions, 'reportWeb: {');
rejectText(appStoreCatalog, 'Use W3I MetaMask to fund Hyperliquid vaults', 'shared App Store catalog must not own W3I definitions');
requireText(w3iCatalog, 'Use W3I MetaMask to fund Hyperliquid vaults');

for (const workflowPath of ['.github/workflows/release.yml', '.github/workflows/release-windows.yml']) {
  const workflow = read(workflowPath);
  requireText(workflow, 'APP_PRODUCT_ID: w3i');
  requireText(workflow, 'release-repository.mjs --check-private');
  requireText(workflow, 'secrets.DIST_REPO_TOKEN');
  rejectText(workflow, 'github.repository }}');
  requireText(workflow, 'bun scripts/verify-w3i-release.ts');
  rejectText(workflow, 'appfactory123/cortex-ai-sessions-dist');
}

const localMacRelease = read('release-macos-local.sh');
const localWindowsRelease = read('release-windows-local.ps1');
requireText(localMacRelease, 'export APP_PRODUCT_ID=w3i');
requireText(localWindowsRelease, "$env:APP_PRODUCT_ID = 'w3i'");
requireText(localMacRelease, 'RELEASE_ARCH=both');
requireText(localMacRelease, 'APP_ASSETS+=');
assert.equal(profile.release.macX64Artifact, 'W3I-x64.zip');
requireText(read('.github/workflows/release.yml'), 'runner: macos-15-intel');
requireText(read('.github/workflows/release.yml'), 'needs: [build, support-bundle, smoke-intel]');
rejectText(read('install.sh'), 'W3I currently supports Apple Silicon Macs only.');
// The packaged profile (resources/product-profile.json) is checked against the
// W3I identity by the shared Windows release-artifact verifier.
requireText(localWindowsRelease, "verify-windows-release-artifacts.mjs $Root $Tag $Commit $PublishRepo $TargetArch $InstallAsset $PackagedAppId $PackagedProductName 'W3I'");
requireText(localWindowsRelease, "$PackagedAppId = if ($ReleasePrerelease) { $ExpectedAppId } else { 'com.appfactory123.w3i' }");
requireText(localWindowsRelease, 'W3I-win-$TargetArch.zip');
requireText(localWindowsRelease, "'--product', 'W3I'");
requireText(localMacRelease, 'W3I-Installer.dmg');

const macInstaller = read('install.sh');
const windowsInstaller = read('install.ps1');
requireText(macInstaller, `REPO="\${CORTEX_SOURCE_REPO:-${distributionRepository}}"`);
requireText(macInstaller, 'APP_NAME="W3I"');
requireText(macInstaller, profile.stateDirectoryName);
requireText(windowsInstaller, `'${distributionRepository}'`);
requireText(windowsInstaller, "$APP_NAME    = 'W3I'");
requireText(windowsInstaller, profile.stateDirectoryName);

assert.equal(displayTag('w3i-v1.2.3'), 'v1.2.3');
assert.equal(isNewerReleaseTag('v1.2.2', 'w3i-v1.2.3'), true);
assert.equal(
  latestReleaseTagFromRedirect(
    `https://github.com/${distributionRepository}/releases/tag/w3i-v1.2.3`,
    distributionRepository,
  ),
  'w3i-v1.2.3',
);
assert.equal(
  latestReleaseTagFromRedirect(
    'https://github.com/appfactory123/cortex-ai-sessions-dist/releases/tag/cortex-v9.9.9',
    distributionRepository,
  ),
  null,
);

if (fs.existsSync(path.join(root, '.gitattributes'))) {
  rejectText(read('.gitattributes'), 'merge=ours', 'merge=ours policy must not be introduced');
}
assert.equal(path.basename(productStateDirectory(PROFILES.w3i, os.homedir())), profile.stateDirectoryName);

console.log('W3I release/profile/extension verification passed.');
