'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { execFile } = require('node:child_process');
const { __testUtils: { treeDigest } } = require('./installed-app-local-artifact');
const { writeIconPngs } = require('./installed-app-launchers');
const { copyBuildOutput, runCortexBuild, safeBuildPlan } = require('./installed-app-build-output');

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HASH = /^[a-f0-9]{64}$/;

function invalid(message) {
  throw Object.assign(new Error(message), { code: 'INSTALLED_APP_TAURI_ARTIFACT_INVALID' });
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
    windowsHide: true, maxBuffer: 8 * 1024 * 1024,
  }, (error, stdout, stderr) => {
    if (error) reject(Object.assign(error, { stdout, stderr }));
    else resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') });
  }));
}

function safePlan(plan) {
  if (!plan || plan.version !== 1 || plan.runtime !== 'tauri' || !ID.test(plan.appId || '')
    || !HASH.test(plan.sourceHash || '') || !HASH.test(plan.identityHash || '') || !HASH.test(plan.lockHash || '')
    || plan.adapterId !== 'cortex-tauri-v1' || typeof plan.adapterVersion !== 'string' || !plan.adapterVersion
    || plan.platform !== 'darwin' || typeof plan.architecture !== 'string' || !plan.architecture
    || typeof plan.bundleId !== 'string' || !/^[A-Za-z0-9.-]{3,240}$/.test(plan.bundleId)
    || typeof plan.productName !== 'string' || !plan.productName.trim() || plan.productName.length > 80
    || typeof plan.defaultWindow !== 'boolean'
    || !plan.icon || typeof plan.icon !== 'object' || !/^#[a-f0-9]{6}$/i.test(plan.icon.background || '')
    || !/^#[a-f0-9]{6}$/i.test(plan.icon.accent || '') || typeof plan.icon.glyph !== 'string'
    || !plan.env || typeof plan.env !== 'object' || Array.isArray(plan.env)) invalid('Local Tauri artifact build plan is invalid.');
  for (const key of ['sourceRoot', 'revisionRoot', 'targetRoot', 'artifactRoot', 'receiptFile', 'bunExecutable', 'cliScript', 'cargoExecutable', 'rustcExecutable', 'frontendRoot']) {
    if (!path.isAbsolute(plan[key] || '')) invalid('Local Tauri artifact path is invalid.');
  }
  const revisionRoot = path.resolve(plan.revisionRoot);
  const sourceRoot = path.resolve(plan.sourceRoot);
  safeBuildPlan(plan);
  if (sourceRoot !== path.join(revisionRoot, 'source')
    || path.resolve(plan.targetRoot) !== path.join(revisionRoot, 'cargo-target')
    || path.resolve(plan.artifactRoot) !== path.join(revisionRoot, 'local-artifact')
    || path.resolve(plan.frontendRoot) !== path.join(revisionRoot, 'frontend-dist')
    || path.resolve(plan.receiptFile) !== path.join(revisionRoot, 'local-artifact.json')
    || path.resolve(plan.cliScript) !== path.join(sourceRoot, 'node_modules', '@tauri-apps', 'cli', 'tauri.js')) {
    invalid('Local Tauri artifact plan escaped its managed revision.');
  }
  for (const directory of [revisionRoot, sourceRoot, path.join(sourceRoot, 'src-tauri')]) {
    const stat = fs.lstatSync(directory, { throwIfNoEntry: false });
    if (!stat?.isDirectory() || stat.isSymbolicLink()) invalid('Local Tauri artifact source is unsafe.');
  }
  for (const file of [plan.bunExecutable, plan.cliScript, plan.cargoExecutable, plan.rustcExecutable]) {
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!stat?.isFile() || stat.isSymbolicLink()) invalid('Local Tauri build tool is unsafe.');
  }
  if (plan.env.CARGO_TARGET_DIR !== plan.targetRoot || plan.env.RUSTC !== plan.rustcExecutable) invalid('Local Tauri build environment is invalid.');
  for (const key of Object.keys(plan.env)) {
    if (/^(?:CORTEX|OPENAI|ANTHROPIC|GITHUB|GH_|CSC_|APPLE_|AWS_|AZURE_)/i.test(key)
      || /(?:TOKEN|SECRET|PASSWORD|API_KEY|PROXY)/i.test(key) || ['NODE_OPTIONS', 'BUN_OPTIONS', 'RUSTFLAGS'].includes(key)) {
      invalid('Local Tauri build environment contains a forbidden variable.');
    }
  }
  const receiptStat = fs.lstatSync(plan.receiptFile, { throwIfNoEntry: false });
  if (receiptStat && (!receiptStat.isFile() || receiptStat.isSymbolicLink())) invalid('Local Tauri artifact receipt is unsafe.');
  return plan;
}

function findBundles(root) {
  const bundles = [];
  const walk = (directory, depth = 0) => {
    if (depth > 8) return;
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const target = path.join(directory, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory() && entry.name.endsWith('.app')) bundles.push(target);
      else if (entry.isDirectory()) walk(target, depth + 1);
    }
  };
  if (fs.existsSync(root)) walk(root);
  return bundles;
}

