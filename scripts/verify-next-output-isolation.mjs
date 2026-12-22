import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PHASE_DEVELOPMENT_SERVER, PHASE_PRODUCTION_BUILD } from 'next/constants.js';
import { createRequire } from 'node:module';
import createNextConfig, {
  outputFileTracingExcludesForPlatform,
  webpackCacheForPlatform,
} from '../next.config.mjs';
import {
  nextBuildArguments,
  nextBuildEnvironment,
  recoverTraceNoise,
  restoreTraceNoise,
  sanitizeTurbopackStandalone,
  stageTraceNoise,
} from './next-build-low-memory.mjs';
import { serverExternalPackagesForPlatform } from '../next.config.mjs';

const previousPort = process.env.PORT;
process.env.PORT = '4310';
const devConfig = createNextConfig(PHASE_DEVELOPMENT_SERVER);
process.env.PORT = '4311';
const secondDevConfig = createNextConfig(PHASE_DEVELOPMENT_SERVER);
const productionConfig = createNextConfig(PHASE_PRODUCTION_BUILD);
const previousTurbopack = process.env.TURBOPACK;
process.env.TURBOPACK = '1';
const turbopackProductionConfig = createNextConfig(PHASE_PRODUCTION_BUILD);
if (previousTurbopack === undefined) delete process.env.TURBOPACK;
else process.env.TURBOPACK = previousTurbopack;
if (previousPort === undefined) delete process.env.PORT;
else process.env.PORT = previousPort;
const gitignore = await readFile(new URL('../.gitignore', import.meta.url), 'utf8');
const tsconfig = JSON.parse(await readFile(new URL('../tsconfig.json', import.meta.url), 'utf8'));
const packageJson = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const nextConfigSource = await readFile(new URL('../next.config.mjs', import.meta.url), 'utf8');
const debugIdInjectorSource = await readFile(new URL('./observability/inject-source-map-debug-ids.mjs', import.meta.url), 'utf8');
const require = createRequire(import.meta.url);
const { pruneTurbopackTraceFiles } = require('./next-turbopack-adapter.cjs');
const windowsHost = process.platform === 'win32';
const desktopHost = ['darwin', 'win32'].includes(process.platform);
const reportingConfigured = existsSync(new URL(`../products/${process.env.APP_PRODUCT_ID}/observability.json`, import.meta.url));
const expectedTurbopackSourceMaps = desktopHost && reportingConfigured ? true : undefined;

assert.equal(devConfig.distDir, '.next-dev/4310', 'next dev must use a per-port isolated output directory');
assert.equal(secondDevConfig.distDir, '.next-dev/4311', 'parallel dev ports must not share output');
assert.equal(productionConfig.distDir, '.next', 'production builds must retain the packaging output directory');
assert.equal(devConfig.typescript.tsconfigPath, 'tsconfig.next-dev-4310.json');
assert.equal(secondDevConfig.typescript.tsconfigPath, 'tsconfig.next-dev-4311.json');
assert.equal(productionConfig.typescript.tsconfigPath, 'tsconfig.json');
assert.equal(
  productionConfig.experimental?.preloadEntriesOnStart,
  false,
  'packaged desktop startup must not eagerly load every App Router entry',
);
assert.equal(
  turbopackProductionConfig.experimental?.preloadEntriesOnStart,
  false,
  'Turbopack packaged startup must preserve lazy App Router entry loading',
);
assert.equal(devConfig.experimental?.turbopackMemoryLimit, 4 * 1024 * 1024 * 1024,
  'development Turbopack must bound its long-lived task graph');
assert.equal(productionConfig.experimental?.turbopackMemoryLimit, undefined,
  'the development memory target must not alter production builds');
