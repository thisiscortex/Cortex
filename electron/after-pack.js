// electron-builder strips `node_modules` from extraResources copies, which
// breaks the Next.js standalone server (it needs its bundled node_modules).
// Copy the whole standalone tree into the packaged app here instead. afterPack
// runs before code signing, so the copied files are included in the signature.
const path = require('path');
const {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  rmSync,
  writeFileSync,
} = require('fs');
const { resolveProductProfile } = require('./product-profile');
const { ensureNodePtySpawnHelpersExecutable } = require('./node-pty-assets');
const { removeStandaloneBuildTraces } = require('./standalone-build-traces');
const { removePackagedSourceMaps } = require('./observability/package-assets');
const {
  assertTargetArch,
  targetPackages,
  pruneNativeTree,
  assertNativePackages,
  normalizeMacStaticResourceModes,
} = require('./native-arch-policy');
const {
  assertNoForbiddenStandaloneState,
  isForbiddenStandaloneStatePath,
} = require('./standalone-state-policy');
const {
  assertPackagedW3iRuntimeAssets,
  createW3iRuntimePackagingPlan,
} = require('./w3i-hedge-fund-packaging');
const {
  copyCallAudioDoctorBeforeSigning,
  copyReleaseAssetsBeforeSigning,
} = require('./local-concierge-call-audio-assets');
const { thinPackagedIosSimulatorHelper } = require('./ios-simulator-assets');
const { assertPackagedGitReviewContract } = require('./git-review-packaged-contract');
const { prepareAppStoreNodeRuntime } = require('./appstore-node-runtime');
const { prepareAppStoreBunRuntime } = require('./appstore-bun-runtime');

