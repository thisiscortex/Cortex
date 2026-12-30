import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function read(relative: string): string {
  return fs.readFileSync(path.resolve(relative), 'utf8');
}

const installer = read('callbot-install.sh');
const manager = read('lib/callbot-installer.ts');
const config = read('lib/callbot-config.ts');
const target = read('lib/builder/targets/callbot.ts');
const copyAssets = read('electron/copy-assets.mjs');

assert.match(manager, /OFFICIAL_CALLBOT_DIST_REPO = 'thisiscortex\/callbot-dist'/);
assert.match(manager, /CALLBOT_EXPECTED_QUALIFICATION=prebuilt/);
assert.match(manager, /bundledReleaseFile\('callbot-install\.sh'\)/);
assert.doesNotMatch(manager, /requestGitHubSourceCredential|bootstrap-install|CALLBOT_GITHUB_TOKEN/);
assert.doesNotMatch(manager, /APPLE_TEAM|EXPECTED_TEAM|REQUIRE_PRODUCTION/);
assert.match(manager, /source checkout is user-owned development/);
assert.doesNotMatch(manager, /rm -rf \"\$ROOT\"|rm -rf \"\$HOME\/CallBot\"/);

for (const phase of [
  'build-coreaudio-process-tap',
  'build-coreaudio-output-player',
  'build-botmic-driver',
  'desktop:package',
  'package-macos-release-assets.js',
]) assert.match(target, new RegExp(phase.replaceAll('.', '\\.')));
assert.match(target, /callbot-release-input\.json/);
assert.match(target, /kind: 'file', name: 'CallBot-arm64\.zip'/);
assert.match(target, /kind: 'file', name: 'callbot-release\.json'/);
assert.doesNotMatch(target, /callbot-support\.tar\.gz/);

assert.match(installer, /callbot-release\.json/);
assert.match(installer, /callbot-release-x64\.json/);
assert.match(installer, /CallBot-x64\.zip/);
assert.match(installer, /hw\.optional\.arm64/);
assert.match(installer, /shasum -a 256/);
assert.match(installer, /CFBundleIdentifier/);
assert.match(installer, /CALLBOT_EXPECTED_QUALIFICATION/);
assert.match(installer, /CFBundleExecutable/);
assert.match(installer, /xattr -dr com\.apple\.quarantine/);
assert.match(installer, /die "the CallBot installation failed[^\n]*\nfi\n(?:#[^\n]*\n)*\/usr\/bin\/mdimport "\$APP_PATH"/);
assert.match(installer, /native\/coreaudio-process-tap\/build\/coreaudio-process-tap/);
assert.match(installer, /native\/coreaudio-output-player\/build\/coreaudio-output-player/);
assert.match(installer, /native\/botmic-driver\/build\/WAAudioBridge\.driver/);
assert.doesNotMatch(installer, /^\s*(?:sudo\s+)?(?:npm|xcode-select|git)\s+/m);
assert.doesNotMatch(installer, /xcrun|xcodebuild|stapler|codesign|spctl|TeamIdentifier/);
assert.doesNotMatch(installer, /bootstrap-install|CALLBOT_TOKEN|GITHUB_TOKEN/);
assert.match(copyAssets, /'callbot-install\.sh'/);

assert.match(config, /id: 'prebuilt-runtime'/);
assert.match(config, /Reinstall CallBot from its verified release/);
assert.doesNotMatch(config, /cd ~\/CallBot && npm run build-botmic-driver/);

const validator = installer.match(/<<'NODE'\n([\s\S]*?)\nNODE/)?.[1];
assert.ok(validator, 'installer manifest validator heredoc is present');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-callbot-release-'));
try {
  const validatorPath = path.join(temp, 'validate-manifest.js');
  const manifestPath = path.join(temp, 'callbot-release.json');
  fs.writeFileSync(validatorPath, validator);
  const goodManifest = {
    schemaVersion: 1,
    productId: 'callbot',
    target: 'darwin-arm64',
    releaseTag: 'callbot-v1.2.3',
    sourceCommit: 'a'.repeat(40),
    distributionRepo: 'thisiscortex/callbot-dist',
    qualification: 'prebuilt',
    app: {
      artifact: 'CallBot-arm64.zip',
      bytes: 123456,
      sha256: 'b'.repeat(64),
      bundleName: 'CallBot',
      bundleId: 'com.agentsmarketcap.callbot',
    },
  };
  fs.writeFileSync(manifestPath, JSON.stringify(goodManifest));
  const args = [
    validatorPath,
    manifestPath,
    goodManifest.distributionRepo,
    goodManifest.releaseTag,
    goodManifest.app.bundleName,
    goodManifest.app.bundleId,
    goodManifest.qualification,
    goodManifest.target,
    goodManifest.app.artifact,
  ];
  const summary = execFileSync(process.execPath, args, { encoding: 'utf8' });
  assert.ok(summary.endsWith('\n'), 'manifest summary must terminate with a newline for bash read under set -e');
  assert.equal(summary.split('\t')[2], goodManifest.app.sha256);

  fs.writeFileSync(manifestPath, JSON.stringify({ ...goodManifest, qualification: 'development' }));
  assert.throws(() => execFileSync(process.execPath, args, { stdio: 'pipe' }));

  const developmentManifest = {
    ...goodManifest,
    qualification: 'development',
    app: {
      ...goodManifest.app,
      bundleName: 'CallBot Development',
      bundleId: 'com.local.callbot.development',
    },
  };
  fs.writeFileSync(manifestPath, JSON.stringify(developmentManifest));
  const developmentSummary = execFileSync(process.execPath, [
    validatorPath,
    manifestPath,
    developmentManifest.distributionRepo,
    developmentManifest.releaseTag,
    developmentManifest.app.bundleName,
    developmentManifest.app.bundleId,
    developmentManifest.qualification,
    developmentManifest.target,
    developmentManifest.app.artifact,
  ], { encoding: 'utf8' });
  assert.equal(developmentSummary.trimEnd().split('\t')[5], 'development');

  fs.writeFileSync(manifestPath, JSON.stringify({
    ...goodManifest,
    app: { ...goodManifest.app, teamId: 'ABCDEFGHIJ' },
  }));
  assert.throws(() => execFileSync(process.execPath, args, { stdio: 'pipe' }));

  fs.writeFileSync(manifestPath, JSON.stringify({
    ...goodManifest,
    distributionRepo: 'attacker/callbot-dist',
  }));
  assert.throws(() => execFileSync(process.execPath, args, { stdio: 'pipe' }));

  fs.writeFileSync(manifestPath, JSON.stringify({
    ...goodManifest,
    app: { ...goodManifest.app, sha256: '0'.repeat(63) },
  }));
  assert.throws(() => execFileSync(process.execPath, args, { stdio: 'pipe' }));

  // Intel Macs validate the x64 manifest against the x64 target and artifact.
  const intelManifest = {
    ...goodManifest,
    target: 'darwin-x64',
    app: { ...goodManifest.app, artifact: 'CallBot-x64.zip' },
  };
  const intelArgs = [...args.slice(0, -2), 'darwin-x64', 'CallBot-x64.zip'];
  fs.writeFileSync(manifestPath, JSON.stringify(intelManifest));
  assert.equal(execFileSync(process.execPath, intelArgs, { encoding: 'utf8' }).split('\t')[0], 'CallBot-x64.zip');
  // An arm64 manifest must never satisfy an Intel install, and vice versa.
  assert.throws(() => execFileSync(process.execPath, args, { stdio: 'pipe' }));
  fs.writeFileSync(manifestPath, JSON.stringify(goodManifest));
  assert.throws(() => execFileSync(process.execPath, intelArgs, { stdio: 'pipe' }));
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}

// ── Windows: same manifest rules, win32-x64 target, NSIS installer artifact ──
const windowsSource = read('lib/callbot-windows.ts');
assert.match(manager, /if \(process\.platform === 'win32'\) return startCallbotInstallWindows\(op, tag\);/);
assert.match(windowsSource, /validateWindowsManifest\(rawManifest/);
assert.match(windowsSource, /downloadVerified\(/);
assert.match(windowsSource, /\['\/S', `\/D=\$\{installDir\}`\]/, 'the NSIS installer must run silently into the fixed install directory');
assert.doesNotMatch(windowsSource, /GITHUB_TOKEN|CALLBOT_TOKEN|requestGitHubSourceCredential/);
assert.match(config, /function checkCallbotReadinessWindows\(\)/);

const { validateWindowsManifest, pickWindowsRelease } = await import('../lib/callbot-windows');
const windowsManifest = {
  schemaVersion: 1,
  productId: 'callbot',
  target: 'win32-x64',
  releaseTag: 'callbot-v1.2.3',
  sourceCommit: 'a'.repeat(40),
  distributionRepo: 'thisiscortex/callbot-dist',
  qualification: 'prebuilt',
  app: {
    artifact: 'CallBot-Setup.exe',
    bytes: 123456,
    sha256: 'b'.repeat(64),
    bundleName: 'CallBot',
    bundleId: 'com.agentsmarketcap.callbot',
  },
};
const windowsExpected = {
  repo: 'thisiscortex/callbot-dist', tag: 'callbot-v1.2.3', appName: 'CallBot',
  bundleId: 'com.agentsmarketcap.callbot', qualification: 'prebuilt' as const,
};
const asBuffer = (value: unknown) => Buffer.from(JSON.stringify(value));
assert.deepEqual(validateWindowsManifest(asBuffer(windowsManifest), windowsExpected),
  { releaseTag: 'callbot-v1.2.3', bytes: 123456, sha256: 'b'.repeat(64) });
for (const bad of [
  { ...windowsManifest, target: 'darwin-arm64' },
  { ...windowsManifest, qualification: 'development' },
  { ...windowsManifest, distributionRepo: 'attacker/callbot-dist' },
  { ...windowsManifest, releaseTag: 'callbot-v9.9.9' },
  { ...windowsManifest, extra: true },
  { ...windowsManifest, app: { ...windowsManifest.app, artifact: 'evil.exe' } },
  { ...windowsManifest, app: { ...windowsManifest.app, sha256: '0'.repeat(63) } },
  { ...windowsManifest, app: { ...windowsManifest.app, bundleId: 'com.other.app' } },
]) assert.throws(() => validateWindowsManifest(asBuffer(bad), windowsExpected));

const windowsAssets = [{ name: 'CallBot-Setup.exe' }, { name: 'callbot-release-windows-x64.json' }];
assert.equal(pickWindowsRelease([
  { tag_name: 'callbot-v1.3.16', assets: [{ name: 'CallBot-arm64.zip' }, { name: 'callbot-release.json' }] },
  { tag_name: 'callbot-v1.3.15', draft: true, assets: windowsAssets },
  { tag_name: 'callbot-v1.3.14', assets: windowsAssets },
]), 'callbot-v1.3.14', 'a macOS-only or draft release must not be chosen for Windows');
assert.equal(pickWindowsRelease([{ tag_name: 'v1; rm', assets: windowsAssets }]), null);

console.log('CallBot prebuilt release contract verified.');