assert.deepEqual(
  webpackCacheForPlatform('win32', { type: 'filesystem' }),
  false,
  'Windows development must not write multi-gigabyte webpack cache packs',
);
assert.deepEqual(
  webpackCacheForPlatform('darwin', { type: 'filesystem' }),
  { type: 'filesystem' },
  'macOS development cache behavior must stay unchanged',
);
assert.equal(
  productionConfig.experimental?.webpackMemoryOptimizations,
  desktopHost ? true : undefined,
  'desktop production builds must enable Next webpack memory optimization',
);
assert.equal(
  productionConfig.experimental?.webpackBuildWorker,
  desktopHost ? true : undefined,
  'desktop production builds must isolate webpack compilers in the Next build worker',
);
assert.equal(
  productionConfig.experimental?.serverMinification,
  windowsHost ? false : undefined,
  'only Windows desktop server builds may disable whole-program minification',
);
assert.equal(
  turbopackProductionConfig.productionBrowserSourceMaps,
  expectedTurbopackSourceMaps,
  'desktop Turbopack builds must retain private browser maps',
);
assert.equal(
  turbopackProductionConfig.experimental?.serverSourceMaps,
  expectedTurbopackSourceMaps,
  'desktop Turbopack builds must retain private server maps',
);
assert.equal(
  turbopackProductionConfig.experimental?.turbopackSourceMaps,
  expectedTurbopackSourceMaps,
  'desktop Turbopack builds must enable Turbopack source maps',
);
assert(
  turbopackProductionConfig.turbopack?.rules?.['#cortex-observed-route'],
  'Turbopack must apply the API-route observability loader',
);
assert(
  turbopackProductionConfig.turbopack?.rules?.['*.svg'],
  'Turbopack must preserve SVG component imports through SVGR',
);
if (desktopHost) {
  assert.match(
    turbopackProductionConfig.experimental?.adapterPath || '',
    /next-turbopack-adapter\.cjs$/,
    'desktop Turbopack standalone builds must prune trace manifests before copying them',
  );
} else {
  assert.match(
    nextConfigSource,
    /adapterPath:[\s\S]*next-turbopack-adapter\.cjs/,
    'the Windows Turbopack adapter must remain configured without changing macOS',
  );
}
assert.equal(
  turbopackProductionConfig.turbopack?.resolveAlias?.['node:inspector'],
  'inspector',
  'Turbopack must avoid a Windows-invalid colon in the dynamic inspector chunk name',
);
assert.equal(
  turbopackProductionConfig.turbopack?.resolveAlias?.['node:fs/promises'],
  'fs/promises',
  'Turbopack must strip node: from dynamic builtin chunk names on Windows',
);
for (const runtimePackage of [
  '@sentry/core',
  '@sentry/server-utils',
  '@sentry/opentelemetry',
  '@sentry/node-core',
  '@sentry/node',
  '@opentelemetry/api',
]) {
  assert(
    serverExternalPackagesForPlatform('win32').includes(runtimePackage),
    `${runtimePackage} must stay external to the Windows webpack fallback server graph`,
  );
  assert(
    !serverExternalPackagesForPlatform('win32', true).includes(runtimePackage),
    `${runtimePackage} must stay bundled by the default Windows Turbopack graph`,
  );
  assert(
    !serverExternalPackagesForPlatform('darwin').includes(runtimePackage),
    `${runtimePackage} must not change the existing macOS server bundle graph`,
  );
}
assert(
  outputFileTracingExcludesForPlatform('win32').includes('scripts/**'),
  'production builds must exclude scripts from per-route Next tracing',
);
assert(
  outputFileTracingExcludesForPlatform('win32').includes('addons/**'),
  'production builds must exclude addons from per-route Next tracing',
);
assert(
  outputFileTracingExcludesForPlatform('darwin', true).includes('scripts/**')
    && outputFileTracingExcludesForPlatform('darwin', true).includes('addons/**'),
  'macOS Turbopack tracing must exclude build-only trees copied by reviewed policies',
);
assert(
  !outputFileTracingExcludesForPlatform('darwin', false).includes('scripts/**')
    && !outputFileTracingExcludesForPlatform('darwin', false).includes('addons/**'),
  'the explicit macOS webpack fallback must keep its existing trace policy',
);
assert.match(
  nextConfigSource,
  /config\.cache = webpackCacheForPlatform\(process\.platform, config\.cache\);/,
  'Windows development and release builds must not retain or serialize the multi-gigabyte webpack cache graph',
);
assert.match(
  nextConfigSource,
  /process\.platform === 'darwin' && process\.env\.TURBOPACK === '1'/,
  'macOS Turbopack must use post-build Sentry Debug-ID injection',
);
assert.doesNotMatch(
  nextConfigSource,
  /maxMemoryGenerations/,
  'macOS webpack cache generation behavior must remain unchanged',
);
assert.match(
  nextConfigSource,
  /process\.platform === 'win32'[\s\S]*isServer \? 'nosources-cheap-module-source-map' : 'hidden-nosources-cheap-module-source-map'/,
  'production builds must retain private file/line mappings without embedded source or column pressure',
);
assert.match(
  nextConfigSource,
  /isServer \? 'source-map' : 'hidden-source-map'/,
  'non-Windows production source-map behavior must remain unchanged',
);
assert.equal(
  nextBuildEnvironment('win32', {}).NEXT_WEBPACK_PARALLELISM,
  '32',
  'Windows builds must default to bounded webpack parallelism',
);
assert.equal(
  nextBuildEnvironment('win32', { NEXT_WEBPACK_PARALLELISM: '16' }).NEXT_WEBPACK_PARALLELISM,
  '16',
  'Windows builds must preserve an explicit webpack parallelism override',
);
assert.equal(
  nextBuildEnvironment('darwin', {}).NEXT_WEBPACK_PARALLELISM,
  undefined,
  'non-Windows builds must keep Next webpack parallelism unchanged',
);
assert.equal(
  nextBuildEnvironment('darwin', { __NEXT_PRIVATE_STANDALONE_CONFIG: '{}', KEEP_ME: 'yes' }).__NEXT_PRIVATE_STANDALONE_CONFIG,
  undefined,
  'packaged Next runtime config must never replace the source build config',
);
assert.equal(
  nextBuildEnvironment('darwin', { TURBOPACK: '1', IS_TURBOPACK_TEST: '1' }, ['--webpack']).TURBOPACK,
  undefined,
  'Webpack fallback must drop an inherited Turbopack selector',
);
assert.equal(
  nextBuildEnvironment('darwin', { TURBOPACK: '1', IS_TURBOPACK_TEST: '1' }, ['--webpack']).IS_TURBOPACK_TEST,
  undefined,
  'Webpack fallback must drop inherited Turbopack test mode',
);
assert.deepEqual(
  nextBuildArguments('win32', []),
  ['--turbopack'],
  'Windows production builds must default to Turbopack',
);
assert.deepEqual(
  nextBuildArguments('win32', ['--webpack']),
  [],
  'the wrapper must consume the explicit Windows webpack fallback flag before invoking Next 15',
);
assert.deepEqual(
  nextBuildArguments('darwin', []),
  ['--turbopack'],
  'macOS production builds must default to Turbopack',
);
assert.deepEqual(
  nextBuildArguments('darwin', ['--webpack']),
  [],
  'the wrapper must consume the explicit macOS webpack fallback flag before invoking Next 15',
);
assert.deepEqual(
  nextBuildArguments('darwin', ['--webpack', '--debug']),
  ['--debug'],
  'the webpack fallback must preserve unrelated Next arguments',
);
assert.notEqual(devConfig.distDir, productionConfig.distDir, 'development and production output directories must differ');
assert.notEqual(devConfig.distDir, secondDevConfig.distDir, 'parallel development output directories must differ');
assert.match(gitignore, /^\/\.next-dev\/$/m, 'the development output directory must be ignored by Git');
assert.match(gitignore, /^tsconfig\.next-dev-\*\.json$/m, 'derived per-port tsconfigs must be ignored by Git');
assert.equal(new Set(tsconfig.include).size, tsconfig.include.length, 'repository tsconfig include paths must be unique');
assert.match(
  packageJson.scripts['build:standalone'],
  /node scripts\/next-build-low-memory\.mjs && node scripts\/observability\/inject-source-map-debug-ids\.mjs/,
  'standalone builds must keep trace-only runtime state outside Next file tracing',
);
assert.match(
  debugIdInjectorSource,
  /if \(!standaloneId && !originalId\) continue;/,
  'Debug-ID parity must allow files that have no source map on either side',
);
assert.deepEqual(
  [...tsconfig.include].sort(),
  ['next-env.d.ts', '**/*.ts', '**/*.tsx', '.next/types/**/*.ts'].sort(),
  'generated dev type paths must not rewrite the repository tsconfig',
);

