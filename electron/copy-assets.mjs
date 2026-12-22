// Next's standalone output does not include static assets or the public/
// folder — copy them next to the standalone server so it can serve them.
import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { ensureNodePtySpawnHelpersExecutable } = require('./node-pty-assets.js');
const {
  assertNoForbiddenStandaloneState,
  removeForbiddenStandaloneState,
} = require('./standalone-state-policy.js');
const {
  assertPackagedCuaDriverAssets,
  createBundledAddonCopyPolicy,
  shouldCopyScriptAsset,
} = require('./copy-assets-policy.js');
const {
  copyW3iRuntimeAssets,
  createW3iRuntimePackagingPlan,
} = require('./w3i-hedge-fund-packaging.js');
const { copyIosSimulatorAssetsToStandalone } = require('./ios-simulator-assets.js');

const root = process.cwd();
const standalone = path.join(root, '.next', 'standalone');

// Electron main applies an installed Call Assistant grant before it starts the
// standalone Next child, while the installer needs the read-only guard source
// at request time. Keep their tiny shared resource set next to standalone so
// afterPack can copy it into signed app resources. Do not source either file
// from CORTEX_PROJECT_DIR: that is mutable user state in a packaged install.
const callAssistantAssets = [
  {
    source: path.join('lib', 'call-assistant', 'granted-flags.json'),
    destination: 'granted-flags.json',
    mode: 0o444,
  },
  {
    source: path.join('native', 'macos-blackhole-usage-guard', 'scripts', 'build.sh'),
    destination: path.join('macos-blackhole-usage-guard', 'scripts', 'build.sh'),
    mode: 0o555,
  },
  {
    source: path.join('native', 'macos-blackhole-usage-guard', 'src', 'main.c'),
    destination: path.join('macos-blackhole-usage-guard', 'src', 'main.c'),
    mode: 0o444,
  },
];

if (!existsSync(standalone)) {
  console.error('No .next/standalone found. Run `next build` (with output: "standalone") first.');
  process.exit(1);
}

cpSync(path.join(root, '.next', 'static'), path.join(standalone, '.next', 'static'), {
  recursive: true,
});

const publicDir = path.join(root, 'public');
if (existsSync(publicDir)) {
  cpSync(publicDir, path.join(standalone, 'public'), { recursive: true });
}

// Electron main reads its own `native` strings from the same bundles the
// renderer uses (see electron/app-locale.js). Next inlines imported JSON into
// server chunks at build time, so ship the raw files for the main process.
const standaloneMessagesDir = path.join(standalone, 'messages');
mkdirSync(standaloneMessagesDir, { recursive: true });
for (const bundle of ['en.json', 'vi.json', 'fr.json']) {
  const source = path.join(root, 'messages', bundle);
  if (!existsSync(source)) {
    throw new Error(`Message bundle missing from the checkout: messages/${bundle}`);
  }
  copyFileSync(source, path.join(standaloneMessagesDir, bundle));
}
for (const sound of ['chime.wav', 'pulse.wav', 'bell.wav']) {
  if (!existsSync(path.join(standalone, 'public', 'sounds', sound))) {
    throw new Error(`Notification sound was not copied into standalone public/: ${sound}`);
  }
}
for (const requiredPetAsset of [
  path.join('pets', 'cortex-orbit', 'pet.json'),
  path.join('pets', 'cortex-orbit', 'spritesheet.webp'),
]) {
  if (!existsSync(path.join(standalone, 'public', requiredPetAsset))) {
    throw new Error(`Desktop pet asset was not copied into standalone public/: ${requiredPetAsset}`);
  }
}

