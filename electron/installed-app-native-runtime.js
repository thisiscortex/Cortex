'use strict';

const { diskFs: fs } = require('./installed-app-filesystem');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { execFile, spawn } = require('node:child_process');
const { registerMacApplicationBundle, safeMacPathTitle, safeTitle } = require('./installed-app-launchers');
const { __testUtils: { treeDigest } } = require('./installed-app-local-artifact');
const { copyWindowsTree, verifyExecutable } = require('./installed-app-windows-files');
const { focusWindowsOwner, runningWindowsApps, stopWindowsOwner } = require('./installed-app-windows-processes');

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HASH = /^[a-f0-9]{64}$/;
const BROKER_KEYS = ['CORTEX_MINIAPP_BROKER_ENDPOINT', 'CORTEX_MINIAPP_BROKER_TOKEN', 'CORTEX_MINIAPP_APP_ID', 'CORTEX_MINIAPP_SOURCE_HASH', 'CORTEX_MINIAPP_ARTIFACT_HASH'];

function invalid(message) { throw Object.assign(new Error(message), { code: 'INSTALLED_APP_NATIVE_INSTALL_INVALID' }); }

function defaultExec(command, args, options = {}) {
  return new Promise((resolve, reject) => execFile(command, args, { ...options, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
    if (error) reject(Object.assign(error, { stdout, stderr }));
    else resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') });
  }));
}

function safePlan(plan) {
  const runtimeIdentity = (plan?.runtime === 'electron' && plan?.adapterId === 'cortex-electron-v1')
    || (plan?.runtime === 'tauri' && plan?.adapterId === 'cortex-tauri-v1');
  if (!plan || plan.version !== 1 || !ID.test(plan.appId || '') || !HASH.test(plan.sourceHash || '')
    || !HASH.test(plan.lockHash || '') || !HASH.test(plan.binaryHash || '') || !HASH.test(plan.artifactHash || '')
    || !runtimeIdentity || typeof plan.adapterVersion !== 'string' || !plan.adapterVersion
    || !(plan.platform === 'darwin' || (plan.platform === 'win32' && plan.runtime === 'electron' && plan.architecture === 'x64')) || typeof plan.architecture !== 'string' || !plan.architecture
    || typeof plan.bundleId !== 'string' || !/^[A-Za-z0-9.-]{3,240}$/.test(plan.bundleId)
    || typeof plan.productName !== 'string' || !plan.productName.trim() || plan.productName.length > 80
    || typeof plan.executableRelative !== 'string' || path.posix.isAbsolute(plan.executableRelative)
    || path.posix.normalize(plan.executableRelative) !== plan.executableRelative || plan.executableRelative.startsWith('../')
    || (plan.platform === 'win32' && plan.executableRelative !== 'CortexMiniApp.exe')) invalid('Native install plan is invalid.');
  for (const key of ['artifactBundle', 'installRoot', 'installReceiptFile']) if (!path.isAbsolute(plan[key] || '')) invalid('Native install path is invalid.');
  const artifact = fs.lstatSync(plan.artifactBundle, { throwIfNoEntry: false });
  if (!artifact?.isDirectory() || artifact.isSymbolicLink() || (plan.platform === 'darwin' && !plan.artifactBundle.endsWith('.app'))) invalid('Verified local artifact is unavailable.');
  const executable = path.join(plan.artifactBundle, ...plan.executableRelative.split('/'));
  const executableStat = fs.lstatSync(executable, { throwIfNoEntry: false });
  if (!executableStat?.isFile() || executableStat.isSymbolicLink()) invalid('Verified local artifact executable is unavailable.');
  const rootStat = fs.lstatSync(plan.installRoot, { throwIfNoEntry: false });
  if (rootStat && (!rootStat.isDirectory() || rootStat.isSymbolicLink())) invalid('Native install root is unsafe.');
  const receiptStat = fs.lstatSync(plan.installReceiptFile, { throwIfNoEntry: false });
  if (receiptStat && (!receiptStat.isFile() || receiptStat.isSymbolicLink())) invalid('Native install receipt is unsafe.');
  return plan;
}

