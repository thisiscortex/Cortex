#!/usr/bin/env node
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const SNAPSHOT_PREFIX = 'isolated-source-';
export const ARTIFACT_PREFIX = 'cortex-isolated-test-';
export const SNAPSHOT_EXCLUDES = Object.freeze([
  '.git/', '.codegraph/', '.gitnexus/', '.cortex/', 'llmInvoke/', '/voice-history/', 'node_modules', 'node_modules/', '.next/', '.next-dev/', '.cortex-run/',
  'dist-electron/', '/native/skyreverse/target/', 'output/', 'google-downloads/', 'logs/', '*.log',
]);

export function isolatedTestProfile(profile) {
  return {
    ...profile,
    packageName: `${profile.packageName}-isolated-test`,
    productName: `${profile.productName} Isolated Test`,
    marketingName: `${profile.marketingName} Isolated Test`,
    appId: `${profile.appId}.isolated-test`,
    electronUserDataName: `${profile.productName} Isolated Test`,
    stateDirectoryName: `.cortex-ai-sessions-${profile.id}-isolated-test`,
    browserPartition: `persist:${profile.id}-isolated-test-browser`,
    browserName: `${profile.browserName} Isolated Test`,
  };
}

// A packaged app keeps development call audio off. `--call-audio` lifts that in
// the throwaway snapshot only, so a real phone call can be tried on an isolated
// build; the checkout and every release keep the gates.
export const CALL_AUDIO_GATES = Object.freeze([
  ['lib/local-concierge/feature-flags.ts', "&& env.NODE_ENV !== 'production'\n          && enabled('CORTEX_LOCAL_CONCIERGE_BUSINESS_CALL_REALTIME', env)", "&& enabled('CORTEX_LOCAL_CONCIERGE_BUSINESS_CALL_REALTIME', env)"],
  ['lib/local-concierge/feature-flags.ts', "&& env.NODE_ENV !== 'production'\n      && enabled('CORTEX_LOCAL_CONCIERGE_BUSINESS_CALL_REALTIME', env)\n      && enabled('CORTEX_LOCAL_CONCIERGE_DEV_SPEECH_IMPLIES_CONNECTION', env)", "&& enabled('CORTEX_LOCAL_CONCIERGE_BUSINESS_CALL_REALTIME', env)\n      && enabled('CORTEX_LOCAL_CONCIERGE_DEV_SPEECH_IMPLIES_CONNECTION', env)"],
  ['lib/local-concierge/business-realtime-media.ts', "developmentProfilesEnabled = process.env.NODE_ENV === 'development',", 'developmentProfilesEnabled = true,'],
]);

export function enableIsolatedCallAudio(source) {
  for (const [file, gated, open] of CALL_AUDIO_GATES) {
    const target = path.join(source, file);
    const parts = fs.readFileSync(target, 'utf8').split(gated);
    if (parts.length !== 2) throw new Error(`Call-audio gate not found exactly once in ${file}`);
    fs.writeFileSync(target, parts.join(open));
  }
}

export function assertOwnedPath(parent, target, prefix) {
  const resolvedParent = path.resolve(parent);
  const resolvedTarget = path.resolve(target);
  if (path.dirname(resolvedTarget) !== resolvedParent || !path.basename(resolvedTarget).startsWith(prefix)) {
    throw new Error(`Refusing non-owned isolated-build path: ${resolvedTarget}`);
  }
  return resolvedTarget;
}

export function managedArtifactDirectories(parent) {
  try {
    return fs.readdirSync(parent, { withFileTypes: true })
      .filter(entry => entry.isDirectory() && entry.name.startsWith(ARTIFACT_PREFIX))
      .map(entry => path.join(parent, entry.name));
  } catch {
    return [];
  }
}

export function pruneManagedArtifactDirectories(parent, keep, remove = target => fs.rmSync(target, { recursive: true, force: true })) {
  const retained = [];
  for (const prior of managedArtifactDirectories(parent)) {
    if (path.resolve(prior) === path.resolve(keep)) continue;
    const owned = assertOwnedPath(parent, prior, ARTIFACT_PREFIX);
    try { remove(owned); }
    catch (error) {
      if (!['ENOTEMPTY', 'EBUSY', 'EPERM'].includes(error?.code)) throw error;
      retained.push(owned);
    }
  }
  return retained;
}