const defaultPerspectivesDir = path.join(standalone, 'public', 'default-perspectives');
for (const requiredDefaultPerspectiveAsset of ['profiles.json', 'security-report.json', 'avatars.json', 'UPSTREAM-LICENSE']) {
  if (!existsSync(path.join(defaultPerspectivesDir, requiredDefaultPerspectiveAsset))) {
    throw new Error(`Default Perspective asset was not copied into standalone public/: ${requiredDefaultPerspectiveAsset}`);
  }
}
const bundledBrainFiles = readdirSync(path.join(defaultPerspectivesDir, 'brains')).filter((file) => file.endsWith('.md'));
if (bundledBrainFiles.length !== 68) {
  throw new Error(`Expected 68 bundled default Perspective corpora, found ${bundledBrainFiles.length}.`);
}
const bundledAvatarFiles = readdirSync(path.join(defaultPerspectivesDir, 'avatars')).filter((file) => /\.(?:jpg|png|webp)$/.test(file));
if (bundledAvatarFiles.length !== 68) {
  throw new Error(`Expected 68 bundled default Perspective avatars, found ${bundledAvatarFiles.length}.`);
}

const standaloneCallAssistantAssets = path.join(standalone, 'call-assistant-assets');
if (existsSync(standaloneCallAssistantAssets)) {
  rmSync(standaloneCallAssistantAssets, { recursive: true, force: true });
}
mkdirSync(standaloneCallAssistantAssets, { recursive: true });
for (const asset of callAssistantAssets) {
  const source = path.join(root, asset.source);
  const destination = path.join(standaloneCallAssistantAssets, asset.destination);
  const sourceStat = lstatSync(source);
  if (!sourceStat.isFile() || sourceStat.isSymbolicLink()) {
    throw new Error(`Call Assistant packaging asset must be a regular non-symlink file: ${asset.source}`);
  }
  mkdirSync(path.dirname(destination), { recursive: true });
  copyFileSync(source, destination);
  chmodSync(destination, asset.mode);
  const destinationStat = lstatSync(destination);
  if (!destinationStat.isFile() || destinationStat.isSymbolicLink()
    || (process.platform !== 'win32' && (asset.mode & 0o111) !== 0 && (destinationStat.mode & 0o111) === 0)
    || !readFileSync(source).equals(readFileSync(destination))) {
    throw new Error(`Call Assistant packaging asset did not copy safely: ${asset.destination}`);
  }
}
console.log('Copied immutable Call Assistant grant + BlackHole guard source assets into standalone.');

const iosSimulatorAssets = copyIosSimulatorAssetsToStandalone({
  projectDir: root,
  standaloneDir: standalone,
});
if (iosSimulatorAssets.copied) {
  console.log(`Copied pinned AXe ${iosSimulatorAssets.axeVersion} iOS Simulator helper into standalone.`);
}

// MicVAD v5 uses the WASM backend. Its bundled renderer code fetches just this
// model and the ordinary SIMD/threaded ORT pair through the voice asset route.
// Keep the worklet for route compatibility even though capture currently picks
// ScriptProcessor. Missing source files must fail the build.
const voiceAssets = [
  ['@ricky0123/vad-web', 'silero_vad_v5.onnx'],
  ['@ricky0123/vad-web', 'vad.worklet.bundle.min.js'],
  ['onnxruntime-web', 'ort-wasm-simd-threaded.wasm'],
  ['onnxruntime-web', 'ort-wasm-simd-threaded.mjs'],
];
const standaloneVoiceAssets = path.join(standalone, 'voice-assets');
rmSync(standaloneVoiceAssets, { recursive: true, force: true });
mkdirSync(standaloneVoiceAssets, { recursive: true });
for (const [moduleName, asset] of voiceAssets) {
  const source = path.join(root, 'node_modules', ...moduleName.split('/'), 'dist', asset);
  const destination = path.join(standaloneVoiceAssets, asset);
  if (!existsSync(source) || !lstatSync(source).isFile() || lstatSync(source).isSymbolicLink()) {
    throw new Error(`Required voice asset missing or unsafe: ${source}`);
  }
  copyFileSync(source, destination);
  if (!readFileSync(source).equals(readFileSync(destination))) {
    throw new Error(`Voice asset copy failed: ${asset}`);
  }
}

