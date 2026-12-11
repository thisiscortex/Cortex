#!/usr/bin/env node

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const plist = require('plist');
const { signAsync } = require('@electron/osx-sign');
const { MAC_STATIC_RESOURCE_SIGN_IGNORE } = require('../electron/native-arch-policy.js');
const { resolveProductProfile } = require('../electron/product-profile.js');

if (process.platform !== 'darwin' || process.env.CSC_IDENTITY_AUTO_DISCOVERY !== 'false') process.exit(0);

const identity = process.env.CORTEX_LOCAL_CODESIGN_IDENTITY || '-';
const profile = resolveProductProfile();
const app = path.resolve(process.argv[2] || `dist-electron/mac-arm64/${profile.productName}.app`);
if (!fs.existsSync(app) || !app.endsWith('.app')) throw new Error(`Local macOS app not found: ${app}`);
// Names come from the bundle itself, not the product profile: a development
// identity ("Cortex Development") or a product whose bundle and executable names
// differ (W3I) renames the executable and every helper bundle.
const executableName = execFileSync(
  '/usr/bin/plutil',
  ['-extract', 'CFBundleExecutable', 'raw', '-o', '-', path.join(app, 'Contents', 'Info.plist')],
  { encoding: 'utf8' },
).trim() || path.basename(app, '.app');
const HELPER_ENTITLEMENTS = [
  ['', 'default.darwin.plist'],
  [' (Renderer)', 'default.darwin.renderer.plist'],
  [' (GPU)', 'default.darwin.gpu.plist'],
  [' (Plugin)', 'default.darwin.plugin.plist'],
];
const frameworkEntries = fs.readdirSync(path.join(app, 'Contents', 'Frameworks'));
const helperBase = frameworkEntries.map((name) => /^(.+) Helper\.app$/.exec(name)?.[1]).find(Boolean) || executableName;
const entitlements = path.resolve(require('../electron-builder.config.cjs').mac.entitlements);
const staticResource = new RegExp(MAC_STATIC_RESOURCE_SIGN_IGNORE, 'i');
const entitlementRoot = path.resolve('node_modules/@electron/osx-sign/entitlements');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-adhoc-entitlements-'));
const axeEntitlements = path.join(temp, 'ios-simulator-axe.plist');
fs.writeFileSync(axeEntitlements, plist.build({
  'com.apple.security.cs.disable-library-validation': true,
}), { mode: 0o600 });
// The managed App Store runtimes (Node, bun) JIT-compile. Re-signing them with the
// hardened runtime strips the entitlements their upstream signatures carry, and V8
// then aborts creating its first isolate (CodeRange reservation) — `node --version`
// still works, any script does not. Preserve the JIT pair and the upstream
// Node allowance for third-party native addons.
const managedRuntimeDir = `${path.sep}Contents${path.sep}Resources${path.sep}appstore-node${path.sep}bin${path.sep}`;
const managedRuntimeEntitlements = path.join(temp, 'appstore-runtime.plist');
fs.writeFileSync(managedRuntimeEntitlements, plist.build({
  'com.apple.security.cs.allow-jit': true,
  'com.apple.security.cs.allow-unsigned-executable-memory': true,
}), { mode: 0o600 });

const managedNodeEntitlements = path.join(temp, 'appstore-node.plist');
fs.writeFileSync(managedNodeEntitlements, plist.build({
  ...plist.parse(fs.readFileSync(managedRuntimeEntitlements, 'utf8')),
  'com.apple.security.cs.disable-library-validation': true,
}), { mode: 0o600 });

const runCodesign = (args) => execFileSync('/usr/bin/codesign', args, { stdio: 'inherit' });

function removeStaticResourceSignatures(directory) {
  let removed = 0;
  const visit = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const candidate = path.join(current, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) visit(candidate);
      else if (entry.isFile() && staticResource.test(candidate)) {
        const result = spawnSync('/usr/bin/codesign', ['--remove-signature', candidate], { stdio: 'ignore' });
        if (result.status === 0) removed += 1;
      }
    }
  };
  visit(directory);
  return removed;
}

function mergedHelperEntitlements(name) {
  const source = path.join(entitlementRoot, name);
  const value = plist.parse(fs.readFileSync(source, 'utf8'));
  value['com.apple.security.cs.disable-library-validation'] = true;
  const target = path.join(temp, name);
  fs.writeFileSync(target, plist.build(value), { mode: 0o600 });
  return target;
}

try {
  // Normalize every nested code signature to the selected local signing identity first.
  await signAsync({
    app, platform: 'darwin', identity, identityValidation: identity !== '-',
    preAutoEntitlements: false, preEmbedProvisioningProfile: false, strictVerify: true,
    ignore: (file) => staticResource.test(file),
    optionsForFile(file) {
      if (file === app || file.endsWith(`/Contents/MacOS/${executableName}`)) {
        return { entitlements, hardenedRuntime: true, timestamp: 'none' };
      }
      if (file.startsWith(app + managedRuntimeDir)) {
        const entitlements = path.basename(file) === 'node' ? managedNodeEntitlements : managedRuntimeEntitlements;
        return { entitlements, hardenedRuntime: true, timestamp: 'none' };
      }
      return { hardenedRuntime: true, timestamp: 'none' };
    },
  });

  // The reviewed policy seals static resources only with their containing bundle.
  const removed = removeStaticResourceSignatures(app);
  // AXe is a separate hardened subprocess. The root app's local library-validation
  // allowance does not propagate to it, and independently ad-hoc-signed FBControlCore
  // frameworks have no shared Team ID. Limit the allowance to this exact reviewed tool.
  const axe = path.join(app, 'Contents', 'Resources', 'standalone', 'ios-simulator', 'axe');
  if (fs.existsSync(axe)) {
    runCodesign(['--force', '--sign', identity, '--timestamp=none', '--options', 'runtime', '--entitlements', axeEntitlements, axe]);
  }
  const framework = path.join(app, 'Contents', 'Frameworks', 'Electron Framework.framework');
  runCodesign(['--force', '--sign', identity, '--timestamp=none', '--options', 'runtime', framework]);

  const helpers = HELPER_ENTITLEMENTS.map(([suffix, entitlementsFile]) => [`${helperBase} Helper${suffix}.app`, entitlementsFile]);
  for (const [bundle, baseEntitlements] of helpers) {
    runCodesign([
      '--force', '--sign', identity, '--timestamp=none', '--options', 'runtime', '--entitlements',
      mergedHelperEntitlements(baseEntitlements), path.join(app, 'Contents', 'Frameworks', bundle),
    ]);
  }
  runCodesign(['--force', '--sign', identity, '--timestamp=none', '--options', 'runtime', '--entitlements', entitlements, app]);
  runCodesign(['--verify', '--deep', '--strict', '--verbose=2', app]);
  console.log(`Locally signed ${path.basename(app, '.app')} at ${app}; removed ${removed} individual static-resource signatures.`);
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}
