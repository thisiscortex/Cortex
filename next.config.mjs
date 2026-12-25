import { fileURLToPath } from 'url';
import { existsSync, writeFileSync } from 'fs';
import { builtinModules, createRequire } from 'module';
import { dirname, join } from 'path';
import { PHASE_DEVELOPMENT_SERVER } from 'next/constants.js';
import createNextIntlPlugin from 'next-intl/plugin';
import { withSentryConfig } from '@sentry/nextjs/config';

const __dirname = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const { UNBOUNDED_ROOT_ASSET_GLOB, constrainNextAssetTracing } = require('./electron/next-tracing-policy.js');
// Bun copies file dependencies into node_modules. Resolve the workspace
// sources in both bundlers so TypeScript, @/ imports and CSS modules work.
const chatMarkdownAliases = {
  '@cortex/chat-markdown': './packages/chat-markdown/src/index.ts',
  '@cortex/chat-markdown/styles.css': './packages/chat-markdown/src/styles.ts',
  '@cortex/chat-markdown/styles': './packages/chat-markdown/src/styles.ts',
  '@cortex/chat-markdown/highlight': './packages/chat-markdown/src/highlightCode.ts',
};
const turbopackBuiltinAliases = Object.fromEntries(
  builtinModules
    .filter((name) => !name.startsWith('_') && !name.startsWith('node:'))
    .map((name) => [`node:${name}`, name]),
);
const {
  BASE_NEXT_OUTPUT_FILE_TRACING_EXCLUDES,
  NEXT_OUTPUT_FILE_TRACING_EXCLUDES,
  STANDALONE_OUTPUT_FILE_TRACING_EXCLUDES,
} = require('./scripts/next-output-file-tracing-policy.cjs');
const { applyProductEnvironment, resolveProductProfile } = require('./electron/product-profile.js');
const { readConfig: readReportingConfig } = require('./electron/observability/config.js');

const activeProductProfile = resolveProductProfile({
  cwd: __dirname,
  configuredIdentity: require('./package.json').build,
});
applyProductEnvironment(activeProductProfile);
const reportingConfig = readReportingConfig({ productId: activeProductProfile.id, root: __dirname });
const DEV_TURBOPACK_MEMORY_LIMIT = 4 * 1024 * 1024 * 1024;
const WINDOWS_SENTRY_SERVER_EXTERNALS = Object.freeze([
  '@sentry/core',
  '@sentry/server-utils',
  '@sentry/opentelemetry',
  '@sentry/node-core',
  '@sentry/node',
  '@opentelemetry/api',
]);

export function serverExternalPackagesForPlatform(platform = process.platform, turbopackBuild = false) {
  // NOTE (measured 2026-11-20, buildopt/01-results.md): externalizing
  // node-pty/playwright-core/qrcode/cron-parser/ethers/solana was reverted.
  // The traced full-package copies (all node-pty prebuilds, all of
  // playwright-core) cost MORE standalone size (+73M) than the per-route
  // duplication they removed, with zero build-time gain. Worse, webpack emits
  // ethers/solana as async import() which file tracing misses, so packaged
  // apps would crash on the sweet-wallet routes. Keep this list minimal;
  // re-propose only with per-build trace verification.
  return [
    'tar',
    'ws',
    // Rewriting QuickJS's inline WASM bytes as a template literal produces
    // illegal octal escapes in the Accountant server chunks, with Turbopack
    // and with webpack minification alike.
    '@jitl/quickjs-singlefile-cjs-release-sync',
    ...(platform === 'win32' && !turbopackBuild ? WINDOWS_SENTRY_SERVER_EXTERNALS : []),
  ];
}

export function outputFileTracingExcludesForPlatform(platform = process.platform, turbopackBuild = false) {
  return platform === 'win32' || turbopackBuild
    ? NEXT_OUTPUT_FILE_TRACING_EXCLUDES
    : BASE_NEXT_OUTPUT_FILE_TRACING_EXCLUDES;
}

export function webpackCacheForPlatform(platform = process.platform, currentCache) {
  return platform === 'win32' ? false : currentCache;
}

function developmentPaths() {
  const rawPort = process.env.PORT?.trim() || '3000';
  const port = /^\d{1,5}$/.test(rawPort) ? rawPort : 'default';
  const distDir = `.next-dev/${port}`;
  const tsconfigPath = `tsconfig.next-dev-${port}.json`;
  const absoluteTsconfigPath = join(__dirname, tsconfigPath);
  if (!existsSync(absoluteTsconfigPath)) {
    writeFileSync(absoluteTsconfigPath, '{\n  "extends": "./tsconfig.json"\n}\n');
  }
  return { distDir, tsconfigPath };
}