exports.default = async function afterPack(context) {
  const { appOutDir, packager } = context;
  const productName = packager.appInfo.productFilename;

  const src = path.join(packager.projectDir, '.next', 'standalone');
  if (!existsSync(src)) {
    throw new Error(`Standalone build not found at ${src}. Run build:standalone first.`);
  }
  // Finder litter is dropped inside assertNoForbiddenStandaloneState, here and
  // on the packaged copy below: Finder can re-create it at any point.
  assertNoForbiddenStandaloneState(src);

  // macOS bundles under <Product>.app/Contents/Resources; other platforms put
  // resources directly under appOutDir/resources.
  const resourcesDir =
    packager.platform.name === 'mac'
      ? path.join(appOutDir, `${productName}.app`, 'Contents', 'Resources')
      : path.join(appOutDir, 'resources');
  const sourcePackage = require(path.join(packager.projectDir, 'package.json'));
  const productProfile = resolveProductProfile({
    explicitId: process.env.APP_PRODUCT_ID,
    cwd: packager.projectDir,
    configuredIdentity: sourcePackage.build,
  });
  mkdirSync(resourcesDir, { recursive: true });
  if (packager.platform.name === 'mac') {
    writeMacDisplayName(path.join(appOutDir, `${productName}.app`), productProfile.marketingName);
    const { buildNotificationPermission } = require('../scripts/build-notification-permission.cjs');
    buildNotificationPermission({
      output: path.join(resourcesDir, 'notification-permission.node'),
      arch: require('builder-util').Arch[context.arch],
    });
    require('../scripts/build-claude-desktop-bridge.cjs').buildClaudeDesktopBridge({
      output: path.join(resourcesDir, 'claude-desktop-bridge.node'),
      arch: require('builder-util').Arch[context.arch],
    });
    require('../scripts/build-mac-keyboard.cjs').buildMacKeyboard({
      output: path.join(resourcesDir, 'mac-keyboard.node'),
      arch: require('builder-util').Arch[context.arch],
    });
    require('../scripts/build-audio-switch.cjs').buildAudioSwitch({
      output: path.join(resourcesDir, 'cortex-audio-switch'),
      arch: require('builder-util').Arch[context.arch],
    });
    require('../scripts/build-audio-switch.cjs').buildBannerText({
      output: path.join(resourcesDir, 'cortex-banner-text'),
      arch: require('builder-util').Arch[context.arch],
    });
    require('../scripts/build-audio-switch.cjs').buildCallUiProbe({
      output: path.join(resourcesDir, 'cortex-call-ui-probe'),
      arch: require('builder-util').Arch[context.arch],
    });
    require('../scripts/build-pointer-context.cjs').buildPointerContext({
      output: path.join(resourcesDir, 'pointer-context.node'),
      arch: require('builder-util').Arch[context.arch],
    });
  }
  writeFileSync(
    path.join(resourcesDir, 'product-profile.json'),
    `${JSON.stringify(productProfile, null, 2)}\n`,
    { mode: 0o444 },
  );
  const targetArch = require('builder-util').Arch[context.arch];
  if (packager.platform.name === 'windows' && targetArch === 'x64') {
    require('../scripts/build-skyreverse-windows.cjs').buildWindowsSkyreverse(packager.projectDir, resourcesDir);
  }
  const appStoreNode = await prepareAppStoreNodeRuntime({
    projectDir: packager.projectDir,
    resourcesDir,
    platformName: packager.platform.name,
    arch: targetArch,
  });
  console.log(`afterPack: bundled App Store Node ${appStoreNode.manifest.version} for ${appStoreNode.manifest.target}`);
  const appStoreBun = await prepareAppStoreBunRuntime({
    projectDir: packager.projectDir,
    nodeRuntimeDir: appStoreNode.runtimeDir,
    platformName: packager.platform.name,
    arch: targetArch,
  });
  console.log(`afterPack: bundled App Store bun ${appStoreBun.manifest.version} for ${appStoreBun.manifest.target}`);

  // A production Call Audio package is an optional release input, never a
  // checkout/dev fallback. The release operator must pin its directory,
  // version, and signing Team ID in the electron-builder process. Validation
  // and copying happen before app signing, so the manifest and package become
  // immutable signed app resources. Normal builds intentionally omit them.
  const callAudioSourceDir = process.env.CORTEX_CALL_AUDIO_RELEASE_ASSET_DIR;
  if (callAudioSourceDir && (packager.platform.name !== 'mac' || require('builder-util').Arch[context.arch] === 'arm64')) {
    if (packager.platform.name !== 'mac') {
      throw new Error('Cortex Call Audio release assets may only be packaged for macOS.');
    }
    const packagedCallAudio = copyReleaseAssetsBeforeSigning({
      sourceDir: callAudioSourceDir,
      releaseVersion: process.env.CORTEX_CALL_AUDIO_RELEASE_VERSION,
      expectedTeamId: process.env.CORTEX_CALL_AUDIO_TEAM_ID,
      resourcesDir,
    });
    copyCallAudioDoctorBeforeSigning({
      doctorPath: path.join(
        packager.projectDir,
        'native',
        'macos-call-audio-doctor',
        'build',
        'cortex-call-audio-doctor',
      ),
      resourcesDir,
    });
    console.log(`afterPack: copied verified Cortex Call Audio ${packagedCallAudio.releaseVersion} release assets`);
  }

  const dest = path.join(resourcesDir, 'standalone');
  cpSync(src, dest, { recursive: true });
  if (packager.platform.name === 'mac') {
    const targetArch = require('builder-util').Arch[context.arch];
    const packagedSimulator = thinPackagedIosSimulatorHelper({
      standaloneDir: dest,
      targetArch,
    });
    console.log(`afterPack: thinned AXe ${packagedSimulator.axeVersion} to ${packagedSimulator.architecture}`);
  }
  assertNoForbiddenStandaloneState(dest);
  const packagedGitReview = assertPackagedGitReviewContract(path.join(dest, '.next'));
  assertPackagedCallAssistantAssets(dest, { requireExecutable: packager.platform.name === 'mac' });
  assertPackagedSessionTranscriptWorkerAssets(dest, src);
  const nextMemoryCacheRuntime = path.join(
    dest,
    'node_modules',
    'next',
    'dist',
    'server',
    'lib',
    'incremental-cache',
    'memory-cache.external.js',
  );
  if (!existsSync(nextMemoryCacheRuntime)) {
    throw new Error(`Packaged Next runtime module is missing: ${nextMemoryCacheRuntime}`);
  }
  for (const requiredVoiceScript of ['stt_daemon.py', 'provision-realtime-stt.sh']) {
    const voiceScript = path.join(dest, 'scripts', requiredVoiceScript);
    if (!existsSync(voiceScript)) {
      throw new Error(`Packaged realtime voice script is missing at ${voiceScript}`);
    }
  }
  for (const asset of [
    'silero_vad_v5.onnx', 'vad.worklet.bundle.min.js',
    'ort-wasm-simd-threaded.wasm', 'ort-wasm-simd-threaded.mjs',
  ]) {
    const source = path.join(src, 'voice-assets', asset);
    const packaged = path.join(dest, 'voice-assets', asset);
    if (!existsSync(packaged) || !readFileSync(source).equals(readFileSync(packaged))) {
      throw new Error(`Packaged voice asset missing or changed: ${asset}`);
    }
  }
  {
    const source = path.join(src, 'mcp-ui-assets', 'mermaid.min.js');
    const packaged = path.join(dest, 'mcp-ui-assets', 'mermaid.min.js');
    if (!existsSync(packaged) || !readFileSync(source).equals(readFileSync(packaged))) {
      throw new Error('Packaged MCP-UI asset missing or changed: mermaid.min.js');
    }
  }
  for (const requiredCapabilityAsset of [
    path.join('scripts', 'cortex-context-mcp', 'server.mjs'),
    path.join('scripts', 'cortex-mcp', 'server.mjs'),
    path.join('scripts', 'cortex-mcp', 'core-tools.mjs'),
    path.join('scripts', 'cortex-mcp', 'ios-simulator-tools.mjs'),
    path.join('scripts', 'local-concierge-mcp', 'server.mjs'),
    path.join('scripts', 'google-cloud-mcp', 'server.mjs'),
    path.join('scripts', 'google-cloud-mcp', 'authorize-helper.mjs'),
    path.join('scripts', 'google-cloud-mcp', 'credential-vault.mjs'),
    path.join('cortex-skills', 'builder-browser', 'SKILL.md'),
    path.join('cortex-skills', 'builder-source-sync', 'SKILL.md'),
    path.join('cortex-skills', 'builder-release', 'SKILL.md'),
    path.join('cortex-skills', 'voice-audio-controls', 'SKILL.md'),
    path.join('cortex-skills', 'session-tools', 'SKILL.md'),
    path.join('cortex-skills', 'messenger-tools', 'SKILL.md'),
    path.join('scripts', 'cortex-mcp', 'messenger-tools.mjs'),
    path.join('cortex-skills', 'google-cloud-setup', 'SKILL.md'),
  ]) {
    if (!existsSync(path.join(dest, requiredCapabilityAsset))) {
      throw new Error(`Packaged capability asset missing: ${requiredCapabilityAsset}`);
    }
  }

  // Rebuild the reviewed W3I runtime plan from the checkout and compare the
  // exact packaged bytes before signing. This proves that the private loopback
  // server's runtime is complete rather than relying on Next's partial tracing.
  const w3iRuntimePlan = createW3iRuntimePackagingPlan(path.join(
    packager.projectDir,
    'electron',
    'app-plugins',
    'w3i-hedge-fund',
    'runtime',
  ));
  const packagedW3iRuntime = assertPackagedW3iRuntimeAssets(
    w3iRuntimePlan,
    path.join(dest, 'electron', 'app-plugins', 'w3i-hedge-fund', 'runtime'),
  );
  console.log(`afterPack: verified ${packagedW3iRuntime.fileCount} W3I runtime assets`);

  // Scripts copied into standalone are launched directly from
  // Resources/standalone (for example the desktop action recorder). Next's file
  // tracer does not see those script-only dependencies, while Electron Builder
  // may place native packages under app.asar.unpacked/node_modules. Copy the
  // recorder's native dependency into standalone/node_modules so normal Node ESM
  // package resolution can find it.
  const standaloneNodeModules = path.join(dest, 'node_modules');
  const unpackedNodeModules = path.join(resourcesDir, 'app.asar.unpacked', 'node_modules');
  const projectNodeModules = process.env.CORTEX_TARGET_NODE_MODULES || path.join(packager.projectDir, 'node_modules');
  const copied = new Set();
  // NFT can omit dynamically accessed core modules (for example logs/internal)
  // while retaining the injected Sentry runtime entry point. Keep its complete
  // production core rather than shipping a server which fails before binding.
  for (const name of ['@sentry/core', 'uiohook-napi', '@modelcontextprotocol/sdk', '@nut-tree-fork/nut-js', 'node-pty', 'tar']) {
    copyStandaloneModuleTree(name, standaloneNodeModules, unpackedNodeModules, projectNodeModules, copied);
  }
  const nodePtyRoot = modulePath(standaloneNodeModules, 'node-pty');
  const helpers = ensureNodePtySpawnHelpersExecutable(nodePtyRoot);
  if (packager.platform.name !== 'windows' && helpers.length === 0) {
    throw new Error('Packaged node-pty is missing its spawn-helper binaries.');
  }
  const appBundle =
    packager.platform.name === 'mac'
      ? path.join(appOutDir, `${productName}.app`)
      : appOutDir;
  const materializedLinks = materializeExternalBundleSymlinks(
    dest,
    appBundle,
    packager.projectDir,
  );
  if (packager.platform.name === 'mac') {
    const targetArch = assertTargetArch(require('builder-util').Arch[context.arch]);
    // Next traces the build host's sharp package. Overlay the locked target
    // packages before pruning; Electron's own natives come from staging.
    for (const name of targetPackages(targetArch).slice(0, 2)) {
      const source = modulePath(projectNodeModules, name);
      assertNativePackages(projectNodeModules, [name]);
      const destination = modulePath(standaloneNodeModules, name);
      rmSync(destination, { recursive: true, force: true });
      cpSync(source, destination, { recursive: true });
    }
    for (const name of ['bufferutil', 'utf-8-validate']) {
      const source = modulePath(projectNodeModules, name);
      const destination = modulePath(standaloneNodeModules, name);
      if (!existsSync(destination)) continue;
      rmSync(destination, { recursive: true, force: true });
      // ws has JS fallbacks for these optional peers. A host's stale,
      // unpinned install must not be carried into a locked target build.
      if (existsSync(source)) cpSync(source, destination, { recursive: true });
    }
    pruneNativeTree(standaloneNodeModules, targetArch);
    pruneNativeTree(unpackedNodeModules, targetArch);
    ensureNodePtySpawnHelpersExecutable(modulePath(unpackedNodeModules, 'node-pty'));
    assertNativePackages(standaloneNodeModules, targetPackages(targetArch).slice(0, 2));
    assertNativePackages(unpackedNodeModules, targetPackages(targetArch).slice(2));
  }
  // Materialization can replace a traced symlink with checkout bytes. Repeat
  // the path-aware state assertion over the final tree that will be signed.
  assertNoForbiddenStandaloneState(dest);
  assertPackagedCallAssistantAssets(dest, { requireExecutable: packager.platform.name === 'mac' });
  assertPackagedW3iRuntimeAssets(
    w3iRuntimePlan,
    path.join(dest, 'electron', 'app-plugins', 'w3i-hedge-fund', 'runtime'),
  );
  assertPackagedSessionTranscriptWorkerAssets(dest, src);
  console.log(`afterPack: verified ${helpers.length} executable node-pty spawn-helper binaries`);
  console.log(`afterPack: verified ${packagedGitReview.contract}`);
  console.log(`afterPack: materialized ${materializedLinks} external standalone symlinks`);
  const buildTraces = removeStandaloneBuildTraces(dest);
  const sourceMaps = removePackagedSourceMaps(dest);
  if (packager.platform.name === 'mac') {
    const normalizedModes = normalizeMacStaticResourceModes(appBundle);
    console.log(`afterPack: removed executable bits from ${normalizedModes} static macOS resources`);
  }
  console.log(`afterPack: removed ${sourceMaps.files} private source maps (${(sourceMaps.bytes / 1024 ** 2).toFixed(1)} MiB); original upload artifacts retained`);
  console.log(`afterPack: removed ${buildTraces.files} deployment traces (${(buildTraces.bytes / 1024 ** 2).toFixed(1)} MiB)`);
  console.log(`afterPack: copied standalone -> ${dest}`);
};