const fixtureParent = await mkdtemp(join(tmpdir(), 'cortex-next-build-'));
const fixtureRoot = join(fixtureParent, 'checkout');
await mkdir(join(fixtureRoot, '.next-dev', '3000'), { recursive: true });
await mkdir(join(fixtureRoot, '.cortex-run', 'rea-verify.fixture'), { recursive: true });
await mkdir(join(fixtureRoot, '.cortex-run', 'keep'), { recursive: true });
await mkdir(join(fixtureRoot, 'core', 'target'), { recursive: true });
await mkdir(join(fixtureRoot, 'scripts', 'computer-mcp', '.venv', 'bin'), { recursive: true });
await writeFile(join(fixtureRoot, 'scripts', 'computer-mcp', '.venv', 'bin', 'python'), 'fixture');
await writeFile(join(fixtureRoot, '.next-dev', '3000', 'cache'), 'fixture');
const stash = stageTraceNoise(fixtureRoot, fixtureParent);
assert(stash, 'fixture must create a trace stash');
assert.equal(existsSync(join(fixtureRoot, '.next-dev')), false);
assert.equal(existsSync(join(fixtureRoot, '.cortex-run', 'rea-verify.fixture')), false);
assert.equal(existsSync(join(fixtureRoot, '.cortex-run', 'keep')), true, 'owned runtime state must remain in place');
assert.equal(existsSync(join(fixtureRoot, 'core', 'target')), false);
assert.equal(existsSync(join(fixtureRoot, 'scripts', 'computer-mcp', '.venv')), false);
restoreTraceNoise(stash, fixtureRoot);
assert.equal(existsSync(join(fixtureRoot, '.next-dev', '3000', 'cache')), true);
assert.equal(existsSync(join(fixtureRoot, '.cortex-run', 'rea-verify.fixture')), true);
assert.equal(existsSync(join(fixtureRoot, 'core', 'target')), true);
assert.equal(existsSync(join(fixtureRoot, 'scripts', 'computer-mcp', '.venv', 'bin', 'python')), true);
// A tracked path that git recreates mid-build restores cleanly when identical,
// and still refuses to overwrite a recreation that differs.
const recreatedStash = stageTraceNoise(fixtureRoot, fixtureParent);
await mkdir(join(fixtureRoot, 'core', 'target'), { recursive: true });
restoreTraceNoise(recreatedStash, fixtureRoot);
assert.equal(existsSync(recreatedStash), false, 'identical recreations must not leave a stale stash');
assert.equal(existsSync(join(fixtureRoot, 'core', 'target')), true);
const divergentStash = stageTraceNoise(fixtureRoot, fixtureParent);
await mkdir(join(fixtureRoot, '.next-dev', '3000'), { recursive: true });
await writeFile(join(fixtureRoot, '.next-dev', '3000', 'cache'), 'changed');
const [preservedDev] = restoreTraceNoise(divergentStash, fixtureRoot);
assert.equal(await readFile(join(fixtureRoot, '.next-dev', '3000', 'cache'), 'utf8'), 'changed');
assert.equal(await readFile(join(preservedDev, '3000', 'cache'), 'utf8'), 'fixture');
assert.equal(existsSync(divergentStash), false, 'dev collisions must not block the next build');
// Interrupted-build recovery must follow the same non-destructive policy.
const interruptedStash = stageTraceNoise(fixtureRoot, fixtureParent);
const interruptedManifest = JSON.parse(await readFile(join(interruptedStash, 'manifest.json'), 'utf8'));
interruptedManifest.pid = -1;
await writeFile(join(interruptedStash, 'manifest.json'), JSON.stringify(interruptedManifest));
await mkdir(join(fixtureRoot, '.next-dev', '3001'), { recursive: true });
await writeFile(join(fixtureRoot, '.next-dev', '3001', 'cache'), 'active');
recoverTraceNoise(fixtureRoot, fixtureParent);
recoverTraceNoise(fixtureRoot, fixtureParent);
assert.equal(existsSync(interruptedStash), false);
assert.equal(await readFile(join(fixtureRoot, '.next-dev', '3001', 'cache'), 'utf8'), 'active');
// Other trace paths still refuse to overwrite divergent data.
const conflictingStash = stageTraceNoise(fixtureRoot, fixtureParent);
await mkdir(join(fixtureRoot, 'core', 'target'), { recursive: true });
await writeFile(join(fixtureRoot, 'core', 'target', 'new'), 'keep');
assert.throws(() => restoreTraceNoise(conflictingStash, fixtureRoot), /paths were recreated: core\/target/);
assert.equal(existsSync(conflictingStash), true);
assert.equal(await readFile(join(fixtureRoot, 'core', 'target', 'new'), 'utf8'), 'keep');
await rm(fixtureParent, { recursive: true, force: true });

