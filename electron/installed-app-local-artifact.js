'use strict';

const crypto = require('node:crypto');
const { diskFs: fs, hostFs } = require('./installed-app-filesystem');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { execFile } = require('node:child_process');
const { iconsetOutputs, safeMacBundleName, safeMacPathTitle, writeIconPngs } = require('./installed-app-launchers');
const { copyBuildOutput, runCortexBuild, safeBuildPlan } = require('./installed-app-build-output');
const { copyWindowsTree, verifyExecutable, withShortBuildPath } = require('./installed-app-windows-files');

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HASH = /^[a-f0-9]{64}$/;
const MAX_FILES = 100_000;
const MAX_BYTES = 2 * 1024 * 1024 * 1024;
const NATIVE_BRIDGE_SOURCE = path.join(__dirname, 'installed-app-native-bridge.js');
const NATIVE_BOOTSTRAP_SOURCE = path.join(__dirname, 'installed-app-native-bootstrap.js');
const PORTABLE_STORAGE_SOURCE = path.join(__dirname, 'installed-app-portable-storage.js');

function invalid(message) {
  throw Object.assign(new Error(message), { code: 'INSTALLED_APP_LOCAL_ARTIFACT_INVALID' });
}

function inside(child, root) {
  const relative = path.relative(root, child);
  return !relative || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function defaultExec(command, args, options = {}) {
  return new Promise((resolve, reject) => execFile(command, args, {
    cwd: options.cwd, env: options.env, timeout: options.timeoutMs || 20 * 60 * 1000,
    windowsHide: true, maxBuffer: 4 * 1024 * 1024,
  }, (error, stdout, stderr) => {
    if (error) reject(Object.assign(error, { stdout, stderr }));
    else resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') });
  }));
}

function safePlan(plan) {
  if (!plan || plan.version !== 1 || !ID.test(plan.appId || '') || !HASH.test(plan.sourceHash || '')
    || !HASH.test(plan.identityHash || '') || !HASH.test(plan.lockHash || '') || !HASH.test(plan.binaryHash || '')
    || plan.adapterId !== 'cortex-electron-v1' || typeof plan.adapterVersion !== 'string' || !plan.adapterVersion
    || !['darwin', 'win32'].includes(plan.platform) || typeof plan.architecture !== 'string' || !plan.architecture
    || typeof plan.bundleId !== 'string' || !/^[A-Za-z0-9.-]{3,240}$/.test(plan.bundleId)
    || typeof plan.title !== 'string' || !plan.title.trim() || plan.title.length > 80
    || typeof plan.storageOwnerName !== 'string' || !plan.storageOwnerName.trim() || plan.storageOwnerName.length > 120
    || /[\\/\0\r\n]/.test(plan.storageOwnerName)
    || !plan.icon || typeof plan.icon !== 'object' || !/^#[a-f0-9]{6}$/i.test(plan.icon.background || '')
    || !/^#[a-f0-9]{6}$/i.test(plan.icon.accent || '') || typeof plan.icon.glyph !== 'string'
    || !Array.isArray(plan.files) || plan.files.length < 1 || plan.files.length > 4096) invalid('Local Electron artifact build plan is invalid.');
  for (const key of ['sourceRoot', 'revisionRoot', 'runtimeBundle', 'artifactRoot', 'receiptFile', 'bunExecutable']) {
    if (!path.isAbsolute(plan[key] || '')) invalid('Local Electron artifact path is invalid.');
  }
  const revisionRoot = path.resolve(plan.revisionRoot);
  const sourceRoot = path.resolve(plan.sourceRoot);
  safeBuildPlan(plan);
  const runtimeBundle = path.resolve(plan.runtimeBundle);
  if (sourceRoot !== path.join(revisionRoot, 'source')
    || path.resolve(plan.artifactRoot) !== path.join(revisionRoot, 'local-artifact')
    || path.resolve(plan.receiptFile) !== path.join(revisionRoot, 'local-artifact.json')
    || !inside(runtimeBundle, path.join(sourceRoot, 'node_modules', 'electron', 'dist'))
    || (plan.platform === 'win32'
      ? runtimeBundle !== path.join(sourceRoot, 'node_modules', 'electron', 'dist') || plan.architecture !== 'x64'
      : !runtimeBundle.endsWith('.app'))) invalid('Local Electron artifact plan escaped its managed revision.');
  for (const file of plan.files) {
    if (!file || typeof file.path !== 'string' || !file.path || file.path.includes('\\') || path.posix.isAbsolute(file.path)
      || path.posix.normalize(file.path) !== file.path || file.path.startsWith('../')
      || !Number.isSafeInteger(file.size) || file.size < 0 || !HASH.test(file.sha256 || '')) invalid('Local Electron source manifest is invalid.');
  }
  for (const directory of [revisionRoot, sourceRoot, runtimeBundle]) {
    const stat = fs.lstatSync(directory, { throwIfNoEntry: false });
    if (!stat?.isDirectory() || stat.isSymbolicLink()) invalid('Local Electron artifact source is unsafe.');
  }
  for (const runtimeSource of [NATIVE_BRIDGE_SOURCE, NATIVE_BOOTSTRAP_SOURCE, PORTABLE_STORAGE_SOURCE]) {
    const runtimeStat = hostFs.lstatSync(runtimeSource, { throwIfNoEntry: false });
    if (!runtimeStat?.isFile() || runtimeStat.isSymbolicLink() || runtimeStat.size < 1 || runtimeStat.size > 512 * 1024) {
      invalid('Cortex native bridge runtime is unavailable.');
    }
  }
  const receiptStat = fs.lstatSync(plan.receiptFile, { throwIfNoEntry: false });
  if (receiptStat && (!receiptStat.isFile() || receiptStat.isSymbolicLink())) invalid('Local Electron artifact receipt is unsafe.');
  return plan;
}

function copyFileVerified(source, destination, expected) {
  const stat = fs.lstatSync(source, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.isSymbolicLink() || stat.size !== expected.size || sha256File(source) !== expected.sha256) {
    invalid(`Managed source changed before local packaging: ${expected.path}`);
  }
  fs.mkdirSync(path.dirname(destination), { recursive: true, mode: 0o700 });
  fs.copyFileSync(source, destination);
  fs.chmodSync(destination, stat.mode & 0o777);
}

function copyDependencyTree(sourceRoot, destinationRoot) {
  const root = path.join(sourceRoot, 'node_modules');
  const rootStat = fs.lstatSync(root, { throwIfNoEntry: false });
  if (!rootStat) return;
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) invalid('Managed node_modules is unsafe.');
  const state = { files: 0, bytes: 0, active: new Set() };
  const copy = (source, destination) => {
    const stat = fs.lstatSync(source, { throwIfNoEntry: false });
    if (!stat) invalid('Managed dependency disappeared during local packaging.');
    if (stat.isSymbolicLink()) {
      const real = fs.realpathSync(source);
      if (!inside(real, root)) invalid('Managed dependency symlink escaped node_modules.');
      if (state.active.has(real)) invalid('Managed dependency symlink cycle is unsafe.');
      state.active.add(real); copy(real, destination); state.active.delete(real); return;
    }
    if (stat.isDirectory()) {
      fs.mkdirSync(destination, { recursive: true, mode: 0o700 });
      for (const entry of fs.readdirSync(source, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        copy(path.join(source, entry.name), path.join(destination, entry.name));
      }
      return;
    }
    if (!stat.isFile()) invalid('Managed dependency contains an unsupported filesystem entry.');
    state.files += 1; state.bytes += stat.size;
    if (state.files > MAX_FILES || state.bytes > MAX_BYTES) invalid('Managed dependency tree exceeds the local artifact bound.');
    fs.mkdirSync(path.dirname(destination), { recursive: true, mode: 0o700 });
    fs.copyFileSync(source, destination);
    fs.chmodSync(destination, stat.mode & 0o777);
  };
  fs.mkdirSync(destinationRoot, { recursive: true, mode: 0o700 });
  for (const entry of fs.readdirSync(root, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name === 'electron' || entry.name === '.bin' || entry.name === '.cache') continue;
    copy(path.join(root, entry.name), path.join(destinationRoot, entry.name));
  }
}

function treeDigest(root) {
  const hash = crypto.createHash('sha256');
  let fileCount = 0;
  let totalBytes = 0;
  const walk = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const target = path.join(directory, entry.name);
      const relative = path.relative(root, target).split(path.sep).join('/');
      const stat = fs.lstatSync(target);
      if (stat.isDirectory()) { hash.update(`d\0${relative}\0`); walk(target); continue; }
      if (stat.isSymbolicLink()) { hash.update(`l\0${relative}\0${fs.readlinkSync(target)}\0`); fileCount += 1; continue; }
      if (!stat.isFile()) invalid('Local artifact contains an unsupported filesystem entry.');
      fileCount += 1; totalBytes += stat.size;
      if (fileCount > MAX_FILES || totalBytes > MAX_BYTES) invalid('Local artifact exceeds its inspection bound.');
      hash.update(`f\0${relative}\0${stat.mode & 0o777}\0${stat.size}\0`);
      hash.update(fs.readFileSync(target));
    }
  };
  walk(root);
  return { artifactHash: hash.digest('hex'), fileCount, totalBytes };
}

