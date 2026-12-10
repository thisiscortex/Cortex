// Hermetic verifier for lib/builder/product-channel.ts: an App Store product
// may only ever install from a user's own Builder build when every check
// passes, and never as a side effect of a target merely existing.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BuilderTarget } from '../lib/builder/target-types';
import { normalizeLf } from './lib/verification-platform.mjs';

const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-builder-product-channel-'));
process.env.CORTEX_BUILDER_STATE_DIR = stateDir;

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative: string) => normalizeLf(fs.readFileSync(path.join(root, relative), 'utf8'));

const fixtureTarget: BuilderTarget = {
  id: 'fixture-app',
  productId: 'fixture-app',
  displayName: 'Fixture App',
  source: {
    repositoryUrl: 'https://github.com/example/fixture-app.git',
    ref: '',
    credentialAppId: 'fixture-app',
    officialRepo: 'example/fixture-app',
    officialBranch: 'main',
  },
  workspace: { root: os.tmpdir(), directoryName: 'fixture-app' },
  release: {
    tagPrefix: 'fixture-app-v',
    distRepoName: 'fixture-app-dist',
    sourceRepoName: 'fixture-app',
    prerelease: true,
    install: { publicRepoEnv: 'X', sourceRepoEnv: 'Y', versionEnv: 'Z', assetName: 'install.sh' },
  },
  identity: null,
  allowSharedIdentity: true,
  preflight: { requiredFiles: [], requiredCommands: [], minFreeKb: 0, capabilities: [] },
  dev: null,
  build: { steps: [] },
  versionStamp: null,
  artifacts: [],
  bundledAssets: [],
  cleanupPaths: [],
};