function sanitizedEnv() {
  const allowed = ['PATH', 'HOME', 'TMPDIR', 'LANG', 'LC_ALL', 'LC_CTYPE', 'USER', 'LOGNAME', 'SHELL', 'TERM', '__CF_USER_TEXT_ENCODING'];
  if (process.platform === 'win32') allowed.push('SystemRoot', 'SYSTEMROOT', 'WINDIR', 'ComSpec', 'COMSPEC', 'PATHEXT', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP');
  return Object.fromEntries(allowed.flatMap((key) => typeof process.env[key] === 'string' ? [[key, process.env[key]]] : []));
}

function launchEnvironment(environment, plan, executable) {
  if (!environment || Object.keys(environment).length === 0) return sanitizedEnv();
  if (plan.runtime === 'tauri') invalid('Tauri native installs do not accept an Electron broker environment.');
  if (!environment || typeof environment !== 'object' || Array.isArray(environment)
    || Object.keys(environment).length !== BROKER_KEYS.length || BROKER_KEYS.some((key) => typeof environment[key] !== 'string')
    || !/^((?:unix|npipe):).+/.test(environment.CORTEX_MINIAPP_BROKER_ENDPOINT)
    || !HASH.test(environment.CORTEX_MINIAPP_BROKER_TOKEN)
    || environment.CORTEX_MINIAPP_APP_ID !== plan.appId
    || environment.CORTEX_MINIAPP_SOURCE_HASH !== plan.sourceHash
    || environment.CORTEX_MINIAPP_ARTIFACT_HASH !== plan.artifactHash) invalid('Native broker launch capability is invalid.');
  const bundle = plan.platform === 'win32' ? path.dirname(executable) : path.dirname(path.dirname(path.dirname(executable)));
  const bridge = plan.platform === 'win32'
    ? path.join(bundle, 'resources', 'app', '.cortex', 'native-bridge.cjs')
    : path.join(bundle, 'Contents', 'Resources', 'app', '.cortex', 'native-bridge.cjs');
  const bridgeStat = fs.lstatSync(bridge, { throwIfNoEntry: false });
  if (!bridgeStat?.isFile() || bridgeStat.isSymbolicLink()) invalid('Installed native bridge runtime is unavailable.');
  return { ...sanitizedEnv(), ...environment, CORTEX_MINIAPP_BRIDGE_PATH: bridge };
}

async function defaultLaunch(executable, environment, spawnProcess = spawn) {
  const child = spawnProcess(executable, [], {
    cwd: path.dirname(executable), env: environment, detached: true,
    shell: false, windowsHide: false, stdio: 'ignore',
  });
  await new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error) => { if (settled) return; settled = true; error ? reject(error) : resolve(); };
    const timer = setTimeout(() => finish(), 850);
    child.once('error', (error) => { clearTimeout(timer); finish(error); });
    child.once('exit', (code, signal) => { clearTimeout(timer); finish(new Error(`Installed app exited during readback: ${code ?? 'null'}/${signal || 'null'}`)); });
  });
  child.unref();
  return child.pid;
}

/** Ids of the installed apps whose main process is running, however it was started. */
async function runningNativeApps(installRoot, { exec = defaultExec, platform = process.platform } = {}) {
  if (platform === 'win32') return runningWindowsApps(installRoot, exec);
  let stdout = '';
  // A UTF-8 locale keeps ps from escaping accented bundle names.
  try { stdout = (await exec('/bin/ps', ['-axo', 'command='], { env: { ...process.env, LC_ALL: 'en_US.UTF-8' } })).stdout; }
  catch { return new Set(); }
  // This is a macOS process-table reader. Windows hermetic runs may supply
  // host-native fixture paths; normalize those only on Windows, leaving the
  // production macOS matching (including literal backslashes) unchanged.
  const processPath = (value) => process.platform === 'win32' ? value.replace(/\\/g, '/') : value;
  const prefix = `${processPath(installRoot)}/`;
  return new Set(stdout.split(/\r?\n/).flatMap((line) => {
    const command = processPath(line.trimStart());
    if (!command.startsWith(prefix)) return [];
    const match = /^([0-9a-f-]{36})\/[^/]+\.app\/Contents\/MacOS\//i.exec(command.slice(prefix.length));
    return match && ID.test(match[1]) ? [match[1]] : [];
  }));
}

