'use strict';
// Managed by Cortex Builder: rewritten on every sync, so change the app instead.
// Builds the release installers of a Tauri mini app. package.json's dist:mac and
// dist:win scripts run it. The version comes from the release tag
// (MINIAPP_VERSION), so the installer name is known before the build.
//
//   bun scripts/cortex-tauri-dist.cjs --mac [--arm64] [--x64]
//   bun scripts/cortex-tauri-dist.cjs --win
//
// Output (all under dist-tauri/):
//   mac-arm64/<Product>.app, mac/<Product>.app   the apps, one per architecture
//   <slug>-<version>-mac-<arch>.dmg              the macOS installers
//   <slug>-<version>-win-x64.exe                 the Windows installer

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const SLUG = __SLUG__;
const PRODUCT = __PRODUCT_NAME__;
const APP_ID = __APP_ID__;
const TOOLCHAIN = __RUST_TOOLCHAIN__;

const root = path.join(__dirname, '..');
const out = path.join(root, 'dist-tauri');
const cargoTarget = path.join(out, 'cargo-target');
const version = process.env.MINIAPP_VERSION || '0.0.0';
const signed = process.env.MINIAPP_SIGNED === '1';
const args = process.argv.slice(2);
const TRIPLES = { arm64: 'aarch64-apple-darwin', x64: 'x86_64-apple-darwin' };
const APP_FOLDERS = { arm64: 'mac-arm64', x64: 'mac' };