const traceFixtureParent = await mkdtemp(join(tmpdir(), 'cortex-turbopack-trace-'));
const traceFixtureRoot = join(traceFixtureParent, 'checkout');
const traceFixtureServer = join(traceFixtureRoot, '.next', 'server', 'app', 'api', 'fixture');
await mkdir(traceFixtureServer, { recursive: true });
await mkdir(join(traceFixtureRoot, 'node_modules', 'kept'), { recursive: true });
await mkdir(join(traceFixtureRoot, '.next', 'cache', 'webpack'), { recursive: true });
await mkdir(join(traceFixtureRoot, 'scripts'), { recursive: true });
await mkdir(join(traceFixtureRoot, '.cortex-run'), { recursive: true });
await writeFile(join(traceFixtureRoot, 'node_modules', 'kept', 'index.js'), 'module.exports = true;');
await writeFile(join(traceFixtureRoot, '.next', 'cache', 'webpack', '0.pack'), 'build-cache');
await writeFile(join(traceFixtureRoot, 'scripts', 'secret.mjs'), 'export default true;');
await writeFile(join(traceFixtureRoot, '.cortex-run', 'secret.json'), '{}');
await writeFile(join(traceFixtureRoot, 'unreviewed.zip'), 'fixture');
const traceFixtureManifest = join(traceFixtureServer, 'route.js.nft.json');
await writeFile(traceFixtureManifest, JSON.stringify({
  version: 1,
  files: [
    '../../../../../node_modules/kept/index.js',
    '../../../../../.next/cache/webpack/0.pack',
    '../../../../../scripts/secret.mjs',
    '../../../../../.cortex-run/secret.json',
    '../../../../../unreviewed.zip',
  ],
}));
const pruned = pruneTurbopackTraceFiles({ root: traceFixtureRoot, distDir: join(traceFixtureRoot, '.next') });
assert.deepEqual(pruned, { manifestCount: 1, keptCount: 1, removedCount: 4 });
assert.deepEqual(
  JSON.parse(await readFile(traceFixtureManifest, 'utf8')).files,
  ['../../../../../node_modules/kept/index.js'],
  'Turbopack trace pruning must retain runtime dependencies and reject copied source/state/unreviewed roots',
);
await rm(traceFixtureParent, { recursive: true, force: true });