async function stopNativeInstall({ appId, installRoot }, { exec = defaultExec, stopOwner = (owner) => defaultStopOwner(owner, exec) } = {}) {
  if (!ID.test(appId || '') || !path.isAbsolute(installRoot || '')) invalid('Native stop request is invalid.');
  await stopOwner(path.join(installRoot, appId));
}

async function defaultStopOwner(owner, exec = defaultExec) {
  if (process.platform === 'win32') return stopWindowsOwner(owner, exec);
  let stdout = '';
  try { stdout = (await exec('/bin/ps', ['-axo', 'pid=,command='])).stdout; } catch { return; }
  const pids = stdout.split(/\r?\n/).flatMap((line) => {
    const match = /^\s*(\d+)\s+(.+)$/.exec(line);
    if (!match || !match[2].startsWith(`${owner}${path.sep}`) || !match[2].includes(`${path.sep}Contents${path.sep}MacOS${path.sep}`)) return [];
    const pid = Number(match[1]);
    return Number.isSafeInteger(pid) && pid > 1 ? [pid] : [];
  });
  for (const pid of pids) { try { process.kill(-pid, 'SIGTERM'); } catch { try { process.kill(pid, 'SIGTERM'); } catch { /* gone */ } } }
  if (pids.length) await new Promise((resolve) => setTimeout(resolve, 500));
  for (const pid of pids) { try { process.kill(pid, 0); try { process.kill(-pid, 'SIGKILL'); } catch { process.kill(pid, 'SIGKILL'); } } catch { /* gone */ } }
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
}

async function verifyBundle(bundle, plan, exec) {
  if (plan.platform === 'win32') {
    if (plan.runtime !== 'electron' || plan.executableRelative !== 'CortexMiniApp.exe') invalid('Windows native app layout is invalid.');
    verifyExecutable(path.join(bundle, plan.executableRelative), plan.architecture);
    const descriptor = JSON.parse(fs.readFileSync(path.join(bundle, 'resources', 'app', '.cortex', 'runtime.json'), 'utf8'));
    if (descriptor.appId !== plan.appId || descriptor.bundleId !== plan.bundleId || descriptor.title !== plan.productName) invalid('Windows native app identity readback failed.');
    if (treeDigest(bundle).artifactHash !== plan.artifactHash) invalid('Installed native app bytes do not match the verified artifact.');
    return;
  }
  await exec('/usr/bin/codesign', ['--verify', '--deep', '--strict', bundle]);
  const info = path.join(bundle, 'Contents', 'Info.plist');
  const identifier = (await exec('/usr/bin/plutil', ['-extract', 'CFBundleIdentifier', 'raw', '--', info])).stdout.trim();
  const name = (await exec('/usr/bin/plutil', ['-extract', 'CFBundleDisplayName', 'raw', '--', info])).stdout.trim();
  const executable = path.join(bundle, ...plan.executableRelative.split('/'));
  const arch = (await exec('/usr/bin/lipo', ['-archs', executable])).stdout.trim().split(/\s+/);
  if (identifier !== plan.bundleId || name !== plan.productName || !arch.includes(plan.architecture)) invalid('Installed native app identity readback failed.');
  const digest = treeDigest(bundle);
  if (digest.artifactHash !== plan.artifactHash) invalid('Installed native app bytes do not match the verified artifact.');
}