function writeMacDisplayName(appBundle, marketingName) {
  const plist = require('plist');
  const contents = path.join(appBundle, 'Contents');
  const infoPath = path.join(contents, 'Info.plist');
  const info = plist.parse(readFileSync(infoPath, 'utf8'));
  info.CFBundleDisplayName = marketingName;
  info.CFBundleName = marketingName;
  info.LSHasLocalizedDisplayName = true;
  writeFileSync(infoPath, plist.build(info));
  const localization = path.join(contents, 'Resources', 'en.lproj');
  mkdirSync(localization, { recursive: true });
  writeFileSync(path.join(localization, 'InfoPlist.strings'),
    `CFBundleDisplayName = ${JSON.stringify(marketingName)};\nCFBundleName = ${JSON.stringify(marketingName)};\n`);
}

exports.writeMacDisplayName = writeMacDisplayName;

function assertPackagedSessionTranscriptWorkerAssets(standaloneDir, sourceStandaloneDir) {
  for (const relative of [
    path.join('scripts', 'session-transcripts', 'line-reader.mjs'),
    path.join('scripts', 'session-transcripts', 'worker.mjs'),
    path.join('scripts', 'session-transcripts', 'generated', 'codex-parser.mjs'),
    path.join('scripts', 'session-transcripts', 'generated', 'page-contract.mjs'),
    path.join('scripts', 'session-transcripts', 'generated', 'codex-parser.manifest.json'),
    path.join('scripts', 'session-transcripts', 'generated', 'verify-worker-host.mjs'),
    path.join('scripts', 'verify-session-transcript-parser-artifact.mjs'),
    path.join('scripts', 'verify-session-transcript-worker-packaged.mjs'),
  ]) {
    const source = path.join(sourceStandaloneDir, relative);
    const destination = path.join(standaloneDir, relative);
    const sourceStat = lstatSync(source);
    const destinationStat = lstatSync(destination);
    if (!sourceStat.isFile() || sourceStat.isSymbolicLink()
      || !destinationStat.isFile() || destinationStat.isSymbolicLink()
      || !readFileSync(source).equals(readFileSync(destination))) {
      throw new Error(`Packaged session transcript worker asset is missing or unsafe: ${relative}`);
    }
  }
}