function writeReceipt(file, receipt) {
  const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(receipt, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
  return temporary;
}

async function buildElectronLocalArtifact(input, { exec = defaultExec } = {}) {
  const plan = safePlan(input);
  const windows = plan.platform === 'win32';
  if (windows) {
    const runtimeExecutable = path.join(plan.runtimeBundle, 'electron.exe');
    verifyExecutable(runtimeExecutable, plan.architecture);
    if (sha256File(runtimeExecutable) !== plan.binaryHash) invalid('Verified Electron runtime changed before packaging.');
    await withShortBuildPath(plan, (shortPlan) => runCortexBuild(plan, (command, args, options) => exec(command, args, { ...options, cwd: shortPlan.sourceRoot })));
  }
  const buildOutput = windows ? path.join(plan.sourceRoot, 'dist') : await runCortexBuild(plan, exec);
  const temporaryRoot = path.join(plan.revisionRoot, `.local-artifact-${randomUUID()}.tmp`);
  const previousRoot = `${plan.artifactRoot}.previous`;
  const previousReceipt = `${plan.receiptFile}.previous`;
  const bundleName = safeMacPathTitle(plan.title);
  const internalName = safeMacBundleName(plan.title);
  const bundle = path.join(temporaryRoot, windows ? 'app' : `${bundleName}.app`);
  let receiptTemporary = null;
  try {
    fs.mkdirSync(temporaryRoot, { mode: 0o700 });
    if (windows) copyWindowsTree(plan.runtimeBundle, bundle);
    else await exec('/bin/cp', ['-cR', plan.runtimeBundle, bundle]);
    const contents = path.join(bundle, 'Contents');
    const resources = windows ? path.join(bundle, 'resources') : path.join(contents, 'Resources');
    const appRoot = path.join(resources, 'app');
    const mainInfo = path.join(contents, 'Info.plist');
    const originalExecutable = windows ? path.join(bundle, 'electron.exe') : path.join(contents, 'MacOS', 'Electron');
    const executable = windows ? path.join(bundle, 'CortexMiniApp.exe') : path.join(contents, 'MacOS', internalName);
    for (const target of [path.join(resources, 'default_app.asar'), path.join(resources, 'app.asar')]) {
      const stat = fs.lstatSync(target, { throwIfNoEntry: false });
      if (stat) fs.rmSync(target, { recursive: stat.isDirectory(), force: true });
    }
    fs.mkdirSync(appRoot, { recursive: true, mode: 0o700 });
    for (const file of plan.files) copyFileVerified(path.join(plan.sourceRoot, ...file.path.split('/')), path.join(appRoot, ...file.path.split('/')), file);
    copyBuildOutput(buildOutput, path.join(appRoot, 'dist'));
    copyDependencyTree(plan.sourceRoot, path.join(appRoot, 'node_modules'));
    const cortexRuntime = path.join(appRoot, '.cortex');
    if (fs.existsSync(cortexRuntime)) invalid('Managed source collides with the Cortex native runtime directory.');
    fs.mkdirSync(cortexRuntime, { mode: 0o700 });
    if (windows) {
      fs.writeFileSync(path.join(cortexRuntime, 'native-bridge.cjs'), hostFs.readFileSync(NATIVE_BRIDGE_SOURCE));
      fs.writeFileSync(path.join(cortexRuntime, 'native-bootstrap.cjs'), hostFs.readFileSync(NATIVE_BOOTSTRAP_SOURCE));
      fs.writeFileSync(path.join(cortexRuntime, 'portable-storage.cjs'), hostFs.readFileSync(PORTABLE_STORAGE_SOURCE));
    } else {
      fs.copyFileSync(NATIVE_BRIDGE_SOURCE, path.join(cortexRuntime, 'native-bridge.cjs'));
      fs.copyFileSync(NATIVE_BOOTSTRAP_SOURCE, path.join(cortexRuntime, 'native-bootstrap.cjs'));
      fs.copyFileSync(PORTABLE_STORAGE_SOURCE, path.join(cortexRuntime, 'portable-storage.cjs'));
    }
    fs.chmodSync(path.join(cortexRuntime, 'native-bridge.cjs'), 0o644);
    fs.chmodSync(path.join(cortexRuntime, 'native-bootstrap.cjs'), 0o644);
    fs.chmodSync(path.join(cortexRuntime, 'portable-storage.cjs'), 0o644);

    const packageFile = path.join(appRoot, 'package.json');
    const packageStat = fs.lstatSync(packageFile, { throwIfNoEntry: false });
    if (!packageStat?.isFile() || packageStat.isSymbolicLink() || packageStat.size < 2 || packageStat.size > 1024 * 1024) {
      invalid('Packaged Electron metadata is unavailable.');
    }
    let packageJson;
    try { packageJson = JSON.parse(fs.readFileSync(packageFile, 'utf8')); }
    catch { invalid('Packaged Electron metadata is invalid.'); }
    const originalMain = typeof packageJson?.main === 'string' ? packageJson.main.trim().replace(/^\.\//, '') : '';
    if (!originalMain || originalMain.includes('\\') || path.posix.isAbsolute(originalMain)
      || path.posix.normalize(originalMain) !== originalMain || originalMain === '..' || originalMain.startsWith('../')) {
      invalid('Packaged Electron main entry is invalid.');
    }
    const originalMainFile = path.join(appRoot, ...originalMain.split('/'));
    const originalMainStat = fs.lstatSync(originalMainFile, { throwIfNoEntry: false });
    if (!originalMainStat?.isFile() || originalMainStat.isSymbolicLink()) invalid('Packaged Electron main entry is unavailable.');
    fs.writeFileSync(path.join(cortexRuntime, 'runtime.json'), `${JSON.stringify({
      version: 1,
      appId: plan.appId,
      title: plan.title,
      storageOwnerName: plan.storageOwnerName,
      originalMain,
      ...(windows ? { bundleId: plan.bundleId } : {}),
    }, null, 2)}\n`, { mode: 0o644, flag: 'wx' });
    fs.writeFileSync(packageFile, `${JSON.stringify({ ...packageJson, main: '.cortex/native-bootstrap.cjs' }, null, 2)}\n`, { mode: 0o600 });

    if (windows) {
      fs.renameSync(originalExecutable, executable);
      verifyExecutable(executable, plan.architecture);
    } else {
    const iconset = path.join(temporaryRoot, 'AppIcon.iconset');
    fs.mkdirSync(iconset, { mode: 0o700 });
    await writeIconPngs(plan.icon, iconsetOutputs(iconset), exec);
    await exec('/usr/bin/iconutil', ['-c', 'icns', iconset, '-o', path.join(resources, 'AppIcon.icns')]);
    fs.rmSync(iconset, { recursive: true, force: true });

    fs.renameSync(originalExecutable, executable);
    for (const [key, type, value] of [
      ['CFBundleDisplayName', 'string', plan.title], ['CFBundleName', 'string', internalName],
      ['CFBundleExecutable', 'string', internalName], ['CFBundleIdentifier', 'string', plan.bundleId],
      ['CFBundleIconFile', 'string', 'AppIcon'], ['CFBundleShortVersionString', 'string', '1.0'],
      ['CFBundleVersion', 'string', '1'], ['LSHasLocalizedDisplayName', 'bool', 'NO'],
    ]) await exec('/usr/bin/plutil', ['-replace', key, `-${type}`, value, mainInfo]);
    await exec('/usr/bin/plutil', ['-remove', 'LSUIElement', mainInfo]).catch(() => undefined);
    for (const entry of fs.readdirSync(resources, { withFileTypes: true })) {
      if (entry.isDirectory() && entry.name.endsWith('.lproj')) fs.rmSync(path.join(resources, entry.name, 'InfoPlist.strings'), { force: true });
    }

    const entitlements = path.join(temporaryRoot, 'local-artifact-entitlements.plist');
    fs.writeFileSync(entitlements, '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>com.apple.security.cs.allow-jit</key><true/><key>com.apple.security.cs.allow-unsigned-executable-memory</key><true/><key>com.apple.security.cs.disable-library-validation</key><true/></dict></plist>\n', { mode: 0o600 });
    const helperRoot = path.join(contents, 'Frameworks');
    for (const suffix of ['', ' (Renderer)', ' (GPU)', ' (Plugin)']) {
      const oldName = `Electron Helper${suffix}`;
      const newName = `${internalName} Helper${suffix}`;
      const oldBundle = path.join(helperRoot, `${oldName}.app`);
      const newBundle = path.join(helperRoot, `${newName}.app`);
      if (!fs.existsSync(oldBundle)) invalid(`Electron helper is missing: ${oldName}.app`);
      fs.renameSync(oldBundle, newBundle);
      fs.renameSync(path.join(newBundle, 'Contents', 'MacOS', oldName), path.join(newBundle, 'Contents', 'MacOS', newName));
      const helperInfo = path.join(newBundle, 'Contents', 'Info.plist');
      const helperSuffix = suffix.replace(/[()\s]/g, '').toLowerCase();
      for (const [key, value] of [
        ['CFBundleDisplayName', newName], ['CFBundleExecutable', newName], ['CFBundleName', newName],
        ['CFBundleIdentifier', `${plan.bundleId}.helper${helperSuffix ? `.${helperSuffix}` : ''}`],
      ]) await exec('/usr/bin/plutil', ['-replace', key, '-string', value, helperInfo]);
      fs.rmSync(path.join(newBundle, 'Contents', '_CodeSignature'), { recursive: true, force: true });
      await exec('/usr/bin/codesign', ['--force', '--sign', '-', '--options', 'runtime', '--entitlements', entitlements, newBundle]);
    }
    fs.rmSync(path.join(contents, '_CodeSignature'), { recursive: true, force: true });
    await exec('/usr/bin/codesign', ['--force', '--sign', '-', '--options', 'runtime', '--entitlements', entitlements, executable]);
    await exec('/usr/bin/codesign', ['--deep', '--force', '--sign', '-', '--options', 'runtime', '--entitlements', entitlements, bundle]);
    fs.rmSync(entitlements, { force: true });
    await exec('/usr/bin/codesign', ['--verify', '--deep', '--strict', bundle]);
    const identifier = (await exec('/usr/bin/plutil', ['-extract', 'CFBundleIdentifier', 'raw', '--', mainInfo])).stdout.trim();
    const productName = (await exec('/usr/bin/plutil', ['-extract', 'CFBundleDisplayName', 'raw', '--', mainInfo])).stdout.trim();
    const architectures = (await exec('/usr/bin/lipo', ['-archs', executable])).stdout.trim().split(/\s+/).filter(Boolean);
    if (identifier !== plan.bundleId || productName !== plan.title || !architectures.includes(plan.architecture)) invalid('Local Electron artifact identity readback failed.');
    }
    const digest = treeDigest(bundle);
    const relativeBundle = path.posix.join('local-artifact', path.basename(bundle));
    const relativeExecutable = path.relative(bundle, executable).split(path.sep).join('/');
    const receipt = {
      version: 1, appId: plan.appId, runtime: 'electron', adapterId: plan.adapterId, adapterVersion: plan.adapterVersion,
      sourceHash: plan.sourceHash, identityHash: plan.identityHash, lockHash: plan.lockHash, binaryHash: plan.binaryHash,
      platform: plan.platform, architecture: plan.architecture, bundleId: plan.bundleId, productName: plan.title,
      artifactRelative: relativeBundle, executableRelative: relativeExecutable,
      artifactHash: digest.artifactHash, mainBinaryHash: sha256File(executable), fileCount: digest.fileCount,
      totalBytes: digest.totalBytes, signature: windows ? 'unsigned' : 'adhoc', builtAt: new Date().toISOString(),
    };
    receiptTemporary = writeReceipt(plan.receiptFile, receipt);
    fs.rmSync(previousRoot, { recursive: true, force: true });
    fs.rmSync(previousReceipt, { force: true });
    if (fs.existsSync(plan.artifactRoot)) fs.renameSync(plan.artifactRoot, previousRoot);
    if (fs.existsSync(plan.receiptFile)) fs.renameSync(plan.receiptFile, previousReceipt);
    fs.renameSync(temporaryRoot, plan.artifactRoot);
    fs.renameSync(receiptTemporary, plan.receiptFile);
    receiptTemporary = null;
    fs.rmSync(previousRoot, { recursive: true, force: true });
    fs.rmSync(previousReceipt, { force: true });
    return receipt;
  } catch (error) {
    fs.rmSync(temporaryRoot, { recursive: true, force: true });
    if (receiptTemporary) fs.rmSync(receiptTemporary, { force: true });
    if (!fs.existsSync(plan.artifactRoot) && fs.existsSync(previousRoot)) fs.renameSync(previousRoot, plan.artifactRoot);
    if (!fs.existsSync(plan.receiptFile) && fs.existsSync(previousReceipt)) fs.renameSync(previousReceipt, plan.receiptFile);
    throw error;
  }
}

module.exports = { buildElectronLocalArtifact, __testUtils: { copyDependencyTree, safePlan, treeDigest } };
