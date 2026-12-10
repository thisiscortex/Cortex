import { randomUUID } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';

const SCRIPT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const {
  assertNoForbiddenStandaloneState,
  removeForbiddenStandaloneState,
} = require('../electron/standalone-state-policy.js');
const { cleanNextEnvironment } = require('./next-clean-env.cjs');
const MANIFEST = 'manifest.json';
const FIXED_TRACE_NOISE = Object.freeze([
  '.next-dev',
  '.archmap',
  '.gitnexus',
  '.codegraph',
  'scripts/computer-mcp/.venv',
  'core/target',
  'addons/w3i-hedge-fund',
]);

function safeRelativePath(value) {
  return typeof value === 'string'
    && value.length > 0
    && !value.includes('\0')
    && !value.startsWith('/')
    && !/^[a-z]:[\\/]/i.test(value)
    && value !== '..'
    && !value.startsWith('../')
    && !value.startsWith('..\\');
}

function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === 'EPERM';
  }
}

export function traceNoisePaths(root) {
  const candidates = [...FIXED_TRACE_NOISE];
  const runRoot = join(root, '.cortex-run');
  if (existsSync(runRoot) && lstatSync(runRoot).isDirectory()) {
    for (const entry of readdirSync(runRoot, { withFileTypes: true })) {
      if (entry.isDirectory() && entry.name.startsWith('rea-')) {
        candidates.push(`.cortex-run/${entry.name}`);
      }
    }
  }
  return candidates.filter((entry) => existsSync(join(root, entry)));
}

function readManifest(stash) {
  const parsed = JSON.parse(readFileSync(join(stash, MANIFEST), 'utf8'));
  if (parsed?.schemaVersion !== 1 || !Array.isArray(parsed.items)) {
    throw new Error(`Invalid Next trace stash manifest: ${stash}`);
  }
  return parsed;
}

function sameTree(left, right) {
  const leftStat = lstatSync(left);
  const rightStat = lstatSync(right);
  if (leftStat.isDirectory() !== rightStat.isDirectory()) return false;
  if (!leftStat.isDirectory()) {
    return leftStat.isFile() && rightStat.isFile()
      && leftStat.size === rightStat.size
      && readFileSync(left).equals(readFileSync(right));
  }
  const leftNames = readdirSync(left).sort();
  const rightNames = readdirSync(right).sort();
  return leftNames.length === rightNames.length
    && leftNames.every((name, index) => name === rightNames[index] && sameTree(join(left, name), join(right, name)));
}

export function restoreTraceNoise(stash, expectedRoot) {
  const manifest = readManifest(stash);
  const root = resolve(expectedRoot);
  if (resolve(manifest.root) !== root) {
    throw new Error(`Next trace stash belongs to a different checkout: ${stash}`);
  }

  const conflicts = [];
  const preserved = [];
  for (const item of [...manifest.items].reverse()) {
    if (!safeRelativePath(item.relative) || !safeRelativePath(item.slot)) {
      throw new Error(`Unsafe path in Next trace stash: ${stash}`);
    }
    const source = join(stash, item.slot);
    if (!existsSync(source)) continue;
    const target = join(root, item.relative);
    if (existsSync(target)) {
      // A live dev server can recreate its output while Next builds. Keep that
      // active tree in place and retain the old output outside the checkout.
      // Never merge or delete files underneath the running dev server.
      if (item.relative === '.next-dev'
        && lstatSync(source).isDirectory() && lstatSync(target).isDirectory()) {
        const backup = join(dirname(stash), `.${basename(root)}.next-dev-preserved-${randomUUID()}`);
        renameSync(source, backup);
        preserved.push(backup);
        console.warn(`Development output was recreated during the build; kept active .next-dev and preserved previous output at ${backup}`);
        continue;
      }
      // Tracked paths (addons/w3i-hedge-fund) come back on any git checkout
      // during a build. An identical recreation loses nothing, so drop the copy.
      // The computer-mcp venv is disposable: the app or a build step can rebuild
      // it mid-build. Keep the live one and drop the stashed copy.
      if (item.relative === 'scripts/computer-mcp/.venv' || sameTree(source, target)) {
        rmSync(source, { recursive: true, force: true });
        continue;
      }
      conflicts.push(item.relative);
      continue;
    }
    mkdirSync(dirname(target), { recursive: true });
    renameSync(source, target);
  }

  if (conflicts.length > 0) {
    throw new Error(`Cannot restore Next trace stash because paths were recreated: ${conflicts.join(', ')}. Preserved at ${stash}`);
  }
  rmSync(stash, { recursive: true, force: true });
  return preserved;
}