// MCP-UI pages (the in-chat Council diagram) load Mermaid from
// app/api/mcp-ui/vendor/mermaid. Missing source must fail the build.
const mermaidSource = path.join(root, 'node_modules', 'mermaid', 'dist', 'mermaid.min.js');
const standaloneMcpUiAssets = path.join(standalone, 'mcp-ui-assets');
rmSync(standaloneMcpUiAssets, { recursive: true, force: true });
mkdirSync(standaloneMcpUiAssets, { recursive: true });
if (!existsSync(mermaidSource) || !lstatSync(mermaidSource).isFile() || lstatSync(mermaidSource).isSymbolicLink()) {
  throw new Error(`Required MCP-UI asset missing or unsafe: ${mermaidSource}`);
}
copyFileSync(mermaidSource, path.join(standaloneMcpUiAssets, 'mermaid.min.js'));

// The Python helpers are resolved at runtime via process.cwd()/scripts (see
// lib/paths.ts). Copy them in explicitly so cookie extraction works in the
// packaged app, rather than relying on Next's file tracer to pick them up.
const tracedScripts = path.join(standalone, 'scripts');
if (existsSync(tracedScripts)) {
  rmSync(tracedScripts, { recursive: true, force: true });
}
cpSync(path.join(root, 'scripts'), tracedScripts, {
  recursive: true,
  filter: (source) => shouldCopyScriptAsset(path.join(root, 'scripts'), source),
});
if (!existsSync(path.join(tracedScripts, 'provider-api-key-helper.mjs'))) {
  throw new Error('Claude provider API-key helper was not copied into .next/standalone/scripts.');
}
for (const requiredTranscriptWorkerAsset of [
  path.join('session-transcripts', 'line-reader.mjs'),
  path.join('session-transcripts', 'worker.mjs'),
  path.join('session-transcripts', 'generated', 'codex-parser.mjs'),
  path.join('session-transcripts', 'generated', 'page-contract.mjs'),
  path.join('session-transcripts', 'generated', 'codex-parser.manifest.json'),
  path.join('session-transcripts', 'generated', 'verify-worker-host.mjs'),
  'verify-session-transcript-parser-artifact.mjs',
  'verify-session-transcript-worker-packaged.mjs',
]) {
  const source = path.join(root, 'scripts', requiredTranscriptWorkerAsset);
  const destination = path.join(tracedScripts, requiredTranscriptWorkerAsset);
  const sourceStat = lstatSync(source);
  const destinationStat = lstatSync(destination);
  if (!sourceStat.isFile() || sourceStat.isSymbolicLink()
    || !destinationStat.isFile() || destinationStat.isSymbolicLink()
    || !readFileSync(source).equals(readFileSync(destination))) {
    throw new Error(`Session transcript worker asset did not copy safely into standalone: ${requiredTranscriptWorkerAsset}`);
  }
}
for (const requiredVoiceAsset of [
  'stt_daemon.py',
  'provision-realtime-stt.sh',
  'tts_pocket.py',
  path.join('voice-assets', 'jarvis-pocket.safetensors'),
  path.join('voice-assets', 'pocket-model', 'english.yaml'),
]) {
  if (!existsSync(path.join(tracedScripts, requiredVoiceAsset))) {
    throw new Error(`Realtime voice asset was not copied into .next/standalone/scripts: ${requiredVoiceAsset}`);
  }
}

// App Store add-ons whose source is owned by Cortex must remain available to
// the packaged standalone server. The installer copies this immutable bundled
// source into the user's managed add-on root before installing dependencies, so
// never ship development dependencies, generated runtime state, or credentials.
const bundledAddons = path.join(root, 'addons');
const standaloneAddons = path.join(standalone, 'addons');
const bundledAddonCopyPolicy = existsSync(bundledAddons)
  ? createBundledAddonCopyPolicy(bundledAddons)
  : null;
if (existsSync(standaloneAddons)) {
  rmSync(standaloneAddons, { recursive: true, force: true });
}
if (bundledAddonCopyPolicy) {
  cpSync(bundledAddons, standaloneAddons, {
    recursive: true,
    filter: bundledAddonCopyPolicy.filter,
  });
}
for (const requiredChromeDevToolsAsset of [
  path.join('chrome-devtools-mcp', 'package.json'),
  path.join('chrome-devtools-mcp', 'package-lock.json'),
  path.join('chrome-devtools-mcp', 'server.mjs'),
  path.join('chrome-devtools-mcp', 'README.cortex.md'),
]) {
  if (!existsSync(path.join(standaloneAddons, requiredChromeDevToolsAsset))) {
    throw new Error(`Chrome DevTools MCP add-on asset was not copied into standalone: ${requiredChromeDevToolsAsset}`);
  }
}
if (existsSync(path.join(standaloneAddons, 'chrome-devtools-mcp', 'node_modules'))) {
  throw new Error('Chrome DevTools MCP generated node_modules must not be copied into standalone.');
}

