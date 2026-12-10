'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const XCODEBUILD = '/usr/bin/xcodebuild';
const XCRUN = '/usr/bin/xcrun';
const PLUTIL = '/usr/bin/plutil';
const MAX_DISCOVERY_ENTRIES = 5_000;
const MAX_DISCOVERY_DEPTH = 5;
const MAX_OUTPUT_BYTES = 8 * 1024 * 1024;
const BUILD_TIMEOUT_MS = 10 * 60_000;
const SKIP_DIRECTORIES = new Set([
  '.git', '.next', 'DerivedData', 'Pods', 'build', 'dist', 'dist-electron',
  'node_modules', 'vendor',
]);

function buildError(message, code, status = 400) {
  return Object.assign(new Error(message), { code, status });
}

function boundedSelection(value, label) {
  if (value === undefined) return '';
  if (typeof value !== 'string' || value.length < 1 || value.length > 512 || /[\0\r\n]/.test(value)) {
    throw buildError(`${label} is invalid.`, 'ios_simulator_build_selection_invalid');
  }
  return value;
}

function canonicalWorkspaceRoot(value) {
  if (typeof value !== 'string' || !path.isAbsolute(value) || value.length > 4096) {
    throw buildError('The simulator build workspace is unavailable.', 'ios_simulator_workspace_invalid', 403);
  }
  let root;
  try {
    root = fs.realpathSync.native(value);
  } catch {
    throw buildError('The simulator build workspace no longer exists.', 'ios_simulator_workspace_missing', 409);
  }
  if (!fs.statSync(root).isDirectory()) {
    throw buildError('The simulator build workspace is not a directory.', 'ios_simulator_workspace_invalid', 409);
  }
  return root;
}

function discoverXcodeContainers(workspaceRoot) {
  const root = canonicalWorkspaceRoot(workspaceRoot);
  const queue = [{ directory: root, depth: 0 }];
  const containers = [];
  let visited = 0;
  while (queue.length) {
    const current = queue.shift();
    let entries;
    try {
      entries = fs.readdirSync(current.directory, { withFileTypes: true });
    } catch {
      continue;
    }
    entries.sort((left, right) => left.name.localeCompare(right.name));
    for (const entry of entries) {
      visited += 1;
      if (visited > MAX_DISCOVERY_ENTRIES) {
        throw buildError('The Xcode project search exceeded its bounded workspace scan.', 'ios_simulator_workspace_too_large');
      }
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
      const absolute = path.join(current.directory, entry.name);
      const relative = path.relative(root, absolute);
      if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) continue;
      if (entry.name.endsWith('.xcworkspace')) {
        containers.push(Object.freeze({ id: `workspace:${relative}`, type: 'workspace', name: entry.name, path: absolute }));
        continue;
      }
      if (entry.name.endsWith('.xcodeproj')) {
        containers.push(Object.freeze({ id: `project:${relative}`, type: 'project', name: entry.name, path: absolute }));
        continue;
      }
      if (current.depth < MAX_DISCOVERY_DEPTH && !SKIP_DIRECTORIES.has(entry.name)) {
        queue.push({ directory: absolute, depth: current.depth + 1 });
      }
    }
  }
  return Object.freeze(containers);
}

function parseSchemes(stdout, type) {
  let parsed;
  try { parsed = JSON.parse(String(stdout || '')); } catch {
    throw buildError('Xcode returned an invalid project description.', 'ios_simulator_xcode_list_invalid', 502);
  }
  const schemes = parsed?.[type]?.schemes;
  if (!Array.isArray(schemes)) return [];
  return [...new Set(schemes.filter((value) => typeof value === 'string' && value.length > 0 && value.length <= 512))].sort();
}

function selectContainer(containers, requested) {
  if (!containers.length) throw buildError('No Xcode project or workspace was found under this session folder.', 'ios_simulator_xcode_missing', 409);
  if (requested) {
    const selected = containers.find((candidate) => candidate.id === requested);
    if (!selected) throw buildError('The selected Xcode container is no longer available.', 'ios_simulator_xcode_container_missing', 409);
    return selected;
  }
  if (containers.length === 1) return containers[0];
  const names = containers.slice(0, 20).map((candidate) => candidate.id).join(', ');
  throw buildError(`Choose one Xcode container: ${names}`, 'ios_simulator_xcode_container_required', 409);
}