export function resolvedDependenciesPath(root) {
  const candidate = path.join(root, 'node_modules');
  let resolved;
  try {
    resolved = fs.realpathSync(candidate);
  } catch {
    throw new Error('Run bun install before build:isolated-test');
  }
  if (!fs.statSync(resolved).isDirectory()) {
    throw new Error(`Expected node_modules to resolve to a directory: ${resolved}`);
  }
  return resolved;
}

export function removeNestedDependencyLoop(dependenciesRoot) {
  const nested = path.join(dependenciesRoot, 'node_modules');
  let leaf;
  try {
    leaf = fs.lstatSync(nested);
  } catch (error) {
    if (error?.code === 'ENOENT') return false;
    throw error;
  }
  if (!leaf.isSymbolicLink()) {
    throw new Error(`Refusing non-symlink nested dependency root: ${nested}`);
  }
  fs.unlinkSync(nested);
  return true;
}

export function isolatedBuildEnvironment(base, developerDir, sdkRoot) {
  if (![developerDir, sdkRoot].every(value => typeof value === 'string' && path.isAbsolute(value))) {
    throw new Error('The isolated macOS build requires absolute developer and SDK roots');
  }
  return { ...base, DEVELOPER_DIR: developerDir, SDKROOT: sdkRoot, NODE_OPTIONS: '--max-old-space-size=12288' };
}

function removeOwned(parent, target, prefix) {
  const owned = assertOwnedPath(parent, target, prefix);
  fs.rmSync(owned, { recursive: true, force: true });
}