function writeReceipt(file, receipt) {
  const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(receipt, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
  return temporary;
}

function copyFrontend(plan, buildOutput = path.join(plan.sourceRoot, 'dist')) {
  return copyBuildOutput(buildOutput, plan.frontendRoot);
}

async function createAdapterIcon(plan, exec) {
  const directory = path.join(plan.revisionRoot, 'adapter-icons');
  fs.rmSync(directory, { recursive: true, force: true });
  fs.mkdirSync(directory, { mode: 0o700 });
  const icon = path.join(directory, 'icon.png');
  await writeIconPngs(plan.icon, [{ file: icon, size: 512 }], exec);
  return path.relative(path.join(plan.sourceRoot, 'src-tauri'), icon).split(path.sep).join('/');
}

async function buildTauriLocalArtifact(input, { exec = defaultExec } = {}) {
  const plan = safePlan(input);
  const temporaryRoot = path.join(plan.revisionRoot, `.local-artifact-${randomUUID()}.tmp`);
  const previousRoot = `${plan.artifactRoot}.previous`;
  const previousReceipt = `${plan.receiptFile}.previous`;
  const configFile = path.join(plan.revisionRoot, 'tauri-adapter-build.json');
  const bundleOutput = path.join(plan.targetRoot, 'release', 'bundle', 'macos');
  let receiptTemporary = null;
  try {
    fs.mkdirSync(plan.targetRoot, { recursive: true, mode: 0o700 });
    fs.rmSync(bundleOutput, { recursive: true, force: true });
    const buildOutput = await runCortexBuild(plan, exec);
    copyFrontend(plan, buildOutput);
    const adapterIcon = await createAdapterIcon(plan, exec);
    fs.writeFileSync(configFile, `${JSON.stringify({
      productName: plan.productName,
      version: '1.0.0',
      identifier: plan.bundleId,
      build: { frontendDist: plan.frontendRoot, beforeBuildCommand: '', beforeBundleCommand: '', beforeDevCommand: '' },
      ...(plan.defaultWindow ? { app: { windows: [{ label: 'main', title: plan.productName, width: 960, height: 700, minWidth: 420, minHeight: 320, resizable: true }] } } : {}),
      bundle: { active: true, targets: ['app'], icon: [adapterIcon], createUpdaterArtifacts: false },
    }, null, 2)}\n`, { mode: 0o600 });
    try {
      await exec(plan.bunExecutable, [plan.cliScript, 'build', '--runner', plan.cargoExecutable, '--bundles', 'app', '--ci', '--no-sign', '--config', configFile, '--', '--locked'], {
        cwd: plan.sourceRoot, env: plan.env, timeoutMs: 20 * 60 * 1000,
      });
    } catch (error) {
      const tail = `${error?.stdout || ''}\n${error?.stderr || ''}`.replaceAll(os.homedir(), '<home>').split(/\r?\n/).filter(Boolean).slice(-18).join('\n').slice(-8000);
      invalid(`Pinned Tauri build failed.${tail ? `\n${tail}` : ''}`);
    }
    const bundles = findBundles(bundleOutput);
    if (bundles.length !== 1) invalid(`Pinned Tauri build produced ${bundles.length} app bundles instead of one.`);
    fs.mkdirSync(temporaryRoot, { mode: 0o700 });
    const bundle = path.join(temporaryRoot, path.basename(bundles[0]));
    await exec('/bin/cp', ['-cR', bundles[0], bundle]);
    const info = path.join(bundle, 'Contents', 'Info.plist');
    const identifier = (await exec('/usr/bin/plutil', ['-extract', 'CFBundleIdentifier', 'raw', '--', info])).stdout.trim();
    const productName = (await exec('/usr/bin/plutil', ['-extract', 'CFBundleDisplayName', 'raw', '--', info])).stdout.trim();
    const executableName = (await exec('/usr/bin/plutil', ['-extract', 'CFBundleExecutable', 'raw', '--', info])).stdout.trim();
    const executable = path.join(bundle, 'Contents', 'MacOS', executableName);
    if (!executableName || executableName.includes('/') || !inside(executable, bundle)) invalid('Tauri bundle executable is invalid.');
    const executableStat = fs.lstatSync(executable, { throwIfNoEntry: false });
    if (!executableStat?.isFile() || executableStat.isSymbolicLink()) invalid('Tauri bundle executable is unavailable.');
    fs.rmSync(path.join(bundle, 'Contents', '_CodeSignature'), { recursive: true, force: true });
    await exec('/usr/bin/codesign', ['--deep', '--force', '--sign', '-', '--options', 'runtime', bundle]);
    await exec('/usr/bin/codesign', ['--verify', '--deep', '--strict', bundle]);
    const architectures = (await exec('/usr/bin/lipo', ['-archs', executable])).stdout.trim().split(/\s+/).filter(Boolean);
    if (identifier !== plan.bundleId || productName !== plan.productName || !architectures.includes(plan.architecture)) invalid('Local Tauri artifact identity readback failed.');
    const digest = treeDigest(bundle);
    const receipt = {
      version: 1, appId: plan.appId, runtime: 'tauri', adapterId: plan.adapterId, adapterVersion: plan.adapterVersion,
      sourceHash: plan.sourceHash, identityHash: plan.identityHash, lockHash: plan.lockHash, binaryHash: sha256File(executable),
      platform: 'darwin', architecture: plan.architecture, bundleId: plan.bundleId, productName: plan.productName,
      artifactRelative: path.posix.join('local-artifact', path.basename(bundle)),
      executableRelative: path.relative(bundle, executable).split(path.sep).join('/'),
      artifactHash: digest.artifactHash, fileCount: digest.fileCount, totalBytes: digest.totalBytes,
      signature: 'adhoc', builtAt: new Date().toISOString(),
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

module.exports = { buildTauriLocalArtifact, __testUtils: { copyFrontend, createAdapterIcon, findBundles, safePlan } };