exports.assertPackagedSessionTranscriptWorkerAssets = assertPackagedSessionTranscriptWorkerAssets;

const CALL_ASSISTANT_ASSET_DIRECTORY = 'call-assistant-assets';
const CALL_ASSISTANT_ASSET_FILES = Object.freeze([
  Object.freeze({ relative: 'granted-flags.json', executable: false }),
  Object.freeze({ relative: path.join('macos-blackhole-usage-guard', 'scripts', 'build.sh'), executable: true }),
  Object.freeze({ relative: path.join('macos-blackhole-usage-guard', 'src', 'main.c'), executable: false }),
]);

// These resources are copied by copy-assets.mjs from reviewed source and this
// assertion runs after the complete standalone tree has reached Resources, then
// again after external symlink materialization. Electron starts from the final
// signed tree, never an asset under mutable CORTEX_PROJECT_DIR.
function assertPackagedCallAssistantAssets(standaloneDir, { requireExecutable = process.platform !== 'win32' } = {}) {
  const root = path.join(standaloneDir, CALL_ASSISTANT_ASSET_DIRECTORY);
  const rootStat = lstatSync(root);
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) {
    throw new Error('Packaged Call Assistant resource directory is missing or unsafe.');
  }
  for (const asset of CALL_ASSISTANT_ASSET_FILES) {
    const candidate = path.join(root, asset.relative);
    const stat = lstatSync(candidate);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size < 1 || stat.size > 256 * 1024) {
      throw new Error(`Packaged Call Assistant asset is missing or unsafe: ${asset.relative}`);
    }
    if (requireExecutable && asset.executable && (stat.mode & 0o111) === 0) {
      throw new Error(`Packaged Call Assistant executable asset is not executable: ${asset.relative}`);
    }
  }
}

