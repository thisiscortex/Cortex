// macOS shows the menu-bar app name and the Dock tooltip from the running
// bundle's Info.plist (CFBundleName / CFBundleDisplayName), not from
// app.setName(). `electron:dev` runs node_modules/electron/dist/Electron.app, so
// a renamed product (for example through Cortex Builder's "App name & logo")
// still reads "Electron" there.
//
// Instead of patching node_modules (a reinstall would undo it), the launcher
// runs a disposable copy of Electron.app whose name and icon come from the
// active product profile. The copy is an APFS clone, rebuilt only when its
// inputs change. Only CFBundleName, CFBundleDisplayName and the bundle icon
// change: the bundle id, executable and helpers stay Electron's, and user data
// is set by electron/development-instance.js, independent of the bundle path.
//
// Any failure falls back to the stock Electron executable: a cosmetic name must
// never stop development. Opt out with CORTEX_DEV_BRANDED_ELECTRON=0.

const { createHash } = require('crypto');
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const FORMAT = 1;
const OPT_OUT_ENV = 'CORTEX_DEV_BRANDED_ELECTRON';
/** Same alphabet Builder's app-branding allows: the name becomes a folder name. */
const NAME_RE = /^[A-Za-z0-9](?:[A-Za-z0-9 .-]*[A-Za-z0-9])?$/;
const NAME_MAX = 60;

function displayNameFor(profile) {
  for (const candidate of [profile?.marketingName, profile?.productName]) {
    const name = typeof candidate === 'string' ? candidate.trim().replace(/\s+/g, ' ') : '';
    if (name && name.length <= NAME_MAX && NAME_RE.test(name) && name.toLowerCase() !== 'electron') return name;
  }
  return null;
}

/** The profile's .icns, only when it resolves to a file inside the checkout. */
function iconFor(root, profile) {
  const relative = profile?.mac?.icon;
  if (typeof relative !== 'string' || !relative.toLowerCase().endsWith('.icns')) return null;
  const resolved = path.resolve(root, relative.replace(/^\/+/, ''));
  if (!resolved.startsWith(`${root}${path.sep}`)) return null;
  try {
    return fs.statSync(resolved).isFile() ? resolved : null;
  } catch {
    return null;
  }
}

function sha256(...parts) {
  const hash = createHash('sha256');
  for (const part of parts) hash.update(part);
  return hash.digest('hex');
}

function readStamp(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function cloneBundle(source, destination) {
  try {
    // -c: APFS copy-on-write clone, near-instant and free for a ~250 MB bundle.
    execFileSync('/bin/cp', ['-c', '-R', source, destination], { stdio: 'ignore' });
  } catch {
    fs.rmSync(destination, { recursive: true, force: true });
    execFileSync('/bin/cp', ['-R', source, destination], { stdio: 'ignore' });
  }
}

function setPlistString(plist, key, value) {
  execFileSync('/usr/bin/plutil', ['-replace', key, '-string', value, plist], { stdio: 'ignore' });
}

/**
 * Returns the Electron executable `electron:dev` should launch: a branded copy
 * on macOS when possible, otherwise `electronExecutable` unchanged.
 */
function prepareBrandedElectronApp({
  root,
  electronExecutable,
  profile,
  platform = process.platform,
  env = process.env,
  cacheDir = path.join(root, 'node_modules', '.cache', 'cortex-dev-electron'),
  log = console,
}) {
  if (platform !== 'darwin' || env[OPT_OUT_ENV] === '0') return electronExecutable;
  const name = displayNameFor(profile);
  if (!name) return electronExecutable;

  try {
    const sourceApp = path.dirname(path.dirname(path.dirname(electronExecutable)));
    if (!sourceApp.endsWith('.app') || path.basename(path.dirname(electronExecutable)) !== 'MacOS') {
      return electronExecutable;
    }
    const sourcePlist = path.join(sourceApp, 'Contents', 'Info.plist');
    const executableName = path.basename(electronExecutable);
    const executableStat = fs.statSync(electronExecutable);
    const icon = iconFor(root, profile);
    const fingerprint = sha256(
      JSON.stringify({ format: FORMAT, sourceApp, name, size: executableStat.size, mtime: executableStat.mtimeMs }),
      fs.readFileSync(sourcePlist),
      icon ? fs.readFileSync(icon) : '',
    );

    const app = path.join(cacheDir, `${name}.app`);
    const executable = path.join(app, 'Contents', 'MacOS', executableName);
    const stampFile = path.join(cacheDir, 'stamp.json');
    const stamp = readStamp(stampFile);
    if (stamp?.fingerprint === fingerprint && stamp.app === app && fs.existsSync(executable)) return executable;

    // Rebuild from scratch: one branded copy per checkout, never a stale one.
    fs.rmSync(cacheDir, { recursive: true, force: true });
    const staging = path.join(cacheDir, `.staging-${process.pid}`);
    fs.mkdirSync(staging, { recursive: true });
    const stagedApp = path.join(staging, `${name}.app`);
    cloneBundle(sourceApp, stagedApp);

    const plist = path.join(stagedApp, 'Contents', 'Info.plist');
    setPlistString(plist, 'CFBundleName', name);
    setPlistString(plist, 'CFBundleDisplayName', name);
    if (icon) {
      const iconFile = execFileSync('/usr/bin/plutil', ['-extract', 'CFBundleIconFile', 'raw', plist], { encoding: 'utf8' }).trim();
      if (iconFile && !iconFile.includes('/')) {
        fs.copyFileSync(icon, path.join(stagedApp, 'Contents', 'Resources', iconFile.endsWith('.icns') ? iconFile : `${iconFile}.icns`));
      }
    }
    // The executable is untouched (Electron ships it linker-signed, which binds
    // neither Info.plist nor Resources), but confirm the copy really starts
    // before relying on it: run it once as Node and expect its own version.
    const probe = execFileSync(path.join(stagedApp, 'Contents', 'MacOS', executableName), ['-e', 'process.stdout.write(process.versions.electron)'], {
      encoding: 'utf8',
      env: { ...env, ELECTRON_RUN_AS_NODE: '1' },
      timeout: 15_000,
    });
    if (!/^\d+\.\d+\.\d+/.test(probe)) throw new Error('the branded Electron copy did not start');

    fs.renameSync(stagedApp, app);
    fs.rmSync(staging, { recursive: true, force: true });
    fs.writeFileSync(stampFile, `${JSON.stringify({ format: FORMAT, fingerprint, app, name }, null, 2)}\n`);
    log.log(JSON.stringify({ event: 'electron_dev.branded_app.prepared', name, icon: Boolean(icon) }));
    return executable;
  } catch (error) {
    log.warn(JSON.stringify({
      event: 'electron_dev.branded_app.failed',
      name,
      error: error instanceof Error ? error.message : String(error),
    }));
    try { fs.rmSync(cacheDir, { recursive: true, force: true }); } catch { /* best effort */ }
    return electronExecutable;
  }
}

module.exports = { OPT_OUT_ENV, displayNameFor, prepareBrandedElectronApp };