async function prepareNativeInstall(input, {
  exec = defaultExec,
  launch = defaultLaunch,
  environment = null,
  stopOwner = (owner) => defaultStopOwner(owner, exec),
} = {}) {
  const plan = safePlan(input);
  const windows = plan.platform === 'win32';
  fs.mkdirSync(plan.installRoot, { recursive: true, mode: 0o700 });
  const owner = path.join(plan.installRoot, plan.appId);
  const transactionId = randomUUID();
  const staging = path.join(plan.installRoot, `.${plan.appId}-install-${transactionId}.tmp`);
  const backup = path.join(plan.installRoot, `.${plan.appId}-rollback-${transactionId}`);
  const bundleName = windows ? 'app' : `${safeMacPathTitle(plan.productName)}.app`;
  const stagingBundle = path.join(staging, bundleName);
  const installedBundle = path.join(owner, bundleName);
  const installedExecutable = path.join(installedBundle, ...plan.executableRelative.split('/'));
  const pendingReceipt = `${plan.installReceiptFile}.${transactionId}.pending`;
  const receiptBackup = `${plan.installReceiptFile}.${transactionId}.previous`;
  let swapped = false;
  let receiptPromoted = false;
  fs.mkdirSync(staging, { mode: 0o700 });
  try {
    if (windows) copyWindowsTree(plan.artifactBundle, stagingBundle);
    else await exec('/bin/cp', ['-cR', plan.artifactBundle, stagingBundle]);
    await verifyBundle(stagingBundle, plan, exec);
    await stopOwner(owner);
    fs.rmSync(backup, { recursive: true, force: true });
    if (fs.existsSync(owner)) fs.renameSync(owner, backup);
    fs.renameSync(staging, owner);
    swapped = true;
    const registration = windows ? registerWindowsApp(owner, installedExecutable, plan) : await registerMacApplicationBundle(installedBundle, plan.bundleId, exec);
    await launch(installedExecutable, launchEnvironment(environment, plan, installedExecutable));
    const now = new Date().toISOString();
    const receipt = {
      version: 1, receiptVersion: 1, appId: plan.appId, runtime: plan.runtime,
      adapterId: plan.adapterId, adapterVersion: plan.adapterVersion,
      sourceHash: plan.sourceHash, lockHash: plan.lockHash, binaryHash: plan.binaryHash,
      artifactHash: plan.artifactHash, bundleId: plan.bundleId, productName: plan.productName,
      architecture: plan.architecture, installedBundleName: bundleName,
      executableRelative: plan.executableRelative, installedAt: now, validatedAt: now,
      spotlightIndexed: registration.spotlightIndexed,
      ...(windows ? { platform: 'win32' } : {}),
    };
    writeJson(pendingReceipt, receipt);
    return {
      receipt,
      installedBundle,
      promoteReceipt() {
        if (receiptPromoted) return;
        fs.rmSync(receiptBackup, { force: true });
        if (fs.existsSync(plan.installReceiptFile)) fs.renameSync(plan.installReceiptFile, receiptBackup);
        fs.renameSync(pendingReceipt, plan.installReceiptFile);
        receiptPromoted = true;
      },
      commit() {
        fs.rmSync(backup, { recursive: true, force: true });
        fs.rmSync(receiptBackup, { force: true });
      },
      async rollback() {
        await stopOwner(owner);
        await unregisterMacBundles(owner, exec);
        if (swapped) fs.rmSync(owner, { recursive: true, force: true });
        if (fs.existsSync(backup)) fs.renameSync(backup, owner);
        await registerExistingMacBundles(owner, exec);
        fs.rmSync(pendingReceipt, { force: true });
        if (receiptPromoted) fs.rmSync(plan.installReceiptFile, { force: true });
        if (fs.existsSync(receiptBackup)) fs.renameSync(receiptBackup, plan.installReceiptFile);
      },
    };
  } catch (error) {
    fs.rmSync(staging, { recursive: true, force: true });
    await unregisterMacBundles(owner, exec);
    if (swapped) fs.rmSync(owner, { recursive: true, force: true });
    if (fs.existsSync(backup)) fs.renameSync(backup, owner);
    await registerExistingMacBundles(owner, exec);
    fs.rmSync(pendingReceipt, { force: true });
    throw error;
  }
}

function readNativeInstallReceipt(file, appId) {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.isSymbolicLink() || stat.size > 256 * 1024) invalid('Native install receipt is unavailable.');
  const receipt = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (receipt?.version !== 1 || receipt?.receiptVersion !== 1 || receipt?.appId !== appId || !ID.test(appId)) invalid('Native install receipt is invalid.');
  return receipt;
}

/** Brings the running app forward, or launches it: one app never runs twice.
 *  `restartRunning` replaces a copy that can no longer reach Cortex. */
