const fs = require('node:fs');
const path = require('node:path');
const packageManifest = require('./package.json');
const { resolveProductProfile } = require('./electron/product-profile');
const { MAC_STATIC_RESOURCE_SIGN_IGNORE } = require('./electron/native-arch-policy');

const profile = resolveProductProfile({
  explicitId: process.env.APP_PRODUCT_ID,
  cwd: __dirname,
  configuredIdentity: packageManifest.build,
});
const base = packageManifest.build || {};
const configuredMacSignIgnore = base.mac?.signIgnore == null
  ? []
  : Array.isArray(base.mac.signIgnore) ? base.mac.signIgnore : [base.mac.signIgnore];
// electron/write-app-manifest.mjs validates and writes the same directory.
const appDir = process.env.CORTEX_ELECTRON_APP_DIR || '.next/electron-app';
if (!/^\.next\/electron-app(?:-(?:arm64|x64))?$/.test(appDir)) throw new Error(`Unsupported CORTEX_ELECTRON_APP_DIR: ${appDir}`);
const fileAccessKeys = [
  'NSDesktopFolderUsageDescription',
  'NSDocumentsFolderUsageDescription',
  'NSDownloadsFolderUsageDescription',
  'NSRemovableVolumesUsageDescription',
  'NSNetworkVolumesUsageDescription',
  'NSFileProviderDomainUsageDescription',
];
const extendInfo = {
  ...(base.mac?.extendInfo || {}),
  CFBundleDisplayName: profile.marketingName,
  CFBundleName: profile.marketingName,
  LSHasLocalizedDisplayName: true,
  NSMicrophoneUsageDescription: profile.mac.microphoneUsage,
  NSAppleEventsUsageDescription: profile.mac.appleEventsUsage,
  ...(profile.mac.cameraUsage ? { NSCameraUsageDescription: profile.mac.cameraUsage } : {}),
  NSAppBundlesUsageDescription: `${profile.marketingName} updates its own application only when you choose Check for Updates or enable automatic updates.`,
  NSUserNotificationAlertStyle: 'alert',
};
const macEntitlements = profile.mac.entitlements || 'electron/entitlements.mac.plist';
for (const key of fileAccessKeys) extendInfo[key] = profile.mac.fileAccessUsage;

// Bundled DeskDive (scripts/prepare-deskdive.mjs stages one directory per
// target). Only added for an OS that has staged targets, so a build that never
// prepared DeskDive is unaffected; a build that prepared one arch but not the
// one being packaged fails on the missing source instead of shipping without it.
function deskdiveResources(osName) {
  const staged = path.join(__dirname, 'build-resources', 'deskdive');
  let present = false;
  try { present = fs.readdirSync(staged).some((name) => name.startsWith(`${osName}-`)); } catch { /* not staged */ }
  return present ? [{ from: `build-resources/deskdive/${osName}-\${arch}`, to: 'deskdive' }] : [];
}

// Bundled Skyreverse (scripts/prepare-skyreverse.mjs stages mac-arm64 from the
// sibling Rust checkout). Same opt-in rule as DeskDive: unstaged builds are
// unaffected; a staged-but-missing arch fails loudly instead of shipping
// a backend whose binary is absent.
function skyreverseResources(osName) {
  if (osName !== 'mac') return [];
  const staged = path.join(__dirname, 'build-resources', 'skyreverse');
  let present = false;
  try { present = fs.readdirSync(staged).some((name) => name.startsWith(`${osName}-`)); } catch { /* not staged */ }
  return present ? [{ from: `build-resources/skyreverse/${osName}-\${arch}`, to: 'skyreverse' }] : [];
}

module.exports = {
  ...base,
  ...(process.env.CORTEX_TARGET_NODE_MODULES ? { npmRebuild: false } : {}),
  directories: {
    ...(base.directories || {}),
    app: appDir,
  },
  appId: profile.appId,
  // Builder uses productName for OS metadata; executableName keeps the
  // update/install path and release identity stable.
  productName: profile.marketingName,
  executableName: profile.productName,
  artifactName: `${profile.productName}-${'${version}'}-${'${arch}'}.${'${ext}'}`,
  extraMetadata: {
    ...(base.extraMetadata || {}),
    name: profile.packageName,
  },
  files: [
    'package.json',
    { from: '../../electron', to: 'electron', filter: ['**/*', '!appstore-node-runtime.js', '!appstore-bun-runtime.js', '!**/*.test.js', '!**/{coverage,test,tests,__tests__,docs,example,examples}/**', '!**/*.map', '!**/!(LICENSE|LICENCE).md'] },
    { from: '../../products', to: 'products', filter: ['*/*.js', '*/profile.json', '*/observability.json'] },
    { from: '../../lib/product', to: 'lib/product', filter: ['port-policy.js'] },
    { from: '../../lib/observability', to: 'lib/observability', filter: ['source-files.json', 'route-templates.json', 'channels.json'] },
    // electron/main.js and product-profile.js require the shared port policy.
    { from: '../../lib/product', to: 'lib/product', filter: ['port-policy.js'] },
    '!**/{coverage,test,tests,__tests__,docs,example,examples}/**',
    // Zod's default runtime exports use compiled JS; src serves @zod/source.
    '!**/node_modules/zod/src{,/**}',
    '!**/*.map',
    '!**/!(LICENSE|LICENCE).md',
  ],
  // Native addons and the CUA SDK's dylib (loaded beside its addon) need real
  // filesystem paths.
  asarUnpack: [
    'node_modules/**/*.node',
    'node_modules/**/spawn-helper',
    'node_modules/@trycua/cua-driver-*/**',
    // cua-driver resolves its dylib from its own import.meta.url, so its JS (and
    // the @ubjs resolver it imports) must run from app.asar.unpacked too.
    'node_modules/@trycua/cua-driver/**',
    'node_modules/@ubjs/**',
  ],
  mac: {
    ...(base.mac || {}),
    icon: profile.mac.icon,
    artifactName: `${profile.productName}-${'${arch}'}.${'${ext}'}`,
    extendInfo,
    extraResources: [...(base.mac?.extraResources || []), ...deskdiveResources('mac'), ...skyreverseResources('mac')],
    // electron-osx-sign treats any binary-looking resource as code and would
    // timestamp hundreds of locale packs, images, fonts and model weights one
    // by one. The enclosing app signature still seals these immutable bytes.
    // verify-macho-arch audits every ignored path before accepting the bundle.
    // This also covers the read-only (0o444) W3I runtime fonts, where codesign
    // would otherwise fail writing a per-file signature xattr.
    signIgnore: [...configuredMacSignIgnore, MAC_STATIC_RESOURCE_SIGN_IGNORE],
    // Only applied when a signing identity is used (SIGNED=1); unsigned
    // release builds are unaffected.
    hardenedRuntime: true,
    entitlements: macEntitlements,
    entitlementsInherit: macEntitlements,
  },
  win: {
    ...(base.win || {}),
    icon: profile.windows.icon,
    artifactName: profile.release.windowsX64Artifact,
    extraResources: [...(base.win?.extraResources || []), ...deskdiveResources('win')],
  },
};