function assertContainerStillOwned(root, container) {
  try {
    const stat = fs.lstatSync(container.path);
    const real = fs.realpathSync.native(container.path);
    if (!stat.isDirectory() || stat.isSymbolicLink() || real !== path.resolve(container.path)
      || real === root || !real.startsWith(`${root}${path.sep}`)) throw new Error('outside workspace');
  } catch {
    throw buildError('The selected Xcode container changed after discovery.', 'ios_simulator_xcode_container_changed', 409);
  }
}

function selectScheme(schemes, requested, container) {
  if (requested) {
    if (!schemes.includes(requested)) throw buildError('The selected Xcode scheme is no longer shared by this project.', 'ios_simulator_xcode_scheme_missing', 409);
    return requested;
  }
  if (schemes.length === 1) return schemes[0];
  const base = container.name.replace(/\.(?:xcworkspace|xcodeproj)$/i, '');
  if (schemes.includes(base)) return base;
  if (!schemes.length) throw buildError('The selected Xcode container has no shared schemes.', 'ios_simulator_xcode_scheme_missing', 409);
  throw buildError(`Choose one shared Xcode scheme: ${schemes.slice(0, 40).join(', ')}`, 'ios_simulator_xcode_scheme_required', 409);
}

function findBuiltApps(directory) {
  const apps = [];
  const queue = [{ directory, depth: 0 }];
  let visited = 0;
  while (queue.length) {
    const current = queue.shift();
    let entries;
    try { entries = fs.readdirSync(current.directory, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      visited += 1;
      if (visited > MAX_DISCOVERY_ENTRIES) throw buildError('The Xcode product scan exceeded its bound.', 'ios_simulator_product_scan_too_large', 502);
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
      const absolute = path.join(current.directory, entry.name);
      if (entry.name.endsWith('.app')) {
        if (fs.existsSync(path.join(absolute, 'Info.plist'))) apps.push(absolute);
        continue;
      }
      if (current.depth < MAX_DISCOVERY_DEPTH) queue.push({ directory: absolute, depth: current.depth + 1 });
    }
  }
  return apps.sort();
}

function safeChildEnvironment({ home, tmpdir }) {
  const env = {};
  for (const key of ['DEVELOPER_DIR', 'LANG', 'LC_ALL', 'LC_CTYPE', 'LOGNAME', 'PATH', 'SHELL', 'USER']) {
    if (typeof process.env[key] === 'string' && process.env[key]) env[key] = process.env[key];
  }
  env.PATH = env.PATH || '/usr/bin:/bin:/usr/sbin:/sbin';
  env.HOME = home;
  env.TMPDIR = tmpdir;
  return env;
}

async function run(exec, command, args, options) {
  try {
    return await exec(command, args, {
      cwd: options.cwd,
      timeout: options.timeout,
      signal: options.signal,
      maxBuffer: MAX_OUTPUT_BYTES,
      env: options.env,
    });
  } catch (error) {
    if (options.signal?.aborted || error?.name === 'AbortError' || error?.code === 'ABORT_ERR') {
      throw buildError('The simulator build was stopped.', 'ios_simulator_build_cancelled', 409);
    }
    throw buildError(options.failure, options.code, 502);
  }
}

async function buildInstallLaunch({ workspaceRoot, udid, container: containerInput, scheme: schemeInput, exec, signal, onPhase = () => {} }) {
  if (typeof exec !== 'function') throw new TypeError('An exec implementation is required.');
  const root = canonicalWorkspaceRoot(workspaceRoot);
  const containerSelection = boundedSelection(containerInput, 'container');
  const schemeSelection = boundedSelection(schemeInput, 'scheme');
  const containers = discoverXcodeContainers(root);
  const container = selectContainer(containers, containerSelection);
  assertContainerStillOwned(root, container);
  const containerFlag = container.type === 'workspace' ? '-workspace' : '-project';
  const operationRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-ios-simulator-build-'));
  const derivedData = path.join(operationRoot, 'DerivedData');
  const buildHome = path.join(operationRoot, 'home');
  const buildTmp = path.join(operationRoot, 'tmp');
  fs.mkdirSync(derivedData, { mode: 0o700 });
  fs.mkdirSync(buildHome, { mode: 0o700 });
  fs.mkdirSync(buildTmp, { mode: 0o700 });
  const buildEnv = safeChildEnvironment({ home: buildHome, tmpdir: buildTmp });
  const systemEnv = safeChildEnvironment({ home: process.env.HOME || buildHome, tmpdir: buildTmp });
  try {
    onPhase('discovering');
    const listed = await run(exec, XCODEBUILD, [containerFlag, container.path, '-list', '-json'], {
      cwd: root, timeout: 60_000, signal, env: buildEnv,
      failure: 'Xcode could not list the project schemes.', code: 'ios_simulator_xcode_list_failed',
    });
    const schemes = parseSchemes(listed.stdout, container.type);
    const scheme = selectScheme(schemes, schemeSelection, container);
    assertContainerStillOwned(root, container);
    onPhase('building');
    await run(exec, XCODEBUILD, [
      containerFlag, container.path,
      '-scheme', scheme,
      '-configuration', 'Debug',
      '-sdk', 'iphonesimulator',
      '-destination', `id=${udid}`,
      '-derivedDataPath', derivedData,
      'CODE_SIGNING_ALLOWED=NO',
      'build',
    ], {
      cwd: root, timeout: BUILD_TIMEOUT_MS, signal, env: buildEnv,
      failure: 'The Xcode simulator build failed.', code: 'ios_simulator_xcode_build_failed',
    });
    const productsRoot = path.join(derivedData, 'Build', 'Products');
    const apps = findBuiltApps(productsRoot);
    if (apps.length !== 1) {
      throw buildError(
        apps.length ? 'The build produced multiple application bundles; choose a more specific shared scheme.' : 'The build produced no installable application bundle.',
        'ios_simulator_build_product_ambiguous',
        409,
      );
    }
    const app = apps[0];
    const plist = path.join(app, 'Info.plist');
    const bundle = await run(exec, PLUTIL, ['-extract', 'CFBundleIdentifier', 'raw', '-o', '-', plist], {
      cwd: root, timeout: 10_000, signal, env: systemEnv,
      failure: 'The built application has no readable bundle identifier.', code: 'ios_simulator_bundle_invalid',
    });
    const bundleId = String(bundle.stdout || '').trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9.-]{0,254}$/.test(bundleId)) {
      throw buildError('The built application bundle identifier is invalid.', 'ios_simulator_bundle_invalid', 502);
    }
    onPhase('installing');
    await run(exec, XCRUN, ['simctl', 'install', udid, app], {
      cwd: root, timeout: 60_000, signal, env: systemEnv,
      failure: 'The built application could not be installed on the attached simulator.', code: 'ios_simulator_install_failed',
    });
    onPhase('launching');
    await run(exec, XCRUN, ['simctl', 'launch', '--terminate-running-process', udid, bundleId], {
      cwd: root, timeout: 30_000, signal, env: systemEnv,
      failure: 'The installed application could not be launched on the attached simulator.', code: 'ios_simulator_launch_failed',
    });
    await run(exec, XCRUN, ['simctl', 'get_app_container', udid, bundleId, 'app'], {
      cwd: root, timeout: 15_000, signal, env: systemEnv,
      failure: 'The launched application could not be read back from the attached simulator.', code: 'ios_simulator_launch_readback_failed',
    });
    onPhase('completed');
    return Object.freeze({
      container: Object.freeze({ id: container.id, type: container.type, name: container.name }),
      scheme,
      bundleId,
      launched: true,
    });
  } finally {
    fs.rmSync(operationRoot, { recursive: true, force: true });
  }
}

module.exports = {
  buildInstallLaunch,
  canonicalWorkspaceRoot,
  discoverXcodeContainers,
  parseSchemes,
};