async function openNativeInstall({ appId, installRoot, installReceiptFile }, {
  launch = defaultLaunch, exec = defaultExec, environment = null, restartRunning = false,
  stopOwner = (owner) => defaultStopOwner(owner, exec),
} = {}) {
  if (!ID.test(appId || '') || !path.isAbsolute(installRoot || '') || !path.isAbsolute(installReceiptFile || '')) invalid('Native open request is invalid.');
  const receipt = readNativeInstallReceipt(installReceiptFile, appId);
  if (receipt.platform === 'win32' && (receipt.installedBundleName !== 'app' || receipt.executableRelative !== 'CortexMiniApp.exe')) invalid('Windows native install receipt is invalid.');
  const owner = path.join(installRoot, appId);
  const bundle = path.join(owner, receipt.installedBundleName);
  const executable = path.join(bundle, ...String(receipt.executableRelative || '').split('/'));
  const running = (await runningNativeApps(installRoot, { exec, platform: receipt.platform || 'darwin' })).has(appId);
  if (running && !restartRunning) {
    // Nothing new is started, so the whole-bundle verification a launch needs is skipped.
    if (receipt.platform === 'win32') await focusWindowsOwner(owner, exec);
    else await exec('/usr/bin/open', [bundle]);
    return { open: true, reused: true, runtime: receipt.runtime, spotlightIndexed: receipt.spotlightIndexed !== false };
  }
  await verifyBundle(bundle, { ...receipt, executableRelative: receipt.executableRelative }, exec);
  const registration = receipt.platform === 'win32' ? registerWindowsApp(owner, executable, receipt) : await registerMacApplicationBundle(bundle, receipt.bundleId, exec);
  if (running) await stopOwner(owner);
  await launch(executable, launchEnvironment(environment, receipt, executable));
  return { open: true, reused: false, runtime: receipt.runtime, spotlightIndexed: registration.spotlightIndexed };
}

async function removeNativeInstall({ appId, installRoot, installReceiptFile }, { exec = defaultExec, stopOwner = (owner) => defaultStopOwner(owner, exec) } = {}) {
  if (!ID.test(appId || '') || !path.isAbsolute(installRoot || '') || !path.isAbsolute(installReceiptFile || '')) invalid('Native uninstall request is invalid.');
  const owner = path.join(installRoot, appId);
  await stopOwner(owner);
  await unregisterMacBundles(owner, exec);
  fs.rmSync(owner, { recursive: true, force: true });
  fs.rmSync(installReceiptFile, { force: true });
  return { removed: true };
}

async function unregisterMacBundles(owner, exec = defaultExec) {
  if (process.platform === 'win32') return;
  const lsregister = '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister';
  let entries = [];
  try { entries = fs.readdirSync(owner, { withFileTypes: true }); } catch { return; }
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.endsWith('.app')) continue;
    await exec(lsregister, ['-u', path.join(owner, entry.name)]).catch(() => undefined);
  }
}

async function registerExistingMacBundles(owner, exec = defaultExec) {
  if (process.platform === 'win32') return;
  let entries = [];
  try { entries = fs.readdirSync(owner, { withFileTypes: true }); } catch { return; }
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.endsWith('.app')) continue;
    const bundle = path.join(owner, entry.name);
    const info = path.join(bundle, 'Contents', 'Info.plist');
    try {
      const result = await exec('/usr/bin/plutil', ['-extract', 'CFBundleIdentifier', 'raw', '--', info]);
      const bundleId = String(result.stdout || '').trim();
      if (bundleId) await registerMacApplicationBundle(bundle, bundleId, exec);
    } catch { /* rollback keeps bytes even if system indexing is unavailable */ }
  }
}

function registerWindowsApp(owner, executable, plan) {
  let name = safeTitle(plan.productName).replace(/[<>"|?*]/g, ' ').replace(/[. ]+$/, '') || 'Installed App';
  if (/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?$/i.test(name)) name = `App ${name}`;
  const shortcut = path.join(owner, `${name}.lnk`);
  if (!require('electron').shell.writeShortcutLink(shortcut, 'create', {
    target: executable, cwd: path.dirname(executable), description: plan.productName,
    appUserModelId: plan.bundleId, icon: executable, iconIndex: 0,
  })) invalid('Windows could not create the native app shortcut.');
  return {}; // Spotlight is not a Windows capability; do not show a Mac warning.
}

module.exports = {
  openNativeInstall,
  prepareNativeInstall,
  removeNativeInstall,
  runningNativeApps,
  stopNativeInstall,
  __testUtils: {
    defaultLaunch,
    defaultStopOwner,
    launchEnvironment,
    registerExistingMacBundles,
    safePlan,
    unregisterMacBundles,
    verifyBundle,
  },
};
