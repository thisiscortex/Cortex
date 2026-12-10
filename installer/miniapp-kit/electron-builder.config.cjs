'use strict';
// Managed by Cortex Builder: rewritten on every sync, so change the app instead.
// Cortex Builder runs it through package.json's dist:mac / dist:win scripts; the
// version comes from the release tag (MINIAPP_VERSION), so the installer name is
// known before the build.

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const version = process.env.MINIAPP_VERSION || '0.0.0';
// A signed release (Cortex Builder sets MINIAPP_SIGNED=1) is Developer ID signed and
// notarized with the App Store Connect key Builder keeps in CORTEX_SIGNING_DIR.
const signed = process.env.MINIAPP_SIGNED === '1';

function loadNotaryKey() {
  const dir = process.env.CORTEX_SIGNING_DIR;
  if (!dir) throw new Error('Signing is on but Builder has no signing folder.');
  const values = {};
  for (const line of fs.readFileSync(path.join(dir, 'notary.env'), 'utf8').split(/\r?\n/)) {
    const match = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line.trim());
    if (match) values[match[1]] = match[2];
  }
  process.env.APPLE_API_KEY = path.join(dir, path.basename(values.NOTARY_P8 || 'AuthKey.p8'));
  process.env.APPLE_API_KEY_ID = values.NOTARY_KEY_ID;
  process.env.APPLE_API_ISSUER = values.NOTARY_ISSUER_ID;
}
if (signed) loadNotaryKey();

// The app's own build/icon.* when it has one, else the icon Builder draws from the
// letters and colour chosen in Cortex.
function cortexIcon(own) {
  const has = (file) => fs.existsSync(path.join(__dirname, file));
  return !own.some((name) => has(path.join('build', name))) && has('cortex-icon.png') ? { icon: 'cortex-icon.png' } : {};
}

module.exports = {
  appId: __APP_ID__,
  productName: __PRODUCT_NAME__,
  directories: { output: 'dist-electron' },
  extraMetadata: { version },
  // The computer-control relay is run by a child process, which needs a real file.
  asarUnpack: ['vendor/miniapp-cli-sdk/**'],
  files: [
    '**/*',
    '!dist-electron/**',
    '!.github/**',
    // The Cortex App Store source describes the app; it is not part of it.
    '!appstore/**',
    '!.git/**',
    '!bun.lock',
    '!electron-builder.cortex.cjs',
    '!*.md',
  ],
  mac: {
    category: 'public.app-category.productivity',
    ...cortexIcon(['icon.icns', 'icon.png']),
    // electron-builder names the helper apps in NFD, and Electron finds them through
    // CFBundleName. Without the same form, a name with accents quits on launch.
    extendInfo: { CFBundleName: __PRODUCT_NAME__.normalize('NFD') },
    // Unsigned release: the bundle is ad-hoc signed in afterPack so Apple Silicon will launch it.
    // Signed release: electron-builder finds the Developer ID identity and notarizes.
    ...(signed ? { hardenedRuntime: true, notarize: true } : { identity: null }),
    target: [{ target: 'dmg' }],
  },
  dmg: { artifactName: __SLUG__ + '-${version}-mac-${arch}.${ext}' },
  win: { ...cortexIcon(['icon.ico', 'icon.png']), target: [{ target: 'nsis', arch: ['x64'] }] },
  nsis: {
    oneClick: false,
    allowToChangeInstallationDirectory: true,
    artifactName: __SLUG__ + '-${version}-win-${arch}.${ext}',
  },
  afterPack: async (context) => {
    if (context.electronPlatformName !== 'darwin' || signed) return;
    const app = path.join(context.appOutDir, context.packager.appInfo.productFilename + '.app');
    if (!fs.existsSync(app)) throw new Error('Packaged app not found: ' + app);
    execFileSync('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' });
  },
};