exports.assertPackagedCallAssistantAssets = assertPackagedCallAssistantAssets;
exports.CALL_ASSISTANT_ASSET_DIRECTORY = CALL_ASSISTANT_ASSET_DIRECTORY;
exports.CALL_ASSISTANT_ASSET_FILES = CALL_ASSISTANT_ASSET_FILES;

function materializeExternalBundleSymlinks(root, bundleRoot, allowedSourceRoot) {
  let materialized = 0;

  // Bun can create absolute node_modules/.bin links. Next preserves those links
  // in its standalone output, but macOS codesign rejects any bundle symlink
  // whose destination remains in the build checkout. Replace such links with
  // their actual file/directory before electron-builder starts signing.
  for (;;) {
    const links = collectSymlinks(root);
    let changed = false;

    for (const link of links) {
      const rawTarget = readlinkSync(link);
      const lexicalTarget = path.resolve(path.dirname(link), rawTarget);
      let resolvedTarget;
      try {
        resolvedTarget = realpathSync(lexicalTarget);
      } catch {
        throw new Error(`Packaged standalone contains a broken symbolic link: ${link} -> ${rawTarget}`);
      }

      const isPortableBundleLink =
        !path.isAbsolute(rawTarget) && isPathWithin(bundleRoot, resolvedTarget);
      if (isPortableBundleLink) continue;

      if (!isPathWithin(allowedSourceRoot, resolvedTarget)) {
        throw new Error(
          `Refusing to package symbolic link outside the source checkout: ${link} -> ${rawTarget}`,
        );
      }
      const sourceRelative = path.relative(realpathSync(allowedSourceRoot), resolvedTarget).split(path.sep).join('/');
      if (isForbiddenStandaloneStatePath(sourceRelative)) {
        throw new Error(
          `Refusing to materialize machine-local Cortex state through a packaged symbolic link: ${sourceRelative}`,
        );
      }

      rmSync(link, { recursive: true, force: true });
      cpSync(resolvedTarget, link, {
        recursive: true,
        dereference: true,
        preserveTimestamps: true,
      });
      materialized += 1;
      changed = true;
    }

    if (!changed) return materialized;
  }
}