export function recoverTraceNoise(root, stashParent = dirname(root)) {
  const prefix = `.${basename(root)}.next-trace-stash-`;
  for (const entry of readdirSync(stashParent, { withFileTypes: true })) {
    if (!entry.isDirectory() || !entry.name.startsWith(prefix)) continue;
    const stash = join(stashParent, entry.name);
    const manifest = readManifest(stash);
    if (isProcessAlive(manifest.pid)) {
      throw new Error(`Another Next build is still using trace stash ${stash}`);
    }
    restoreTraceNoise(stash, root);
    console.log(`Restored stale Next trace stash: ${stash}`);
  }
}

export function stageTraceNoise(root, stashParent = dirname(root)) {
  const absoluteRoot = resolve(root);
  const paths = traceNoisePaths(absoluteRoot);
  if (paths.length === 0) return null;

  const stash = join(stashParent, `.${basename(absoluteRoot)}.next-trace-stash-${process.pid}-${randomUUID()}`);
  mkdirSync(stash, { mode: 0o700 });
  const items = paths.map((entry, index) => ({ relative: entry, slot: `items/${index}` }));
  writeFileSync(join(stash, MANIFEST), `${JSON.stringify({
    schemaVersion: 1,
    root: absoluteRoot,
    pid: process.pid,
    createdAt: new Date().toISOString(),
    items,
  }, null, 2)}\n`, { mode: 0o600 });

  try {
    for (const item of items) {
      const source = join(absoluteRoot, item.relative);
      const target = join(stash, item.slot);
      mkdirSync(dirname(target), { recursive: true });
      renameSync(source, target);
    }
  } catch (error) {
    restoreTraceNoise(stash, absoluteRoot);
    throw error;
  }
  return stash;
}

export function nextBuildEnvironment(platform = process.platform, source = process.env, args = process.argv.slice(2)) {
  const env = cleanNextEnvironment(source, 'build');
  if (args.includes('--webpack')) {
    delete env.TURBOPACK;
    delete env.IS_TURBOPACK_TEST;
  }
  if (platform === 'win32' && env.NEXT_WEBPACK_PARALLELISM === undefined) {
    env.NEXT_WEBPACK_PARALLELISM = '32';
  }
  return env;
}

export function nextBuildArguments(platform = process.platform, args = process.argv.slice(2)) {
  const webpackFallback = args.includes('--webpack');
  const forwarded = args.filter((argument) => argument !== '--webpack');
  if (webpackFallback) return forwarded;
  const requestedBundler = args.some((argument) => (
    argument === '--turbopack'
    || argument === '--turbo'
  ));
  return (platform === 'win32' || platform === 'darwin') && !requestedBundler
    ? ['--turbopack', ...forwarded]
    : forwarded;
}

export function sanitizeTurbopackStandalone(
  platform = process.platform,
  args = process.argv.slice(2),
  standaloneRoot = join(SCRIPT_ROOT, '.next', 'standalone'),
) {
  if (!['darwin', 'win32'].includes(platform)
    || !args.some((argument) => argument === '--turbopack' || argument === '--turbo')) {
    return [];
  }
  const removed = removeForbiddenStandaloneState(standaloneRoot);
  assertNoForbiddenStandaloneState(standaloneRoot);
  return removed;
}

function main() {
  recoverTraceNoise(SCRIPT_ROOT);
  const stash = stageTraceNoise(SCRIPT_ROOT);
  if (stash) console.log('Temporarily stashed trace-only build state outside the checkout.');

  let result;
  let buildError;
  const buildArguments = nextBuildArguments();
  try {
    const nextBin = fileURLToPath(import.meta.resolve('next/dist/bin/next'));
    result = spawnSync(process.execPath, [nextBin, 'build', ...buildArguments], {
      cwd: SCRIPT_ROOT,
      env: nextBuildEnvironment(process.platform, process.env, process.argv.slice(2)),
      stdio: 'inherit',
    });
    if (result.error) buildError = result.error;
    if (!buildError && result.status === 0) {
      const removed = sanitizeTurbopackStandalone(process.platform, buildArguments);
      if (removed.length > 0) {
        console.log(`Removed ${removed.length} machine-local entries from the Turbopack standalone output.`);
      }
    }
  } catch (error) {
    buildError = error;
  } finally {
    if (stash) restoreTraceNoise(stash, SCRIPT_ROOT);
  }

  if (buildError) throw buildError;
  if (result.signal) {
    console.error(`Next build terminated by ${result.signal}.`);
    process.exitCode = 1;
  } else {
    process.exitCode = result.status ?? 1;
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) main();