// The W3I product controller resolves this immutable static runtime relative to
// its packaged Electron main script. Next's file tracer sees the manifest read
// but cannot infer every HTML/JS/font asset served by the private loopback
// runtime, so copy and byte-verify the complete reviewed inventory explicitly.
const w3iRuntime = path.join(root, 'electron', 'app-plugins', 'w3i-hedge-fund', 'runtime');
const standaloneW3iRuntime = path.join(
  standalone,
  'electron',
  'app-plugins',
  'w3i-hedge-fund',
  'runtime',
);
const w3iRuntimePlan = createW3iRuntimePackagingPlan(w3iRuntime);
const packagedW3iRuntime = copyW3iRuntimeAssets(w3iRuntimePlan, standaloneW3iRuntime);
console.log(
  `Verified ${packagedW3iRuntime.fileCount} W3I runtime assets in .next/standalone/electron/app-plugins/w3i-hedge-fund/runtime.`,
);

// cua-driver is downloaded on demand at install time (never bundled); the
// bundled tree here is only the pinned descriptor + license notices.
for (const requiredCuaDriverAsset of [
  path.join('cua-driver', 'runtime-descriptor.json'),
  path.join('cua-driver', 'LICENSE'),
  path.join('cua-driver', 'THIRD_PARTY_NOTICES.md'),
  path.join('cua-driver', 'UPSTREAM.md'),
  path.join('cua-driver', 'README.cortex.md'),
]) {
  if (!existsSync(path.join(standaloneAddons, requiredCuaDriverAsset))) {
    throw new Error(`cua-driver add-on asset was not copied into standalone: ${requiredCuaDriverAsset}`);
  }
}
// DeskDive's pin and licenses travel with the standalone server; the binary
// itself is staged per target and bundled by electron-builder (extraResources).
for (const requiredDeskDiveAsset of [
  path.join('deskdive', 'runtime-descriptor.json'),
  path.join('deskdive', 'LICENSE-MIT'),
  path.join('deskdive', 'LICENSE-APACHE'),
  path.join('deskdive', 'NOTICE'),
  path.join('deskdive', 'UPSTREAM.md'),
]) {
  if (!existsSync(path.join(standaloneAddons, requiredDeskDiveAsset))) {
    throw new Error(`DeskDive add-on asset was not copied into standalone: ${requiredDeskDiveAsset}`);
  }
}
if (bundledAddonCopyPolicy?.cuaDriverPlan) {
  const packagedCuaDriver = assertPackagedCuaDriverAssets(
    bundledAddonCopyPolicy.cuaDriverPlan,
    standaloneAddons,
  );
  console.log(
    `Verified ${packagedCuaDriver.fileCount} cua-driver source assets in .next/standalone/addons/cua-driver.`,
  );
}