try {
  const { builderPublishChannel } = await import('../lib/builder/product-channel');
  const { builderState, targetRecord } = await import('../lib/builder/store');

  // No target for this product at all.
  assert.equal(builderPublishChannel('nonexistent-product', [fixtureTarget]), null);

  const state = builderState();
  const setConnected = (login: string) => {
    state.auth = { kind: 'pat', accessToken: 'irrelevant-for-this-check', user: { login, name: login } };
  };
  const record = targetRecord(fixtureTarget.id);
  const setPublishedAndRepo = (repoOwner: string, repoName: string, tag: string, priv: boolean) => {
    record.distributionRepo = {
      id: 1,
      fullName: `${repoOwner}/${repoName}`,
      private: priv,
      defaultBranch: 'main',
      cloneUrl: `https://github.com/${repoOwner}/${repoName}.git`,
    };
    record.lastPublished = { repo: `${repoOwner}/${repoName}`, tag, at: Date.now() };
  };

  // A target exists, but useOwnBuild was never turned on: no channel.
  setConnected('octocat');
  setPublishedAndRepo('octocat', 'fixture-app-dist', 'fixture-app-v1.0.0', false);
  record.useOwnBuild = false;
  assert.equal(
    builderPublishChannel('fixture-app', [fixtureTarget]),
    null,
    'a target existing must never by itself redirect an install',
  );

  // Opted in, everything matches: a channel is offered.
  record.useOwnBuild = true;
  const channel = builderPublishChannel('fixture-app', [fixtureTarget]);
  assert.ok(channel);
  assert.equal(channel!.owner, 'octocat');
  assert.equal(channel!.repo, 'fixture-app-dist');
  assert.equal(channel!.tag, 'fixture-app-v1.0.0');
  assert.equal(channel!.installUrl, 'https://github.com/octocat/fixture-app-dist/releases/download/fixture-app-v1.0.0/install.sh');
  assert.doesNotMatch(channel!.installUrl, /Authorization|token=/i, 'the install URL must never carry a credential');

  // Wrong tag prefix (belongs to a different target's namespace): refused.
  setPublishedAndRepo('octocat', 'fixture-app-dist', 'cortex-v1.0.0', false);
  assert.equal(builderPublishChannel('fixture-app', [fixtureTarget]), null, 'a tag from another target namespace must be refused');

  // Someone else's repo of the right shape: refused (owner must match the connected login).
  setPublishedAndRepo('someone-else', 'fixture-app-dist', 'fixture-app-v1.0.0', false);
  assert.equal(builderPublishChannel('fixture-app', [fixtureTarget]), null, 'a foreign owner must be refused');

  // A private distribution repository: refused (never mint a token into an elevated install shell).
  setPublishedAndRepo('octocat', 'fixture-app-dist', 'fixture-app-v1.0.0', true);
  assert.equal(builderPublishChannel('fixture-app', [fixtureTarget]), null, 'a private distribution repository must be refused');

  // The published repo no longer matches the live connected distribution repo.
  setPublishedAndRepo('octocat', 'fixture-app-dist', 'fixture-app-v1.0.0', false);
  record.distributionRepo!.fullName = 'octocat/some-other-repo';
  assert.equal(builderPublishChannel('fixture-app', [fixtureTarget]), null, 'a stale lastPublished repo must be refused');

  // Signed out: refused even with everything else matching.
  setPublishedAndRepo('octocat', 'fixture-app-dist', 'fixture-app-v1.0.0', false);
  state.auth = null;
  assert.equal(builderPublishChannel('fixture-app', [fixtureTarget]), null, 'a signed-out account must never offer a channel');

  // ── CallBot wiring: verified prebuilt release redirect, no source token/build ──
  const callbotSource = read('lib/callbot-installer.ts');
  assert.match(callbotSource, /builderPublishChannel\(CALLBOT_PRODUCT_ID\)/);
  assert.match(callbotSource, /OFFICIAL_CALLBOT_DIST_REPO = 'thisiscortex\/callbot-dist'/,
    'the official install must use the fixed public distribution repository');
  assert.match(callbotSource, /CALLBOT_EXPECTED_QUALIFICATION=prebuilt/,
    'the official install must require the prebuilt release qualification');
  assert.match(callbotSource, /bundledReleaseFile\('callbot-install\.sh'\)/,
    'CallBot installs must execute Cortex\'s bundled verifier instead of a release-supplied script');
  assert.doesNotMatch(callbotSource, /requestGitHubSourceCredential|bootstrap-install|CALLBOT_GITHUB_TOKEN/,
    'the prebuilt CallBot install must not fetch private source or receive a GitHub source token');
  assert.match(callbotSource, /set -o pipefail/,
    'the elevated installer wrapper must retain shell-pipeline failure semantics');
  assert.match(callbotSource, /recordInstalledBundle\(ownBuild\.appPath\)/,
    'an own-build install must verify its exact target-owned application path before recording success');
  assert.match(callbotSource, /recordRemovedBundle\(selectedApp\.path\)/,
    'an own-build uninstall must verify it removed the selected development bundle before recording success');
  assert.match(callbotSource, /if \(selectedApp\.ownBuild\)/,
    'an own-build uninstall must have a separate cleanup path from the official installer');
  assert.match(callbotSource, /sudo rm -rf \$\{JSON\.stringify\(selectedApp\.path\)\}/,
    'an own-build uninstall must remove its exact selected app bundle, not the official CallBot.app path');
  assert.match(callbotSource, /rm -rf \$\{JSON\.stringify\(dataDir\)\}/,
    'an own-build uninstall must remove only its own runtime data');
  assert.match(callbotSource, /CALLBOT_PUBLIC_REPO=\$\{JSON\.stringify\(publicRepo\)\}/,
    'the own-build installer must pin its distribution repository instead of using an upstream default');
  assert.match(callbotSource, /CALLBOT_VERSION=\$\{JSON\.stringify\(channel\.tag\)\}/,
    'the own-build installer must pin its already validated release tag');
  assert.match(callbotSource, /recordInstalledBundle\(CALLBOT_APP_PATH\)/,
    'an official install must verify CallBot.app exists before recording success');
  assert.match(callbotSource, /builderChannel: builderPublishChannel\(CALLBOT_PRODUCT_ID\)/,
    'the App Store status payload must expose the exact resolved own-build provenance');
  const ownBuildFn = /function ownBuildInstallCommand\(\)[\s\S]*?\n\}/.exec(callbotSource)?.[0];
  assert.ok(ownBuildFn, 'ownBuildInstallCommand must be defined');
  assert.doesNotMatch(
    ownBuildFn!,
    /CALLBOT_GITHUB_TOKEN/,
    'the own-build install path must not need the vendor CallBot token',
  );
  const callbotConfigSource = read('lib/callbot-config.ts');
  assert.match(callbotConfigSource, /installedCallbotApp\(\)/,
    'Open and readiness must resolve the actually installed Callbot bundle');
  assert.match(callbotConfigSource, /builderCallbotAppPath/,
    'Builder-published CallBot Development.app must be a supported Open target');
  assert.match(callbotConfigSource, /targetRecord\(target\.id\)\.useOwnBuild !== true/,
    'CallBot Development.app must never become the Open target without the explicit own-build opt-in');
  assert.match(callbotConfigSource, /function callbotConfigPaths\(\)/,
    'the CallBot configuration path must resolve from the selected app identity');
  assert.match(callbotConfigSource, /path\.join\(callbotUserDataRoot\(\), app\.name\)/,
    'a Builder CallBot Development.app must use its own Electron userData directory');
  assert.match(callbotConfigSource, /'Library', 'Application Support'/,
    'the macOS userData root must remain ~/Library/Application Support');
  assert.match(callbotConfigSource, /ownBuild: true/,
    'the selected app target must identify an own build so installer cleanup remains scoped');
  assert.match(callbotConfigSource, /const \{ envFile \} = callbotConfigPaths\(\)/,
    'CallBot config reads must use the selected app config file');
  assert.match(callbotConfigSource, /spawn\('open', \[installedApp\.path\]/,
    'Open must launch the resolved absolute bundle path instead of an ambiguous LaunchServices name');

  // The configuration store must switch together with the selected install
  // source. The two bundles deliberately have distinct Electron userData
  // directories so a development build cannot consume production credentials.
  const { callbotConfigPaths } = await import('../lib/callbot-config');
  const callbotRecord = targetRecord('callbot');
  // Windows keeps Electron userData under %APPDATA% and has no Builder build,
  // so the opt-in never changes its config store there.
  const userDataRoot = process.platform === 'win32'
    ? (process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'))
    : path.join(os.homedir(), 'Library', 'Application Support');
  callbotRecord.useOwnBuild = false;
  assert.equal(callbotConfigPaths().envFile, path.join(userDataRoot, 'CallBot', '.env'));
  callbotRecord.useOwnBuild = true;
  assert.equal(
    callbotConfigPaths().envFile,
    path.join(userDataRoot, process.platform === 'win32' ? 'CallBot' : 'CallBot Development', '.env'),
  );
  callbotRecord.useOwnBuild = false;

  // ── Channel durability ───────────────────────────────────────
  // builderPublishChannel() requires distributionRepo and lastPublished to
  // agree, so a distributionRepo that lived only in memory made every restart
  // silently invalidate an opted-in channel — which used to reroute the
  // install to the official build and then report the successful install as a
  // missing application bundle.
  const { persistState } = await import('../lib/builder/store');
  callbotRecord.distributionRepo = {
    id: 1,
    fullName: 'someone/callbot-dist',
    private: false,
    defaultBranch: 'main',
    cloneUrl: 'https://github.com/someone/callbot-dist.git',
  };
  persistState();
  const persisted = JSON.parse(fs.readFileSync(path.join(stateDir, 'state.json'), 'utf8'));
  assert.equal(
    persisted.targets?.callbot?.distributionRepo?.fullName,
    'someone/callbot-dist',
    'the distribution repository must be persisted, not kept in memory only',
  );
  assert.match(read('lib/builder/store.ts'),
    /if \(saved\.distributionRepo\?\.fullName\) record\.distributionRepo = saved\.distributionRepo;/,
    'the persisted distribution repository must be restored on load');
  assert.match(read('lib/builder/repositories.ts'), /record\.distributionError = null;\n\s*\/\/[\s\S]*?persistState\(\);/,
    'ensureDistributionRepository must persist the repository it resolved');
  callbotRecord.distributionRepo = null;
  persistState();

  // Opted in but unpublishable must fail loudly: quietly installing the
  // official CallBot instead is a wrong-artifact install, not a fallback.
  assert.match(callbotSource, /if \(ownBuildOptIn\(CALLBOT_PRODUCT_ID\)\) \{/,
    'startCallbotInstall must refuse the official build while the own-build opt-in is on');
  const installFn = /export async function startCallbotInstall\([^\n]*\)[\s\S]*?\n\}/.exec(callbotSource)?.[0];
  assert.ok(installFn, 'startCallbotInstall must be defined');
  assert.ok(
    installFn!.indexOf('ownBuildOptIn(CALLBOT_PRODUCT_ID)') < installFn!.indexOf('OFFICIAL_CALLBOT_DIST_REPO'),
    'the opt-in guard must run before the official prebuilt release path',
  );

  // ── Route wiring ─────────────────────────────────────────────
  const routeSource = read('app/api/builder/publish-channel/route.ts');
  assert.match(routeSource, /builderPublishChannel/);
  assert.match(routeSource, /setUseOwnBuild/);
  assert.match(routeSource, /useOwnBuild === true/, 'toggling on must be an explicit boolean, never inferred');
  const builderApp = read('components/cortex-builder/BuilderApp.tsx');
  assert.match(builderApp, /Install CallBot from my own build/,
    'the explicit own-build opt-in must be visible after a successful CallBot publish');
  assert.match(builderApp, /JSON\.stringify\(\{ targetId: activeTarget\.id, useOwnBuild \}\)/,
    'the opt-in toggle must update only the active target record');
  const storePanel = read('components/appstore/AppStorePanel.tsx');
  assert.match(storePanel, /Install source: \{callbotBuilderChannel\.owner\}/,
    'the CallBot App Store card must show the resolved Builder release provenance');
} finally {
  fs.rmSync(stateDir, { recursive: true, force: true });
}

console.log('Cortex Builder product-channel verification passed.');