function collectSymlinks(root) {
  const links = [];
  const pending = [root];
  while (pending.length > 0) {
    const current = pending.pop();
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const candidate = path.join(current, entry.name);
      const stat = lstatSync(candidate);
      if (stat.isSymbolicLink()) {
        links.push(candidate);
      } else if (stat.isDirectory()) {
        pending.push(candidate);
      }
    }
  }
  return links;
}

function isPathWithin(root, candidate) {
  const relative = path.relative(realpathSync(root), candidate);
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}

exports.materializeExternalBundleSymlinks = materializeExternalBundleSymlinks;

function copyStandaloneModuleTree(name, standaloneNodeModules, unpackedNodeModules, projectNodeModules, copied) {
  if (copied.has(name)) return;
  copied.add(name);

  const sourceCandidates = [
    modulePath(unpackedNodeModules, name),
    modulePath(projectNodeModules, name),
  ];
  const source = sourceCandidates.find((candidate) => existsSync(candidate));
  if (!source) {
    console.warn(`afterPack: optional standalone module not found: ${name}`);
    return;
  }

  const dest = modulePath(standaloneNodeModules, name);
  mkdirSync(path.dirname(dest), { recursive: true });
  rmSync(dest, { recursive: true, force: true });
  cpSync(source, dest, {
    recursive: true,
    filter: (candidate) => runtimeDependencyFilter(candidate, source),
  });
  console.log(`afterPack: copied ${name} -> standalone/node_modules`);

  for (const dep of packageDependencies(source)) {
    // Bun keeps core's compatible conventions version nested. Do not also
    // hoist another version from the checkout root, duplicating ~3 MiB.
    if (name === '@sentry/core' && dep === '@sentry/conventions'
      && existsSync(path.join(dest, 'node_modules', '@sentry', 'conventions', 'package.json'))) continue;
    copyStandaloneModuleTree(dep, standaloneNodeModules, unpackedNodeModules, projectNodeModules, copied);
  }
}