// Release assets for the Cortex Builder add-on. lib/builder/process.ts runs
// THESE copies, never the build workspace's, so a clone of a user-chosen
// repository cannot supply the script that receives the GitHub token and
// decides where a release is published. Resolved at runtime from DATA_DIR
// (= this standalone dir); in development they are read from the repo root.
const builderAssets = path.join(standalone, 'cortex-builder-assets');
if (existsSync(builderAssets)) {
  rmSync(builderAssets, { recursive: true, force: true });
}
mkdirSync(builderAssets, { recursive: true });
for (const asset of [
  'release-macos-local.sh',
  // A Windows host builds and publishes the Windows release with these instead.
  'release-windows-local.ps1',
  path.join('release', 'windows-local-common.ps1'),
  'install.ps1',
  path.join('scripts', 'release-candidate.mjs'),
  'cortex-release-driver.sh',
  'install.sh',
  'callbot-install.sh',
  'build-installer.sh',
  path.join('installer', 'CortexInstaller.swift'),
  path.join('installer', 'runtime-preflight.sh'),
  path.join('assets', 'cortex_logo.png'),
  // W3I's DMG builder (build-installer.sh on w3i-main) reads this logo instead.
  path.join('assets', 'icon.png'),
  // Release workflows Builder copies into a user's source for GitHub Actions builds.
  path.join('installer', 'ci', 'release.yml'),
  path.join('installer', 'ci', 'release-windows.yml'),
  // The packaging kit Builder writes into a mini app (lib/builder/miniapps/kit.ts).
  path.join('installer', 'miniapp-kit', 'electron', 'main.cjs'),
  path.join('installer', 'miniapp-kit', 'electron', 'preload.cjs'),
  path.join('installer', 'miniapp-kit', 'scripts', 'cortex-build.cjs'),
  path.join('installer', 'miniapp-kit', 'electron-builder.config.cjs'),
  path.join('installer', 'miniapp-kit', 'release-windows.yml'),
  path.join('installer', 'miniapp-kit', 'release-windows-tauri.yml'),
  path.join('installer', 'miniapp-kit', 'tauri', 'dist.cjs'),
  path.join('installer', 'miniapp-kit', 'gitignore'),
  path.join('installer', 'miniapp-kit', 'electron', 'cortex-cli.cjs'),
  path.join('installer', 'miniapp-kit', 'install.sh'),
  path.join('installer', 'miniapp-kit', 'install.ps1'),
  path.join('installer', 'miniapp-kit', 'appstore', 'lib', 'native.mjs'),
  path.join('installer', 'miniapp-kit', 'appstore', 'control', 'server.mjs'),
  path.join('installer', 'miniapp-kit', 'appstore', 'cortex', 'adapter.mjs'),
  path.join('installer', 'miniapp-kit', 'appstore', 'cortex', 'before-remove.mjs'),
]) {
  const source = path.join(root, asset);
  if (!existsSync(source)) {
    throw new Error(`Cortex Builder release asset not found at ${source}`);
  }
  const dest = path.join(builderAssets, asset);
  mkdirSync(path.dirname(dest), { recursive: true });
  cpSync(source, dest);
}
console.log('Copied Cortex Builder release assets -> .next/standalone/cortex-builder-assets.');

// Standalone Mini Apps can vendor the dependency-free direct-CLI SDK into an
// Electron/Tauri project without relying on a registry or an absolute path in
// the finished app. Copy only the package's publish allowlist, never examples
// or tests, and keep the sidecar executable. The source is the exact tag pinned
// in package.json (installed from github.com/thisiscortex/cortex-miniapp-sdk).
const miniAppCliSdkSource = path.join(root, 'node_modules', '@cortex', 'miniapp-cli-sdk');
const miniAppCliSdkTarget = path.join(standalone, 'miniapp-cli-sdk');
const miniAppCliSdkManifestFile = path.join(miniAppCliSdkSource, 'package.json');
if (!existsSync(miniAppCliSdkManifestFile)) {
  throw new Error(`Mini App CLI SDK manifest not found at ${miniAppCliSdkManifestFile}`);
}
const miniAppCliSdkManifest = JSON.parse(readFileSync(miniAppCliSdkManifestFile, 'utf8'));
const miniAppCliSdkFiles = ['package.json', ...(Array.isArray(miniAppCliSdkManifest.files) ? miniAppCliSdkManifest.files : [])];
if (existsSync(miniAppCliSdkTarget)) rmSync(miniAppCliSdkTarget, { recursive: true, force: true });
for (const relative of miniAppCliSdkFiles) {
  if (typeof relative !== 'string' || path.isAbsolute(relative) || relative.split(/[\\/]/).includes('..')) {
    throw new Error(`Invalid Mini App CLI SDK package file: ${String(relative)}`);
  }
  const source = path.join(miniAppCliSdkSource, relative);
  if (!existsSync(source) || !lstatSync(source).isFile()) {
    throw new Error(`Mini App CLI SDK package file not found at ${source}`);
  }
  const destination = path.join(miniAppCliSdkTarget, relative);
  mkdirSync(path.dirname(destination), { recursive: true });
  copyFileSync(source, destination);
}
chmodSync(path.join(miniAppCliSdkTarget, 'sidecar.mjs'), 0o555);
console.log('Copied @cortex/miniapp-cli-sdk publish files -> .next/standalone/miniapp-cli-sdk.');