function run(command, commandArgs, options = {}) {
  const result = spawnSync(command, commandArgs, { cwd: root, stdio: 'inherit', ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${path.basename(command)} ${commandArgs[0] || ''} failed (${result.status}).`);
}

function capture(command, commandArgs) {
  const result = spawnSync(command, commandArgs, { cwd: root, encoding: 'utf8' });
  return result.status === 0 ? result.stdout : '';
}

// A GUI-launched Cortex may not have rustup's folder on PATH.
const cargoBin = path.join(require('node:os').homedir(), '.cargo', 'bin');
if (fs.existsSync(cargoBin) && !(process.env.PATH || '').split(path.delimiter).includes(cargoBin)) process.env.PATH = `${cargoBin}${path.delimiter}${process.env.PATH || ''}`;
const hasRustup = spawnSync('rustup', ['--version'], { stdio: 'ignore' }).status === 0;
// The release builds with the toolchain Cortex pins, whatever the default is.
const env = { ...process.env, CARGO_TARGET_DIR: cargoTarget, ...(hasRustup && !process.env.RUSTUP_TOOLCHAIN ? { RUSTUP_TOOLCHAIN: TOOLCHAIN } : {}) };

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

/** The overlay on src-tauri/tauri.conf.json: the release identity and nothing the project controls. */
function writeOverlay(bundleTargets) {
  const config = readJson(path.join(root, 'src-tauri', 'tauri.conf.json')) || {};
  const overlay = {
    productName: PRODUCT,
    version,
    identifier: APP_ID,
    // The executable is named after the app (Tauri defaults to the Cargo crate), as the installers and the App Store adapter expect.
    mainBinaryName: PRODUCT,
    build: { frontendDist: '../dist', beforeBuildCommand: '', beforeBundleCommand: '', beforeDevCommand: '' },
    bundle: { active: true, targets: bundleTargets, createUpdaterArtifacts: false },
  };
  if (!Array.isArray(config.app && config.app.windows) || config.app.windows.length === 0) {
    overlay.app = { windows: [{ label: 'main', title: PRODUCT, width: 960, height: 700, minWidth: 420, minHeight: 320, resizable: true }] };
  }
  // The app's own icons win; otherwise the one Builder drew from the letters and colour chosen in Cortex.
  const own = ['icon.icns', 'icon.ico'].every((name) => fs.existsSync(path.join(root, 'src-tauri', 'icons', name)));
  const drawn = path.join(root, 'cortex-icon.png');
  if (!own && fs.existsSync(drawn)) {
    const icons = path.join(out, 'icons');
    run(process.execPath, [cliScript(), 'icon', drawn, '--output', icons]);
    overlay.bundle.icon = ['32x32.png', '128x128.png', '128x128@2x.png', 'icon.icns', 'icon.ico']
      .map((name) => `../dist-tauri/icons/${name}`);
  }
  const file = path.join(out, 'tauri-cortex.json');
  fs.writeFileSync(file, `${JSON.stringify(overlay, null, 2)}\n`);
  return file;
}

function cliScript() {
  const file = path.join(root, 'node_modules', '@tauri-apps', 'cli', 'tauri.js');
  if (!fs.existsSync(file)) throw new Error('@tauri-apps/cli is not installed. Run bun install first.');
  return file;
}

function tauriBuild(overlay, extra) {
  run(process.execPath, [cliScript(), 'build', '--ci', '--config', overlay, ...extra, '--', '--locked'], { env });
}

function loadNotaryKey() {
  const dir = process.env.CORTEX_SIGNING_DIR;
  if (!dir) throw new Error('Signing is on but Builder has no signing folder.');
  const values = {};
  for (const line of fs.readFileSync(path.join(dir, 'notary.env'), 'utf8').split(/\r?\n/)) {
    const match = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line.trim());
    if (match) values[match[1]] = match[2];
  }
  return { key: path.join(dir, path.basename(values.NOTARY_P8 || 'AuthKey.p8')), keyId: values.NOTARY_KEY_ID, issuer: values.NOTARY_ISSUER_ID };
}

function identity() {
  if (process.env.CSC_NAME) return process.env.CSC_NAME;
  const match = /"(Developer ID Application:[^"]+)"/.exec(capture('/usr/bin/security', ['find-identity', '-v', '-p', 'codesigning']));
  if (!match) throw new Error('Signing is on but no Developer ID Application certificate is in the keychain.');
  return match[1];
}

function notarize(file, notary) {
  run('/usr/bin/xcrun', ['notarytool', 'submit', file, '--key', notary.key, '--key-id', notary.keyId, '--issuer', notary.issuer, '--wait']);
}

function macArch(arch) {
  const triple = TRIPLES[arch];
  if (hasRustup && arch !== (process.arch === 'arm64' ? 'arm64' : 'x64')) run('rustup', ['target', 'add', '--toolchain', TOOLCHAIN, triple]);
  const overlay = writeOverlay(['app']);
  tauriBuild(overlay, ['--target', triple, '--bundles', 'app', '--no-sign']);
  const bundles = path.join(cargoTarget, triple, 'release', 'bundle', 'macos');
  const built = fs.existsSync(bundles) ? fs.readdirSync(bundles).find((name) => name.endsWith('.app')) : undefined;
  if (!built) throw new Error(`The ${arch} build produced no app.`);
  const folder = path.join(out, APP_FOLDERS[arch]);
  fs.rmSync(folder, { recursive: true, force: true });
  fs.mkdirSync(folder, { recursive: true });
  const app = path.join(folder, built);
  run('/usr/bin/ditto', [path.join(bundles, built), app]);
  fs.rmSync(path.join(app, 'Contents', '_CodeSignature'), { recursive: true, force: true });

  let notary = null;
  if (signed) {
    notary = loadNotaryKey();
    run('/usr/bin/codesign', ['--force', '--deep', '--options', 'runtime', '--timestamp', '--sign', identity(), app]);
    const zip = path.join(out, `notarize-${arch}.zip`);
    run('/usr/bin/ditto', ['-c', '-k', '--keepParent', app, zip]);
    notarize(zip, notary);
    run('/usr/bin/xcrun', ['stapler', 'staple', app]);
  } else {
    // Unsigned release: ad-hoc signed so Apple Silicon will launch it.
    run('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', app]);
  }

  const stage = path.join(out, `dmg-${arch}`);
  fs.rmSync(stage, { recursive: true, force: true });
  fs.mkdirSync(stage, { recursive: true });
  run('/usr/bin/ditto', [app, path.join(stage, built)]);
  fs.symlinkSync('/Applications', path.join(stage, 'Applications'));
  const dmg = path.join(out, `${SLUG}-${version}-mac-${arch}.dmg`);
  fs.rmSync(dmg, { force: true });
  run('/usr/bin/hdiutil', ['create', '-volname', PRODUCT, '-srcfolder', stage, '-ov', '-format', 'UDZO', dmg]);
  fs.rmSync(stage, { recursive: true, force: true });
  if (signed) {
    run('/usr/bin/codesign', ['--force', '--timestamp', '--sign', identity(), dmg]);
    notarize(dmg, notary);
    run('/usr/bin/xcrun', ['stapler', 'staple', dmg]);
  }
}

function windows() {
  const overlay = writeOverlay(['nsis']);
  tauriBuild(overlay, ['--bundles', 'nsis']);
  const bundles = path.join(cargoTarget, 'release', 'bundle', 'nsis');
  const installer = fs.existsSync(bundles) ? fs.readdirSync(bundles).find((name) => /-setup\.exe$/i.test(name)) : undefined;
  if (!installer) throw new Error('The Windows build produced no installer.');
  fs.copyFileSync(path.join(bundles, installer), path.join(out, `${SLUG}-${version}-win-x64.exe`));
}

function main() {
  fs.mkdirSync(out, { recursive: true });
  run(process.execPath, ['run', 'cortex:build']);
  if (args.includes('--win')) return windows();
  if (!args.includes('--mac')) throw new Error('Pass --mac or --win.');
  const chosen = ['arm64', 'x64'].filter((arch) => args.includes(`--${arch}`));
  for (const arch of chosen.length ? chosen : ['arm64', 'x64']) macArch(arch);
}

try {
  main();
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