/** @type {import('next').NextConfig} */
const createNextConfig = (phase) => {
  const devPaths = phase === PHASE_DEVELOPMENT_SERVER ? developmentPaths() : null;
  const windowsProductionBuild = !devPaths && process.platform === 'win32';
  const desktopProductionBuild = !devPaths && ['darwin', 'win32'].includes(process.platform);
  const turbopackBuild = desktopProductionBuild && process.env.TURBOPACK === '1';
  return {
    reactStrictMode: true,
    env: {
      NEXT_PUBLIC_APP_PRODUCT_ID: activeProductProfile.id,
    },
    // `next dev` and `next build` must not share an output tree. A production
    // build replaces route files under `.next`; doing that while Electron
    // development is running otherwise leaves the live server returning ENOENT
    // for every route until it is restarted. Include the selected port so
    // parallel web/Electron dev servers cannot overwrite one another either.
    distDir: devPaths?.distDir ?? '.next',
    // Next requires its generated App Router type path to appear literally in a
    // tsconfig include list. Give each dev server an ignored root-level derived
    // config so choosing a custom port never rewrites the canonical tsconfig and
    // inherited `@/` paths retain the project root as their resolution base.
    typescript: {
      tsconfigPath: devPaths?.tsconfigPath ?? 'tsconfig.json',
    },
    // Produce a self-contained server (.next/standalone/server.js) that Electron
    // can spawn in production without the full node_modules tree.
    output: 'standalone',
    // Turbopack does not read the webpack devtool override below. Keep private
    // production browser/server maps enabled for desktop release builds so
    // the shared post-build Debug-ID injector and uploader retain parity.
    productionBrowserSourceMaps: turbopackBuild && reportingConfig.configured
      ? true
      : undefined,
    // This application has a large server/client graph and release builds also
    // carry hidden source maps. Next's lower-memory representation avoids
    // retaining duplicate strings and purges the shared input filesystem after
    // compilation; output bytes and tracing policy are unchanged.
    experimental: {
      // A packaged desktop app serves one local renderer and has hundreds of
      // App Router API entries. Next's production default eagerly requires
      // every entry on startup, which turns cold Windows launches into tens of
      // seconds of module evaluation and antivirus I/O. Keep routes lazy; the
      // requested page/route is still loaded normally on first use.
      preloadEntriesOnStart: false,
      // Bound the long-lived dev task graph; without this, the full desktop UI
      // can retain more than 14 GiB after its background routes have compiled.
      turbopackMemoryLimit: devPaths ? DEV_TURBOPACK_MEMORY_LIMIT : undefined,
      // The custom webpack hook disables Next's automatic build-worker choice.
      // Opt back in explicitly so server, edge and client compilers do not
      // accumulate their retained graphs in one 10 GiB process.
      webpackBuildWorker: desktopProductionBuild ? true : undefined,
      webpackMemoryOptimizations: desktopProductionBuild ? true : undefined,
      // The server runs from the desktop archive. Avoid whole-program server
      // minification so webpack does not retain another complete transformed
      // graph alongside the private source maps during release builds.
      // (Tried extending the win32-only `false` to desktop on 2026-11-20:
      // no 4GB effect, so reverted to keep minified server output.)
      serverMinification: windowsProductionBuild ? false : undefined,
      serverSourceMaps: turbopackBuild && reportingConfig.configured
        ? true
        : undefined,
      turbopackSourceMaps: turbopackBuild && reportingConfig.configured
        ? true
        : undefined,
      adapterPath: turbopackBuild
        ? join(__dirname, 'scripts/next-turbopack-adapter.cjs')
        : undefined,
    },
    turbopack: {
      resolveAlias: {
        ...turbopackBuiltinAliases,
        ...chatMarkdownAliases,
      },
      conditions: {
        '#cortex-observed-route': {
          path: /app[\\/]api[\\/].*[\\/]route\.ts$/,
        },
      },
      rules: {
        '#cortex-observed-route': {
          loaders: [join(__dirname, 'scripts/observability/route-loader.cjs')],
        },
        '*.svg': {
          loaders: [{ loader: '@svgr/webpack', options: { svgo: false } }],
          as: '*.js',
        },
      },
    },
    // The App Store eval extraction worker resolves tar at runtime. Voice assets
    // are plain files served from standalone/voice-assets instead.
    // ws (Codex daemon socket, lib/codex-remote-control) optionally requires
    // native bufferutil/utf-8-validate, which webpack must not try to bundle.
    // The Windows webpack fallback keeps Sentry's Node/OpenTelemetry runtime
    // graph out of every App Router server entry. Default Turbopack and macOS
    // keep their existing package graph; @sentry/nextjs stays bundled.
    serverExternalPackages: serverExternalPackagesForPlatform(process.platform, turbopackBuild),
    // Pin file-tracing to this project; a stray lockfile higher up the tree would
    // otherwise be picked as the workspace root.
    outputFileTracingRoot: __dirname,
    // Keep build outputs and the Electron toolchain out of the standalone trace.
    // Otherwise the tracer follows the node_modules copy inside a previous
    // dist-electron/ build and nests it into the next build (recursively).
    outputFileTracingExcludes: {
      '*': [...new Set([
        UNBOUNDED_ROOT_ASSET_GLOB,
        ...outputFileTracingExcludesForPlatform(process.platform, turbopackBuild),
        ...STANDALONE_OUTPUT_FILE_TRACING_EXCLUDES,
      ])],
    },
    // Next 15 loads this cache implementation by a relative runtime require.
    // It is not always discovered from a route trace, leaving a packaged
    // standalone server able to start Electron but unable to bind its HTTP
    // port. Keep the complete runtime implementation in the standalone tree.
    outputFileTracingIncludes: {
      '/*': [
        'node_modules/next/dist/server/lib/incremental-cache/memory-cache.external.js',
      ],
    },
    // Let `.svg` files be imported as React components via SVGR. The mark is
    // inlined into the JS bundle, so it works in the Electron standalone server
    // with no runtime asset loading. `issuer` scopes this to imports from JS/TS
    // so other SVG handling is untouched. svgo is left off to preserve each
    // file's hand-tuned paths and `currentColor` fills.
    webpack(config, context) {
      const { dev, isServer } = context;
      for (const [specifier, source] of Object.entries(chatMarkdownAliases)) {
        config.resolve.alias[specifier + '$'] = join(__dirname, source);
      }
      // CORTEX_SKIP_SOURCEMAPS=1 skips map generation entirely for fast
      // local iteration builds. NEVER use for a shippable build: releases
      // need the exact-build maps. (Deliberately separate from
      // CORTEX_RELEASE_SKIP_SENTRY, which only skips the upload step and
      // must keep generating maps.)
      const skipSentryMaps = process.env.CORTEX_SKIP_SOURCEMAPS === '1';
      if (!dev && reportingConfig.configured && !skipSentryMaps) {
        // Windows retains private line-level maps without the much larger
        // column-accurate graph. Other platforms keep the existing maps.
        config.devtool = process.platform === 'win32'
          ? (isServer ? 'nosources-cheap-module-source-map' : 'hidden-nosources-cheap-module-source-map')
          : (isServer ? 'source-map' : 'hidden-source-map');
      }
      // Windows webpack cache packs can exceed the free-space headroom during
      // both long development sessions and one-shot release builds. Avoid
      // serializing that second graph on Windows. Other platforms keep their
      // existing on-disk cache and generation behavior unchanged.
      config.cache = webpackCacheForPlatform(process.platform, config.cache);
      config.module.rules.push({
        test: /app[\\/]api[\\/].*[\\/]route\.ts$/,
        enforce: 'pre',
        use: [{ loader: join(__dirname, 'scripts/observability/route-loader.cjs') }],
      });
      config.module.rules.push({
        test: /\.svg$/i,
        issuer: /\.[jt]sx?$/,
        use: [{ loader: '@svgr/webpack', options: { svgo: false } }],
      });
      return constrainNextAssetTracing(config, context);
    },
  };
};

const withNextIntl = createNextIntlPlugin();

export default (phase) => withSentryConfig(withNextIntl(createNextConfig(phase)), {
  org: process.env.SENTRY_ORG || reportingConfig.organization,
  project: process.env.SENTRY_PROJECT || reportingConfig.project,
  release: { name: reportingConfig.release },
  silent: true,
  telemetry: false,
  useRunAfterProductionCompileHook: false,
  sourcemaps: {
    disable: process.env.CORTEX_SKIP_SOURCEMAPS === '1' || process.platform === 'win32' || (process.platform === 'darwin' && process.env.TURBOPACK === '1')
      ? true
      : 'disable-upload',
    deleteSourcemapsAfterUpload: false,
  },
  webpack: {
    autoInstrumentAppDirectory: false,
    autoInstrumentServerFunctions: false,
    autoInstrumentMiddleware: false,
  },
});