// Cortex's own capability docs (lib/cortex-skills/registry.ts resolves these
// relative to DATA_DIR = process.cwd(), i.e. this standalone dir at runtime).
// Without this copy, /api/cortex-skills would silently serve an empty index.
const bundledCortexSkills = path.join(root, 'cortex-skills');
const standaloneCortexSkills = path.join(standalone, 'cortex-skills');
if (existsSync(standaloneCortexSkills)) {
  rmSync(standaloneCortexSkills, { recursive: true, force: true });
}
if (!existsSync(bundledCortexSkills)) {
  throw new Error(`cortex-skills/ not found at ${bundledCortexSkills}`);
}
cpSync(bundledCortexSkills, standaloneCortexSkills, { recursive: true });
for (const requiredSkill of [
  'internal-browser',
  'browser-wallet',
  'browser-diagnostics',
  'browser-extensions',
  'action-macros',
  'accountant',
  'cortex-app-development',
  'builder-browser',
  'builder-source-sync',
  'builder-release',
  'voice-audio-controls',
  'session-tools',
  'messenger-tools',
  'comp-crm',
  'computer-use',
  'local-llm',
  'appstore',
  'google-cloud-setup',
  'sites-hosting',
]) {
  const skillFile = path.join(standaloneCortexSkills, requiredSkill, 'SKILL.md');
  if (!existsSync(skillFile)) {
    throw new Error(`cortex-skills asset was not copied into .next/standalone/cortex-skills: ${requiredSkill}/SKILL.md`);
  }
}
console.log('Copied cortex-skills -> .next/standalone/cortex-skills.');

for (const asset of ['static-site.mjs', 'publish-source.mjs']) {
  if (!existsSync(path.join(standalone, 'scripts', 'sites', asset))) {
    throw new Error(`Sites helper was not copied into standalone: ${asset}`);
  }
}

// Session side chat: the guard route imports this policy.
for (const asset of ['policy.mjs']) {
  if (!existsSync(path.join(standalone, 'scripts', 'side-chat-guard', asset))) {
    throw new Error(`scripts/side-chat-guard/${asset} was not copied into .next/standalone.`);
  }
}