function modulePath(nodeModules, name) {
  return path.join(nodeModules, ...name.split('/'));
}

function packageDependencies(packageDir) {
  const deps = new Set();
  addPackageJsonDeps(path.join(packageDir, 'package.json'), deps);
  collectNestedPackageDeps(path.join(packageDir, 'node_modules'), deps);
  return [...deps];
}

function addPackageJsonDeps(packageJson, deps) {
  try {
    const pkg = require(packageJson);
    for (const dep of Object.keys(pkg.dependencies || {})) deps.add(dep);
    for (const dep of Object.keys(pkg.optionalDependencies || {})) deps.add(dep);
  } catch {
    // Ignore malformed or absent package metadata; the import check catches gaps.
  }
}

function collectNestedPackageDeps(nodeModulesDir, deps) {
  if (!existsSync(nodeModulesDir)) return;
  let entries = [];
  try {
    entries = require('fs').readdirSync(nodeModulesDir, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const entryPath = path.join(nodeModulesDir, entry.name);
    if (entry.name.startsWith('@')) {
      let scoped = [];
      try {
        scoped = require('fs').readdirSync(entryPath, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const scopedEntry of scoped) {
        if (!scopedEntry.isDirectory()) continue;
        const packageDir = path.join(entryPath, scopedEntry.name);
        addPackageJsonDeps(path.join(packageDir, 'package.json'), deps);
        collectNestedPackageDeps(path.join(packageDir, 'node_modules'), deps);
      }
      continue;
    }
    addPackageJsonDeps(path.join(entryPath, 'package.json'), deps);
    collectNestedPackageDeps(path.join(entryPath, 'node_modules'), deps);
  }
}

function runtimeDependencyFilter(candidate, packageRoot) {
  const rel = path.relative(packageRoot, candidate);
  if (!rel) return true;
  const parts = rel.split(path.sep).map((part) => part.toLowerCase());
  const omitDirs = new Set([
    'test',
    'tests',
    '__tests__',
    'spec',
    'specs',
    'doc',
    'docs',
    'example',
    'examples',
    'coverage',
    '.github',
    '.vscode',
    'benchmark',
    'benchmarks',
    'fixture',
    'fixtures',
  ]);
  if (parts.some((part) => omitDirs.has(part))) return false;

  const base = parts[parts.length - 1];
  if (
    base === 'changelog' ||
    base === 'changelog.md' ||
    base === 'readme.md' ||
    base === 'contributing.md' ||
    base === 'license.md' ||
    base.endsWith('.map') ||
    base.endsWith('.d.cts') ||
    base.endsWith('.d.mts') ||
    base.endsWith('.markdown') ||
    base.endsWith('.ts') ||
    base.endsWith('.tsx')
  ) {
    return false;
  }

  return true;
}