function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env || process.env,
      stdio: 'inherit',
    });
    child.on('error', reject);
    child.on('exit', (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} ${args.join(' ')} failed (${signal || code})`));
    });
  });
}

async function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const require = createRequire(import.meta.url);
  const { resolveProductProfile } = require('../electron/product-profile.js');
  const baseProfile = resolveProductProfile({ cwd: root, configuredIdentity: require('../package.json').build });
  const profile = isolatedTestProfile(baseProfile);
  const appName = `${profile.productName}.app`;
  const runRoot = path.join(root, '.cortex-run');
  const artifactRoot = path.join(runRoot, 'isolated-builds');
  const dryRun = process.argv.includes('--dry-run');
  if (dryRun) {
    console.log(JSON.stringify({ root, runRoot, artifactRoot, productId: profile.id, appName, stateDirectoryName: profile.stateDirectoryName, excludes: SNAPSHOT_EXCLUDES }, null, 2));
    return;
  }
  if (process.platform !== 'darwin') throw new Error('build:isolated-test is currently qualified on macOS only');
  const dependencies = resolvedDependenciesPath(root);
  const developerDir = (process.env.DEVELOPER_DIR || execFileSync('xcode-select', ['-p'], { encoding: 'utf8' })).trim();
  const toolchainProbeEnv = { ...process.env, DEVELOPER_DIR: developerDir };
  delete toolchainProbeEnv.SDKROOT;
  const sdkRoot = execFileSync('/usr/bin/xcrun', ['--sdk', 'macosx', '--show-sdk-path'], {
    encoding: 'utf8',
    env: toolchainProbeEnv,
  }).trim();
  const buildEnv = isolatedBuildEnvironment({ ...process.env, APP_PRODUCT_ID: profile.id, NEXT_PUBLIC_APP_PRODUCT_ID: profile.id, CSC_IDENTITY_AUTO_DISCOVERY: 'false' }, developerDir, sdkRoot);
  console.log(`ISOLATED_TEST_TOOLCHAIN=${developerDir} sdk=${sdkRoot}`);

  fs.mkdirSync(runRoot, { recursive: true });
  fs.mkdirSync(artifactRoot, { recursive: true });
  const lockFile = path.join(runRoot, 'isolated-build.lock');
  let lockFd;
  try {
    lockFd = fs.openSync(lockFile, 'wx', 0o600);
  } catch {
    throw new Error(`Another isolated build owns ${lockFile}`);
  }

  let snapshot = '';
  const cleanup = () => {
    if (snapshot && fs.existsSync(snapshot)) removeOwned(runRoot, snapshot, SNAPSHOT_PREFIX);
    try { fs.closeSync(lockFd); } catch {}
    try { fs.unlinkSync(lockFile); } catch {}
  };
  const onSignal = () => { cleanup(); process.exit(130); };
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);

  try {
    for (const stale of fs.readdirSync(runRoot, { withFileTypes: true })) {
      if (stale.isDirectory() && stale.name.startsWith(SNAPSHOT_PREFIX)) {
        removeOwned(runRoot, path.join(runRoot, stale.name), SNAPSHOT_PREFIX);
      }
    }
    snapshot = fs.mkdtempSync(path.join(runRoot, SNAPSHOT_PREFIX));
    const source = path.join(snapshot, 'source');
    fs.mkdirSync(source);
    await run('rsync', [
      '-a',
      ...SNAPSHOT_EXCLUDES.flatMap(pattern => ['--exclude', pattern]),
      './', `${source}/`,
    ], { cwd: root });
    await run('cp', ['-cR', dependencies, path.join(source, 'node_modules')], { cwd: root });
    removeNestedDependencyLoop(path.join(source, 'node_modules'));

    fs.writeFileSync(path.join(source, 'products', profile.id, 'profile.json'), `${JSON.stringify(profile, null, 2)}\n`);
    fs.writeFileSync(path.join(source, 'version.json'), `${JSON.stringify({ tag: '', commit: '', builtAt: '', publishRepo: '' }, null, 2)}\n`);

    const callAudio = process.argv.includes('--call-audio');
    if (callAudio) enableIsolatedCallAudio(source);

    await run('bun', ['run', 'dist:dir'], {
      cwd: source,
      env: buildEnv,
    });
    const builtApp = path.join(source, 'dist-electron', 'mac-arm64', appName);
    if (!fs.existsSync(builtApp)) throw new Error(`Isolated build produced no app at ${builtApp}`);
    await run('node', ['scripts/verify-macos-app-smoke.mjs', builtApp, 'arm64'], { cwd: source });
    await run('node', ['scripts/verify-macho-arch.mjs', builtApp, 'arm64'], { cwd: source });
    await run('node', ['scripts/verify-bundle-budget.mjs', builtApp, '--arch', 'arm64'], { cwd: source });
    await run('bun', ['run', 'verify:realtime-voice:packaged'], { cwd: source });

    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
    const artifactDir = path.join(artifactRoot, `${ARTIFACT_PREFIX}${stamp}-arm64`);
    assertOwnedPath(artifactRoot, artifactDir, ARTIFACT_PREFIX);
    fs.mkdirSync(artifactDir);
    const artifactApp = path.join(artifactDir, appName);
    await run('cp', ['-cR', builtApp, artifactApp], { cwd: root });
    await run('codesign', ['--verify', '--deep', '--strict', artifactApp], { cwd: root });
    await run('node', ['scripts/verify-macos-app-smoke.mjs', artifactApp, 'arm64'], { cwd: root });

    const commit = (await new Promise((resolve, reject) => {
      const child = spawn('git', ['rev-parse', 'HEAD'], { cwd: root, stdio: ['ignore', 'pipe', 'inherit'] });
      let output = '';
      child.stdout.on('data', chunk => { output += chunk; });
      child.on('error', reject);
      child.on('exit', code => code === 0 ? resolve(output.trim()) : reject(new Error('git rev-parse failed')));
    }));
    fs.writeFileSync(path.join(artifactDir, 'build-receipt.json'), `${JSON.stringify({
      schema: 1,
      sourceCommit: commit,
      builtAt: new Date().toISOString(),
      platform: 'darwin',
      arch: 'arm64',
      notarized: false,
      callAudio,
      app: appName,
      productId: profile.id,
      isolatedStateDirectory: profile.stateDirectoryName,
    }, null, 2)}\n`, { mode: 0o600 });

    const retained = pruneManagedArtifactDirectories(artifactRoot, artifactDir);
    for (const prior of retained) console.warn(`ISOLATED_TEST_RETAINED_BUSY_ARTIFACT=${prior}`);
    console.log(`ISOLATED_TEST_APP=${artifactApp}`);
  } finally {
    process.removeListener('SIGINT', onSignal);
    process.removeListener('SIGTERM', onSignal);
    cleanup();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