const cortexContextServer = path.join(standalone, 'scripts', 'cortex-context-mcp', 'server.mjs');
if (!existsSync(cortexContextServer)) {
  throw new Error('scripts/cortex-context-mcp/server.mjs was not copied into .next/standalone.');
}
if (!existsSync(path.join(standalone, 'scripts', 'cortex-context-mcp', 'launcher.mjs'))) {
  throw new Error('scripts/cortex-context-mcp/launcher.mjs was not copied into .next/standalone.');
}
if (!existsSync(path.join(standalone, 'scripts', 'mcp-worker-supervisor.mjs'))) {
  throw new Error('scripts/mcp-worker-supervisor.mjs was not copied into .next/standalone.');
}
if (!existsSync(path.join(standalone, 'scripts', 'computer-mcp', 'launcher.mjs'))) {
  throw new Error('scripts/computer-mcp/launcher.mjs was not copied into .next/standalone.');
}
// The cortex, CRM and Local Concierge MCPs import it to resolve Codex session leases.
if (!existsSync(path.join(standalone, 'scripts', 'codex-lease-client.mjs'))) {
  throw new Error('scripts/codex-lease-client.mjs was not copied into .next/standalone.');
}
// `.claude-plugin/` is a dot directory; Claude's --plugin-dir needs it.
for (const obsidianSkillsAsset of ['.claude-plugin/plugin.json', 'skills/obsidian-cli/SKILL.md', 'install.mjs', 'UPSTREAM_COMMIT']) {
  if (!existsSync(path.join(standalone, 'scripts', 'obsidian-skills', obsidianSkillsAsset))) {
    throw new Error(`scripts/obsidian-skills/${obsidianSkillsAsset} was not copied into .next/standalone.`);
  }
}
// The mcp-creator skill is installed from these files at runtime (lib/mcp-creator-skill.ts).
for (const mcpCreatorAsset of ['SKILL.md', 'templates/server.mjs', 'templates/package.json', 'scripts/mcp-tool.mjs']) {
  if (!existsSync(path.join(standalone, 'scripts', 'mcp-creator', 'skills', 'mcp-creator', mcpCreatorAsset))) {
    throw new Error(`scripts/mcp-creator/skills/mcp-creator/${mcpCreatorAsset} was not copied into .next/standalone.`);
  }
}
const cortexServer = path.join(standalone, 'scripts', 'cortex-mcp', 'server.mjs');
if (!existsSync(cortexServer)) {
  throw new Error('scripts/cortex-mcp/server.mjs was not copied into .next/standalone.');
}
if (!existsSync(path.join(standalone, 'scripts', 'cortex-mcp', 'launcher.mjs'))) {
  throw new Error('scripts/cortex-mcp/launcher.mjs was not copied into .next/standalone.');
}
if (!existsSync(path.join(standalone, 'scripts', 'cortex-mcp', 'android-emulator-tools.mjs'))) {
  throw new Error('scripts/cortex-mcp/android-emulator-tools.mjs was not copied into .next/standalone.');
}
if (!existsSync(path.join(standalone, 'scripts', 'cortex-mcp', 'mini-app-tools.mjs'))) {
  throw new Error('scripts/cortex-mcp/mini-app-tools.mjs was not copied into .next/standalone.');
}
if (!existsSync(path.join(standalone, 'scripts', 'cortex-mcp', 'appstore-tools.mjs'))) {
  throw new Error('scripts/cortex-mcp/appstore-tools.mjs was not copied into .next/standalone.');
}
if (!existsSync(path.join(standalone, 'scripts', 'cortex-mcp', 'conversation-tools.mjs'))) {
  throw new Error('scripts/cortex-mcp/conversation-tools.mjs was not copied into .next/standalone.');
}
if (!existsSync(path.join(standalone, 'scripts', 'cortex-mcp', 'core-tools.mjs'))) {
  throw new Error('scripts/cortex-mcp/core-tools.mjs was not copied into .next/standalone.');
}
if (!existsSync(path.join(standalone, 'scripts', 'cortex-mcp', 'side-chat-tools.mjs'))) {
  throw new Error('scripts/cortex-mcp/side-chat-tools.mjs was not copied into .next/standalone.');
}
if (!existsSync(path.join(standalone, 'scripts', 'cortex-mcp', 'session-delegation-tools.mjs'))) {
  throw new Error('scripts/cortex-mcp/session-delegation-tools.mjs was not copied into .next/standalone.');
}
if (!existsSync(path.join(standalone, 'scripts', 'cortex-mcp', 'messenger-tools.mjs'))) {
  throw new Error('scripts/cortex-mcp/messenger-tools.mjs was not copied into .next/standalone.');
}
if (!existsSync(path.join(standalone, 'scripts', 'cortex-mcp', 'mcp-management-tools.mjs'))) {
  throw new Error('scripts/cortex-mcp/mcp-management-tools.mjs was not copied into .next/standalone.');
}
if (['server.mjs', 'authorize-helper.mjs', 'credential-vault.mjs'].some((name) =>
  !existsSync(path.join(standalone, 'scripts', 'google-cloud-mcp', name)))) {
  throw new Error('scripts/google-cloud-mcp was not copied into .next/standalone.');
}
const localConciergeMcpServer = path.join(standalone, 'scripts', 'local-concierge-mcp', 'server.mjs');
if (!existsSync(localConciergeMcpServer)) {
  throw new Error('scripts/local-concierge-mcp/server.mjs was not copied into .next/standalone.');
}
for (const crmAsset of [
  path.join('crm-mcp', 'server.mjs'),
  path.join('comp-crm', 'overlay-manifest.json'),
  path.join('comp-crm', 'overlay', 'bun.lock.patch'),
  path.join('comp-crm', 'postgres', 'package.json'),
  path.join('comp-crm', 'postgres', 'bun.lock'),
  path.join('comp-crm', 'postgres', 'server.mjs'),
]) {
  if (!existsSync(path.join(standalone, 'scripts', crmAsset))) {
    throw new Error(`Comp AI CRM asset was not copied into standalone scripts: ${crmAsset}`);
  }
}
const crmManifestPath = path.join(standalone, 'scripts', 'comp-crm', 'overlay-manifest.json');
const crmManifest = JSON.parse(readFileSync(crmManifestPath, 'utf8'));
for (const entry of crmManifest.files || []) {
  const input = entry.overlayPath || entry.path;
  if (typeof input !== 'string' || !existsSync(path.join(standalone, 'scripts', 'comp-crm', 'overlay', input))) {
    throw new Error(`Comp AI CRM manifest input was not copied into standalone scripts: ${String(input)}`);
  }
}
if (existsSync(path.join(standalone, 'scripts', 'comp-crm', 'source'))) {
  throw new Error('Packaged Cortex must not contain generated or upstream Comp AI CRM source.');
}