const standaloneFixtureParent = await mkdtemp(join(tmpdir(), 'cortex-turbopack-standalone-'));
const standaloneFixtureRoot = join(standaloneFixtureParent, 'standalone');
await mkdir(join(standaloneFixtureRoot, '.claude', 'skills'), { recursive: true });
await mkdir(join(standaloneFixtureRoot, '.next'), { recursive: true });
await mkdir(join(standaloneFixtureRoot, '.next', 'cache', 'webpack'), { recursive: true });
await mkdir(join(standaloneFixtureRoot, 'node_modules'), { recursive: true });
await writeFile(join(standaloneFixtureRoot, '.env'), 'SECRET=fixture');
await writeFile(join(standaloneFixtureRoot, '.next', 'cache', 'webpack', '0.pack'), 'build-cache');
await writeFile(join(standaloneFixtureRoot, '.claude', 'skills', 'private.md'), 'fixture');
await writeFile(join(standaloneFixtureRoot, 'package.json'), '{}');
await writeFile(join(standaloneFixtureRoot, 'server.js'), '');
assert.deepEqual(
  sanitizeTurbopackStandalone('darwin', ['--turbopack'], standaloneFixtureRoot),
  ['.claude/skills', '.env', '.next/cache'],
  'macOS Turbopack builds must remove machine-local state before post-processing',
);
await mkdir(join(standaloneFixtureRoot, '.claude', 'skills'), { recursive: true });
await mkdir(join(standaloneFixtureRoot, '.next', 'cache', 'webpack'), { recursive: true });
await writeFile(join(standaloneFixtureRoot, '.env'), 'SECRET=fixture');
await writeFile(join(standaloneFixtureRoot, '.next', 'cache', 'webpack', '0.pack'), 'build-cache');
assert.deepEqual(
  sanitizeTurbopackStandalone('win32', ['--turbopack'], standaloneFixtureRoot),
  ['.claude/skills', '.env', '.next/cache'],
  'Windows Turbopack builds must remove machine-local state before post-processing',
);
await rm(standaloneFixtureParent, { recursive: true, force: true });

console.log('Next development/production output isolation verification passed.');