// Next's file tracer can omit packages reached through runtime resolution. The
// Antigravity login route needs node-pty's native helper, the voice asset route
// resolves Silero VAD and ONNX Runtime files, and Sentry core loads some integrations by
// relative runtime require. Static tracing cannot reliably inspect these paths.
const standaloneNodeModules = path.join(standalone, 'node_modules');
// Next's incremental cache selects this implementation via a relative runtime
// require. It must be explicitly trace-included in next.config.mjs; assert it
// here so a Next tracing regression stops the release before Electron Builder
// produces a black-screen package.
const requiredNextRuntimeFile = path.join(
  standaloneNodeModules,
  'next',
  'dist',
  'server',
  'lib',
  'incremental-cache',
  'memory-cache.external.js',
);
if (!existsSync(requiredNextRuntimeFile)) {
  throw new Error(`Next standalone runtime module is missing: ${requiredNextRuntimeFile}`);
}
// `yauzl` is loaded inside an eval worker after Next tracing has finished, so
// neither it nor its transitive packages can be discovered from the route
// bundle. Keep this exact dependency chain beside standalone/package.json.
for (const name of [
  '@sentry/core',
  'node-pty',
  'tar',
  'yauzl',
  'buffer-crc32',
  'fd-slicer',
  'pend',
]) {
  const source = path.join(root, 'node_modules', ...name.split('/'));
  if (!existsSync(source)) continue;
  const dest = path.join(standaloneNodeModules, ...name.split('/'));
  mkdirSync(path.dirname(dest), { recursive: true });
  rmSync(dest, { recursive: true, force: true });
  cpSync(source, dest, { recursive: true });
  if (name === 'node-pty') {
    const helpers = ensureNodePtySpawnHelpersExecutable(dest);
    if (process.platform !== 'win32' && helpers.length === 0) {
      throw new Error(`Copied ${name}, but no spawn-helper binaries were found.`);
    }
  }
  console.log(`Copied ${name} into .next/standalone/node_modules.`);
}

// Next copies the project's .env into the standalone output, and the standalone
// server loads it at runtime — baking the BUILD machine's absolute
// CORTEX_PROJECT_DIR (on CI: /Users/runner/…) and socket secrets into the
// shipped app. Runtime config must come from the user's machine
// (~/.cortex-ai-sessions-w3i.env via the Electron main process), so never ship env
// files.
for (const entry of readdirSync(standalone)) {
  if (entry === '.env' || entry.startsWith('.env.')) {
    rmSync(path.join(standalone, entry), { force: true });
    console.log(`Removed ${entry} from .next/standalone (runtime config comes from Electron).`);
  }
}

// Finder litter (.DS_Store) is dropped by assertNoForbiddenStandaloneState
// itself (standalone-state-policy.js), right before the allowlist check.
for (const entry of removeForbiddenStandaloneState(standalone)) {
  console.log(`Removed ${entry} from .next/standalone (machine-local Cortex state).`);
}
assertNoForbiddenStandaloneState(standalone);

console.log('Copied static assets + scripts + bundled add-ons into .next/standalone.');
