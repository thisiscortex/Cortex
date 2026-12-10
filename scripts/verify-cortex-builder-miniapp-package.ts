// Verifier for packaging a mini app into a macOS DMG and a Windows installer
// (lib/builder/miniapps/*): the files Builder generates into the app folder, its
// Git repository, the
// release target and plan it feeds to the shared release driver, and the artifact
// validation that guards the publish phase. Hermetic: `bun` is a stand-in on PATH
// that writes a lockfile, GitHub is never contacted, and every Builder path is
// redirected into a temp directory.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { writeCliExecutable } from './test-cli-executable.mjs';

const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-miniapp-pkg-state-'));
const stubDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-miniapp-pkg-stub-'));
const project = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-miniapp-pkg-project-'));
process.env.CORTEX_BUILDER_STATE_DIR = stateDir;
process.env.CORTEX_PROJECT_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-miniapp-pkg-data-'));
process.env.CORTEX_INSTALLED_APPS_DIR = path.join(stateDir, 'installed-apps');
if (process.platform === 'win32') writeCliExecutable(path.join(stubDir, 'bun.exe'), "require('node:fs').mkdirSync('node_modules',{recursive:true}); require('node:fs').writeFileSync('bun.lock','{\"lockfileVersion\":1}\\n');");
else fs.writeFileSync(path.join(stubDir, 'bun'), '#!/bin/sh\nmkdir -p node_modules && echo \'{"lockfileVersion":1}\' > bun.lock\n', { mode: 0o755 });
process.env.PATH = `${stubDir}${path.delimiter}${process.env.PATH}`;

async function main() {
  const { miniAppKitIdentity, miniAppManagedFiles, miniAppPackageJson, miniAppScaffoldFiles, isOutdatedScaffold, MINI_APP_KIT_CONFIG } = await import('../lib/builder/miniapps/kit');
  const { miniAppDisplayName, miniAppKeySlug, miniAppReleaseSlug, miniAppRepoNames } = await import('../lib/builder/miniapps/naming');
  const { checkMiniAppArchive, launchMiniApp, miniAppPageAssets, MiniAppCheckError } = await import('../lib/builder/miniapps/smoke');
  const { miniAppCheckFixable, miniAppFixPrompt, miniAppSyncFixable } = await import('../lib/builder/miniapps/fix-request');
  const { installedAppAuthoringIntent, installedAppAuthoringSystemPrompt } = await import('../lib/installed-apps/authoring-guidance');
  const { buildMiniAppTarget, miniAppDmgName, miniAppExeName, miniAppTargetId } = await import('../lib/builder/miniapps/target');
  const { MiniAppSourceError, prepareMiniAppSource, prepareMiniAppWorkspace } = await import('../lib/builder/miniapps/source');
  const { buildReleasePlan, bundledAssetArtifacts, validateArtifacts } = await import('../lib/builder/release-plan');
  const { installCommands } = await import('../lib/builder/core');
  const { miniAppWindowsInstallCommand } = await import('../lib/builder/miniapps/windows-cloud');
  const { isMiniAppTargetId } = await import('../lib/builder/miniapps/target-id');
  const { targetBuildsInCloud } = await import('../lib/builder/cloud-build');

  // ── Kit ──
  const kit = { slug: 'expense-pilot-a1b2c3', productName: 'Expense "Pilot"/1', entry: 'index.html' };
  assert.equal(miniAppKitIdentity(kit).productName, 'Expense Pilot 1', 'product name loses characters that break installers');
  assert.equal(miniAppKitIdentity(kit).appId, 'app.cortex.miniapp.expense-pilot-a1b2c3');
  assert.throws(() => miniAppKitIdentity({ ...kit, slug: '../evil' }), /not a valid release name/);
  const storeFiles = ['control/server.mjs', 'cortex-app.json', 'cortex/adapter.mjs', 'cortex/before-remove.mjs', 'lib/native.mjs', 'package.json'].map((file) => `appstore/${file}`);
  const files = miniAppManagedFiles(kit);
  const sdkVendored = ['LICENSE', 'README.md', 'browser.d.ts', 'browser.mjs', 'computer-broker.mjs', 'computer-driver.mjs', 'computer-install.mjs', 'computer-mcp.mjs', 'computer-use.d.ts', 'computer-use.mjs', 'cua-driver-descriptor.mjs', 'docs.html', 'index.d.ts', 'index.mjs', 'package.json', 'provider-adapters.mjs', 'sidecar.mjs'].map((file) => `vendor/miniapp-cli-sdk/${file}`);
  assert.deepEqual(Object.keys(files).sort(), ['.github/workflows/cortex-release-windows.yml', ...storeFiles, MINI_APP_KIT_CONFIG, 'electron/cortex-cli.cjs', 'electron/cortex-computer-indicator.cjs', ...sdkVendored].sort());
  assert.deepEqual(Object.keys(miniAppScaffoldFiles()).sort(), ['electron/main.cjs', 'electron/preload.cjs', 'scripts/cortex-build.cjs']);
  for (const [file, content] of Object.entries(miniAppScaffoldFiles())) assert.equal(isOutdatedScaffold(file, content), false, `${file} is current`);
  assert.doesNotMatch(files[MINI_APP_KIT_CONFIG], /executableName/, 'the installed app is named after the app, not after its release slug');

  // ── Naming ──
  const named = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-miniapp-pkg-named-'));
  const entryFile = path.join(named, 'index.html');
  fs.writeFileSync(entryFile, '<title>Café &amp; Menu: Tally</title>');
  const source = { key: 'gen:a-one-screen-tally-60432d', kind: 'generated' as const, name: 'A one screen tally', path: named, entry: entryFile, idea: '', installedAppId: null, updatedAt: '', origin: null };
  assert.equal(miniAppDisplayName(source), 'Café & Menu: Tally', 'a plain HTML app is called by its page title');
  assert.equal(miniAppReleaseSlug(source, miniAppDisplayName(source)), 'cafe-menu-tally');
  fs.writeFileSync(path.join(named, 'package.json'), JSON.stringify({ productName: 'Tally Counter' }));
  assert.equal(miniAppDisplayName(source), 'Tally Counter', 'package.json productName wins');
  assert.equal(miniAppReleaseSlug(source, 'Tally Counter'), 'tally-counter');
  assert.equal(miniAppReleaseSlug(source, '计数器'), miniAppKeySlug(source), 'a name without Latin letters falls back to the source key');
  assert.deepEqual(miniAppRepoNames('tally-counter', 3), ['tally-counter', 'tally-counter-2', 'tally-counter-3']);
  // Once packaged, the folder keeps its identity through a rename or a new source key.
  fs.writeFileSync(path.join(named, MINI_APP_KIT_CONFIG), miniAppManagedFiles({ slug: 'tally-counter', productName: 'Tally Counter', entry: 'index.html' })[MINI_APP_KIT_CONFIG]);
  assert.equal(miniAppReleaseSlug({ ...source, key: 'app:other' }, 'Renamed App'), 'tally-counter');

  // ── Check of the built app ──
  assert.deepEqual(miniAppPageAssets(`<!-- <script src="old.js"></script> --><link rel="icon" href="i.png"><link rel="stylesheet" href="./a.css?v=1">
    <script src=main.js></script><script>var s = '<script src="inline.js">';</script><script src="https://x.test/y.js"></script><script src="/rooted.js"></script>`), ['./a.css', 'main.js']);
  const asar = await import('@electron/asar');
  const pack = async (files: Record<string, string>) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-miniapp-pkg-asar-'));
    for (const [file, content] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(dir, 'in', file)), { recursive: true });
      fs.writeFileSync(path.join(dir, 'in', file), content);
    }
    await asar.createPackage(path.join(dir, 'in'), path.join(dir, 'app.asar'));
    return path.join(dir, 'app.asar');
  };
  const page = '<link rel="stylesheet" href="styles/my%20app.css"><script src="./main.js"></script>';
  checkMiniAppArchive(await pack({ 'dist/index.html': page, 'dist/main.js': '1', 'dist/styles/my app.css': 'a{}' }));
  const noEntry = await pack({ 'index.html': page });
  assert.throws(() => checkMiniAppArchive(noEntry), /failed its check: dist\/index\.html is not in the packaged app/);
  const noAsset = await pack({ 'dist/index.html': page, 'dist/main.js': '1' });
  assert.throws(() => checkMiniAppArchive(noAsset), /loads files that are not in the packaged app: styles\/my%20app\.css/);
  const immediateExit = process.platform === 'win32' ? path.join(stubDir, 'quit.exe') : '/usr/bin/false';
  if (process.platform === 'win32') writeCliExecutable(immediateExit, 'process.exit(1);');
  await assert.rejects(launchMiniApp(immediateExit, { timeoutMs: 5_000 }), /failed its check: the app quit right after starting/);
  // Both failures can be handed to the agent, with wording that brings the Electron guidance.
  assert.ok(miniAppCheckFixable(new MiniAppCheckError('x').message) && !miniAppCheckFixable('Preflight failed'));
  assert.ok(miniAppSyncFixable('MINI_APP_NOT_NATIVE') && !miniAppSyncFixable('MINI_APP_SECRET') && !miniAppSyncFixable(null));
  const request = miniAppFixPrompt('Keep bun.lock only; remove package-lock.json.');
  assert.match(request, /remove package-lock\.json/);
  assert.equal(installedAppAuthoringIntent(request).nativeRuntimeRequested, 'electron');
  assert.equal(installedAppAuthoringIntent(request).cliSdkRequired, true);
  assert.equal(installedAppAuthoringIntent(request).cortexHostAiRequested, false);
  assert.ok(miniAppSyncFixable('MINI_APP_CORTEX_AI_ONLY'));

  // ── Expanding to Electron or a DMG brings the CLI SDK, with or without a word about AI ──
  for (const message of ['expand this app to electron', 'extend to electron', 'turn this app into a desktop app', 'convert this app into a native app', 'package this app as a standalone dmg']) {
    const intent = installedAppAuthoringIntent(message);
    assert.ok(intent.nativeRuntimeRequested && intent.cliSdkRequired, message);
    const prompt = installedAppAuthoringSystemPrompt(message);
    assert.match(prompt, /Vendor the bundled SDK from /, message);
    assert.doesNotMatch(prompt, /storage\.\*, llm\.invoke/, message);
  }
  assert.equal(installedAppAuthoringIntent('expand this app to electron, use the AI of cortex').cliSdkRequired, false, 'Cortex-hosted AI stays when asked for');
  assert.equal(installedAppAuthoringIntent('expand this app to tauri').cliSdkRequired, false);
  assert.equal(installedAppAuthoringIntent('install as app on my mac').cliSdkRequired, false, 'Install as app stays hosted');

  // A plain HTML app becomes a project in Cortex's native layout.
  const pkg = miniAppPackageJson(kit, null) as Record<string, any>;
  assert.equal(pkg.packageManager, 'bun@1.3.14');
  assert.equal(pkg.scripts['cortex:build'], 'bun scripts/cortex-build.cjs');
  assert.equal(pkg.scripts['cortex:run'], 'electron .');
  assert.equal(pkg.devDependencies.electron, '45.0.0');
  assert.match(pkg.scripts['dist:mac'], /^bun run cortex:build && electron-builder --mac dmg .*--publish never$/, 'the kit never publishes by itself');
  assert.match(pkg.scripts['dist:win'], /--win nsis --x64/);
  assert.equal(pkg.main, 'electron/main.cjs');
  assert.deepEqual(pkg.dependencies, { '@cortex/miniapp-cli-sdk': 'file:vendor/miniapp-cli-sdk' }, 'the CLI SDK is packaged into the app');
  assert.deepEqual(miniAppPackageJson(kit, pkg), pkg, 'generating twice changes nothing');
  // An existing project keeps what is its own.
  const own = miniAppPackageJson(kit, { name: 'mine', version: '2.0.0', scripts: { 'cortex:build': 'vite build', test: 'bun test' }, devDependencies: { electron: '45.1.0', vite: '6.0.0' }, trustedDependencies: ['esbuild'] }) as Record<string, any>;
  assert.deepEqual([own.name, own.version, own.scripts['cortex:build'], own.scripts.test, own.devDependencies.electron, own.devDependencies.vite], ['mine', '2.0.0', 'vite build', 'bun test', '45.1.0', '6.0.0']);
  assert.deepEqual(own.trustedDependencies, ['esbuild', 'electron']);
  const configFile = path.join(stateDir, 'builder.config.cjs');
  fs.writeFileSync(configFile, files[MINI_APP_KIT_CONFIG]);
  // Accented names: the bundle name must be in the form electron-builder gives the helper apps.
  const accented = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-miniapp-name-')), MINI_APP_KIT_CONFIG);
  fs.writeFileSync(accented, miniAppManagedFiles({ slug: 'cafe-noel', productName: 'Café noël', entry: 'index.html' })[MINI_APP_KIT_CONFIG]);
  const bundleName = execFileSync('node', ['-p', `require(${JSON.stringify(accented)}).mac.extendInfo.CFBundleName`], { encoding: 'utf8' }).trim();
  assert.equal(bundleName, 'Café noël'.normalize('NFD'));
  fs.rmSync(path.dirname(accented), { recursive: true, force: true });
  const config = JSON.parse(execFileSync('node', ['-e', `process.env.MINIAPP_VERSION='1.2.3';const c=require(${JSON.stringify(configFile)});console.log(JSON.stringify({appId:c.appId,dmg:c.dmg.artifactName,nsis:c.nsis.artifactName,version:c.extraMetadata.version,identity:c.mac.identity}))`], { encoding: 'utf8' }));
  assert.deepEqual(config, { appId: 'app.cortex.miniapp.expense-pilot-a1b2c3', dmg: 'expense-pilot-a1b2c3-${version}-mac-${arch}.${ext}', nsis: 'expense-pilot-a1b2c3-${version}-win-${arch}.${ext}', version: '1.2.3', identity: null });
  // Signed: Developer ID + notarization with the key Builder keeps in CORTEX_SIGNING_DIR.
  const signingDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-miniapp-pkg-signing-'));
  fs.writeFileSync(path.join(signingDir, 'notary.env'), 'NOTARY_P8=AuthKey.p8\nNOTARY_KEY_ID=KEY1234567\nNOTARY_ISSUER_ID=issuer-uuid-1\n');
  const signedConfig = JSON.parse(execFileSync('node', ['-e', `const c=require(${JSON.stringify(configFile)});console.log(JSON.stringify({mac:c.mac,key:process.env.APPLE_API_KEY,id:process.env.APPLE_API_KEY_ID,issuer:process.env.APPLE_API_ISSUER}))`], { encoding: 'utf8', env: { ...process.env, MINIAPP_SIGNED: '1', CORTEX_SIGNING_DIR: signingDir } }));
  assert.equal(signedConfig.mac.notarize, true);
  assert.equal(signedConfig.mac.hardenedRuntime, true);
  assert.equal('identity' in signedConfig.mac, false, 'a signed release lets electron-builder find the Developer ID identity');
  assert.deepEqual([signedConfig.key, signedConfig.id, signedConfig.issuer], [path.join(signingDir, 'AuthKey.p8'), 'KEY1234567', 'issuer-uuid-1']);
  assert.throws(() => execFileSync('node', ['-e', `require(${JSON.stringify(configFile)})`], { env: { ...process.env, MINIAPP_SIGNED: '1', CORTEX_SIGNING_DIR: '' }, stdio: 'pipe' }), /no signing folder/);
  fs.rmSync(signingDir, { recursive: true, force: true });
  assert.match(files['.github/workflows/cortex-release-windows.yml'], /builder_source_release/);
  assert.match(files['.github/workflows/cortex-release-windows.yml'], /dist-electron\/\*-win-x64\.exe/);

  // ── Target and plan ──
  const targetId = miniAppTargetId('gen:expense-pilot-a1b2c3', kit.slug);
  assert.equal(isMiniAppTargetId(targetId), true);
  assert.equal(isMiniAppTargetId('cortex'), false);
  assert.equal(miniAppTargetId('gen:x', 'x'), miniAppTargetId('gen:x', 'x'), 'target ids are stable');
  const target = buildMiniAppTarget({ targetId, slug: kit.slug, displayName: 'Expense Pilot', version: '1.0.0', hostPlatform: 'darwin' });
  assert.equal(targetBuildsInCloud(target), true, 'a mini app can build its Windows installer on GitHub Actions');
  assert.equal(target.artifacts[0].name, miniAppDmgName(kit.slug, '1.0.0', 'arm64'));
  assert.equal(miniAppExeName(kit.slug, '1.0.0'), 'expense-pilot-a1b2c3-1.0.0-win-x64.exe');
  const plan = buildReleasePlan({ target, workspace: '/tmp/ws', tag: 'v1.0.0', commit: 'a'.repeat(40), sourceRepo: 'me/app', publishRepo: 'me/app', publishTarget: 'main', signed: false, buildDmg: false });
  assert.equal(plan.tagPrefix, 'v');
  assert.equal(plan.identityGate, null);
  assert.deepEqual(plan.buildSteps.map((step) => [step.command, ...step.args].join(' ')), ['bun install --frozen-lockfile', 'bun run dist:mac --arm64 --x64']);
  assert.deepEqual(plan.buildSteps[1].signedEnv, { MINIAPP_SIGNED: '1', CSC_IDENTITY_AUTO_DISCOVERY: 'true' }, 'signing is opt-in through the plan');
  assert.deepEqual(target.artifacts.map((artifact) => artifact.name), [miniAppDmgName(kit.slug, '1.0.0', 'arm64'), miniAppDmgName(kit.slug, '1.0.0', 'x64')], 'both architectures by default');
  const intel = buildMiniAppTarget({ targetId, slug: kit.slug, displayName: 'Expense Pilot', version: '1.0.0', macArch: 'x64', hostPlatform: 'darwin' });
  assert.deepEqual(intel.artifacts.map((artifact) => artifact.name), [miniAppDmgName(kit.slug, '1.0.0', 'x64')]);
  assert.deepEqual(buildReleasePlan({ target: intel, workspace: '/tmp/ws', tag: 'v1.0.0', commit: 'a'.repeat(40), sourceRepo: 'me/app', publishRepo: 'me/app', publishTarget: 'main', signed: true, buildDmg: false, macArch: 'x64' }).buildSteps[1].args, ['run', 'dist:mac', '--x64']);
  assert.equal(plan.buildSteps[1].env?.MINIAPP_VERSION, '1.0.0');

  // The physical Windows run uses the same driver, but must never invoke dist:mac.
  // Keep the Mac assertions above on every host; select host-owned recipes explicitly.
  for (const runtime of ['electron', 'tauri'] as const) {
    const windows = buildMiniAppTarget({ targetId, slug: kit.slug, displayName: 'Expense Pilot', version: '1.0.0', macArch: 'arm64', runtime, hostPlatform: 'win32' });
    const windowsPlan = buildReleasePlan({ target: windows, workspace: '/tmp/ws', tag: 'v1.0.0', commit: 'a'.repeat(40), sourceRepo: 'me/app', publishRepo: 'me/app', publishTarget: 'main', signed: false, buildDmg: false });
    assert.deepEqual(windowsPlan.buildSteps[1].args, ['run', 'dist:win']);
    assert.equal(windowsPlan.buildSteps[1].signedEnv, undefined);
    assert.deepEqual(windows.artifacts.map((artifact) => {
      assert.equal(artifact.kind, 'file');
      return [artifact.name, artifact.kind === 'file' ? artifact.path : null];
    }), [[miniAppExeName(kit.slug, '1.0.0'), `${runtime === 'tauri' ? 'dist-tauri' : 'dist-electron'}/${miniAppExeName(kit.slug, '1.0.0')}`]]);
    assert.deepEqual(windows.preflight.hostPlatforms, ['win32']);
    assert.equal(windows.release.install.assetName, 'install.ps1');
    assert.ok(windows.preflight.requiredCommands.some((command) => command.command === 'node'));
  }
  const { windowsMiniAppEnv } = await import('../lib/builder/miniapps/windows-local');
  const projectEnv = windowsMiniAppEnv();
  for (const secret of ['GH_TOKEN', 'GITHUB_TOKEN', 'CORTEX_HOST_TOKEN', 'CORTEX_BUILDER_STATE_DIR', 'CORTEX_DATA_DIR']) {
    assert.equal(projectEnv[secret], undefined, `${secret} never reaches the project build`);
  }

  // ── Install scripts: uploaded beside the DMG, referenced by the install commands ──
  const installers = bundledAssetArtifacts(target);
  assert.deepEqual(installers.map((asset) => [asset.key, asset.uploadName]), [['install', 'install.sh'], ['install.ps1', 'install.ps1']]);
  for (const asset of installers) {
    // Release-plan paths are for Git Bash; filesystem readback uses host paths.
    const nativePath = process.platform === 'win32' ? asset.path.replace(/^\/([a-z])\//i, (_, drive: string) => `${drive}:/`) : asset.path;
    assert.equal(fs.existsSync(nativePath), true, `${asset.uploadName} is bundled`);
  }
  const { resolveBash } = await import('../lib/cortex-develop-source');
  const bash = resolveBash();
  assert.ok(bash, 'the production Git Bash resolver finds a usable shell');
  execFileSync(bash, ['-n', installers[0].path]);
  const result = { targetId, repo: 'me/app', tag: 'v1.0.0', private: false, assets: {} } as never;
  const install = target.release.install;
  const publicCommands = installCommands(result, { tagPrefix: 'v', publicRepoEnv: install.publicRepoEnv, sourceRepoEnv: install.sourceRepoEnv, versionEnv: install.versionEnv, assetName: install.assetName });
  assert.match(publicCommands.pinned, /releases\/download\/v1\.0\.0\/install\.sh' \| MINIAPP_PUBLIC_REPO='me\/app' MINIAPP_VERSION='v1\.0\.0' bash/);
  assert.match(miniAppWindowsInstallCommand('me/app', 'v1.0.0'), /MINIAPP_PUBLIC_REPO='me\/app'.*install\.ps1' \| iex$/);

  // ── In place: the app folder gets the packaging files and becomes the repository ──
  const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  const refused = (code: string) => (error: unknown) => error instanceof MiniAppSourceError && error.code === code;
  fs.writeFileSync(path.join(project, 'index.html'), '<!doctype html><title>Expense Pilot</title>');
  fs.mkdirSync(path.join(project, 'assets'));
  fs.writeFileSync(path.join(project, 'assets', 'logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  fs.writeFileSync(path.join(project, '.gitignore'), 'scratch/\n');
  fs.writeFileSync(path.join(project, '.env'), 'SECRET=must-not-be-committed');
  // Cortex's own folder marker holds a local path: it stays on this Mac.
  fs.writeFileSync(path.join(project, '.config.cortex.json'), '{"path":"/Users/someone/app"}');
  fs.writeFileSync(path.join(project, 'notary.p8'), 'must-not-be-committed');
  fs.mkdirSync(path.join(project, 'node_modules'));
  fs.writeFileSync(path.join(project, 'node_modules', 'dep.js'), 'x');
  const first = await prepareMiniAppSource(project, kit);
  assert.equal(first.changed, true);
  assert.equal(first.dir, fs.realpathSync(project), 'the app folder itself is the source');
  const tracked = git(first.dir, 'ls-files').split('\n').sort();
  assert.deepEqual(tracked, ['.github/workflows/cortex-release-windows.yml', '.gitignore', ...storeFiles, 'assets/logo.svg', 'bun.lock', MINI_APP_KIT_CONFIG, ...(process.platform === 'darwin' ? ['cortex-icon.png'] : []), 'electron/cortex-cli.cjs', 'electron/cortex-computer-indicator.cjs', 'electron/main.cjs', 'electron/preload.cjs', 'index.html', 'package.json', 'scripts/cortex-build.cjs', ...sdkVendored].sort());
  assert.match(fs.readFileSync(path.join(project, '.gitignore'), 'utf8'), /^scratch\/\n[\s\S]*node_modules\//, 'the app keeps its own ignore rules');
  assert.equal(fs.existsSync(path.join(project, 'node_modules', 'dep.js')), true, 'installed dependencies are left alone');
  assert.equal(git(project, 'remote'), '', 'preparing adds no remote');
  // cortex:build turns the app's files, and only those, into dist/.
  execFileSync('node', ['scripts/cortex-build.cjs'], { cwd: project });
  assert.deepEqual(fs.readdirSync(path.join(project, 'dist')).sort(), ['assets', ...(process.platform === 'darwin' ? ['cortex-icon.png'] : []), 'index.html']);
  const second = await prepareMiniAppSource(project, kit);
  assert.equal(second.changed, false, 'an unchanged project stays at the same commit');
  assert.equal(second.commit, first.commit);
  if (process.platform === 'darwin') {
    // The chosen icon becomes the release icon, and changing it is a new commit.
    const defaultIcon = fs.readFileSync(path.join(project, 'cortex-icon.png'));
    const recolored = await prepareMiniAppSource(project, { ...kit, icon: { background: '#0f766e', accent: '#ffffff', glyph: 'ÉÀ', symbol: 'letters' } });
    assert.notEqual(recolored.commit, first.commit);
    assert.notDeepEqual(fs.readFileSync(path.join(project, 'cortex-icon.png')), defaultIcon);
    assert.equal((await prepareMiniAppSource(project, kit)).changed, false, 'a sync without a chosen icon keeps the committed one');
  }
  // The shell is the app's own once written; the release config is Builder's.
  fs.appendFileSync(path.join(project, 'electron', 'main.cjs'), '// mine\n');
  fs.writeFileSync(path.join(project, MINI_APP_KIT_CONFIG), 'edited');
  const third = await prepareMiniAppSource(project, kit);
  assert.notEqual(third.commit, first.commit, 'an edit becomes a new commit');
  assert.match(fs.readFileSync(path.join(project, 'electron', 'main.cjs'), 'utf8'), /\/\/ mine/);
  assert.notEqual(fs.readFileSync(path.join(project, MINI_APP_KIT_CONFIG), 'utf8'), 'edited');

  // What must not reach GitHub is refused and left unstaged.
  fs.symlinkSync('/etc/hosts', path.join(project, 'hosts-link'));
  await assert.rejects(prepareMiniAppSource(project, kit), refused('MINI_APP_SYMLINK'));
  assert.equal(git(project, 'diff', '--cached', '--name-only'), '');
  fs.rmSync(path.join(project, 'hosts-link'));
  git(project, 'add', '-f', '.env');
  await assert.rejects(prepareMiniAppSource(project, kit), refused('MINI_APP_SECRET'));
  assert.equal(git(project, 'diff', '--cached', '--name-only'), '', 'a refused secret is unstaged');
  await assert.rejects(prepareMiniAppSource(os.homedir(), kit), refused('MINI_APP_FOLDER_TOO_BROAD'));

  // An Electron project in the native layout is packaged as it is; others are told what to change.
  const native = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-miniapp-pkg-owned-'));
  fs.writeFileSync(path.join(native, 'index.html'), '<title>x</title>');
  fs.writeFileSync(path.join(native, 'package.json'), JSON.stringify({ scripts: { start: 'electron .' } }));
  await assert.rejects(prepareMiniAppSource(native, kit), refused('MINI_APP_NOT_NATIVE'));
  assert.equal(fs.existsSync(path.join(native, '.git')), false, 'a refused project is not touched');
  fs.mkdirSync(path.join(native, 'electron'));
  fs.writeFileSync(path.join(native, 'electron', 'main.cjs'), '// the project main\n');
  fs.writeFileSync(path.join(native, 'package.json'), JSON.stringify({ name: 'x', main: 'electron/main.cjs', packageManager: 'bun@1.3.14', scripts: { 'cortex:build': 'bun build.js', 'cortex:run': 'electron .' }, devDependencies: { electron: '45.2.0' } }));
  await prepareMiniAppSource(native, kit);
  assert.equal(fs.readFileSync(path.join(native, 'electron', 'main.cjs'), 'utf8'), '// the project main\n');
  assert.equal(fs.existsSync(path.join(native, 'scripts', 'cortex-build.cjs')), false, 'nothing is scaffolded into an existing project');
  fs.rmSync(native, { recursive: true, force: true });

  // ── A Tauri project: packaged by its own script, with no Electron files added ──
  const tauriDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-miniapp-pkg-tauri-'));
  const tauriWrite = (file: string, content: string) => { fs.mkdirSync(path.dirname(path.join(tauriDir, file)), { recursive: true }); fs.writeFileSync(path.join(tauriDir, file), content); };
  tauriWrite('index.html', '<title>t</title>');
  tauriWrite('package.json', JSON.stringify({ name: 't', packageManager: 'bun@1.3.14', scripts: { 'cortex:build': 'bun build.js', 'cortex:run': 'tauri dev' }, devDependencies: { '@tauri-apps/cli': '^2.1.0' } }));
  tauriWrite('src-tauri/tauri.conf.json', JSON.stringify({ identifier: 'x.y.z', build: { frontendDist: '../dist' } }));
  await assert.rejects(prepareMiniAppSource(tauriDir, kit), refused('MINI_APP_NOT_NATIVE'), 'an inexact CLI, no Cargo files');
  tauriWrite('package.json', JSON.stringify({ name: 't', packageManager: 'bun@1.3.14', scripts: { 'cortex:build': 'bun build.js', 'cortex:run': 'tauri dev' }, devDependencies: { '@tauri-apps/cli': '2.1.0' } }));
  tauriWrite('src-tauri/Cargo.toml', '[package]\nname = "t"\n');
  tauriWrite('src-tauri/Cargo.lock', '# lock\n');
  tauriWrite('page.js', 'window.cortexApp.llm.invoke({})');
  const tauri = await prepareMiniAppSource(tauriDir, kit);
  const tauriFiles = git(tauriDir, 'ls-files').split('\n');
  assert.ok(tauriFiles.includes('scripts/cortex-tauri-dist.cjs') && tauriFiles.includes('.github/workflows/cortex-release-windows.yml') && tauriFiles.includes('appstore/cortex-app.json'));
  assert.ok(!tauriFiles.some((file) => file.startsWith('electron/') || file === MINI_APP_KIT_CONFIG || file.startsWith('vendor/')), 'no Electron files in a Tauri project');
  assert.equal(JSON.parse(fs.readFileSync(path.join(tauriDir, 'package.json'), 'utf8')).scripts['dist:mac'], 'bun scripts/cortex-tauri-dist.cjs --mac');
  assert.match(fs.readFileSync(path.join(tauriDir, 'scripts/cortex-tauri-dist.cjs'), 'utf8'), /const TOOLCHAIN = "1\.92\.0"/);
  assert.match(fs.readFileSync(path.join(tauriDir, '.github/workflows/cortex-release-windows.yml'), 'utf8'), /dtolnay\/rust-toolchain@1\.92\.0/);
  const tauriTarget = buildMiniAppTarget({ targetId, slug: kit.slug, displayName: 'T', version: '1.0.0', macArch: 'arm64', runtime: 'tauri', hostPlatform: 'darwin' });
  assert.equal((tauriTarget.artifacts[0] as { path: string }).path, `dist-tauri/${miniAppDmgName(kit.slug, '1.0.0', 'arm64')}`);
  assert.ok(tauriTarget.build.steps.some((step) => step.args.includes('dist:mac')));
  assert.ok(tauriTarget.preflight.requiredFiles.includes('src-tauri/Cargo.lock') === false && tauriTarget.preflight.requiredFiles.includes('scripts/cortex-tauri-dist.cjs'));
  assert.match(fs.readFileSync(path.join(tauriDir, 'scripts/cortex-tauri-dist.cjs'), 'utf8'), /mainBinaryName: PRODUCT/, 'the executable is named after the app, as installers expect');
  // The templates must be bundled with Cortex, or a packaged Builder cannot sync a Tauri app.
  const copyAssets = fs.readFileSync(path.join(process.cwd(), 'electron', 'copy-assets.mjs'), 'utf8');
  assert.match(copyAssets, /'miniapp-kit', 'release-windows-tauri\.yml'/);
  assert.match(copyAssets, /'miniapp-kit', 'tauri', 'dist\.cjs'/);
  // A Tauri app's frontend is judged from dist/: a page naming a missing script fails the check.
  const { checkTauriFrontend } = await import('../lib/builder/miniapps/smoke');
  const dist = path.join(tauriDir, 'dist');
  fs.mkdirSync(dist);
  fs.writeFileSync(path.join(dist, 'index.html'), '<script src="app.js"></script>');
  assert.throws(() => checkTauriFrontend(dist), /app\.js/);
  fs.writeFileSync(path.join(dist, 'app.js'), '');
  checkTauriFrontend(dist);
  fs.rmSync(dist, { recursive: true });
  assert.equal((await prepareMiniAppSource(tauriDir, kit)).commit, tauri.commit, 'a second sync of a Tauri app changes nothing');
  fs.rmSync(tauriDir, { recursive: true, force: true });

  // ── AI must keep working without Cortex ──
  const ai = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-miniapp-pkg-ai-'));
  const write = (file: string, content: string) => { fs.mkdirSync(path.dirname(path.join(ai, file)), { recursive: true }); fs.writeFileSync(path.join(ai, file), content); };
  write('index.html', '<script>window.cortexApp.llm.invoke({})</script>');
  await assert.rejects(prepareMiniAppSource(ai, kit), refused('MINI_APP_CORTEX_AI_ONLY'));
  assert.deepEqual(fs.readdirSync(ai), ['index.html'], 'a refused app is not touched');
  write('index.html', '<script>window.miniAppCli ? window.miniAppCli.request("run", { prompt: "hi" }) : window.cortexApp.llm.invoke({})</script>');
  write('.gitignore', 'vendor/\n');
  await prepareMiniAppSource(ai, kit);
  assert.ok(git(ai, 'ls-files').includes('vendor/miniapp-cli-sdk/index.mjs'), 'ignore rules cannot drop the SDK');
  // A scaffold of the previous kit that was never edited is brought up to date.
  const previous = (file: string) => execFileSync('git', ['show', `abfca5d2:installer/miniapp-kit/${file}`], { encoding: 'utf8' });
  for (const file of ['electron/main.cjs', 'electron/preload.cjs', 'scripts/cortex-build.cjs']) write(file, previous(file));
  await prepareMiniAppSource(ai, kit);
  assert.match(fs.readFileSync(path.join(ai, 'electron/main.cjs'), 'utf8'), /registerMiniAppCli\(\)/);
  assert.match(fs.readFileSync(path.join(ai, 'electron/preload.cjs'), 'utf8'), /miniAppCli/);
  // An edited shell stays the app's own, and is reported when it does not serve the page.
  write('electron/main.cjs', '// mine, without the CLI\n');
  await assert.rejects(prepareMiniAppSource(ai, kit), refused('MINI_APP_CORTEX_AI_ONLY'));
  fs.rmSync(ai, { recursive: true, force: true });

  // ── Release workspace: a clean clone at the commit, tagged there only, and artifact validation ──
  const workspace = await prepareMiniAppWorkspace(targetId, project, third.commit, 'v1.0.0');
  assert.equal(git(workspace, 'rev-parse', 'v1.0.0'), third.commit);
  assert.equal(git(workspace, 'rev-parse', 'HEAD'), third.commit);
  assert.equal(git(workspace, 'status', '--porcelain'), '', 'the build starts from a clean tree');
  assert.equal(git(project, 'tag'), '', 'the app repository is not tagged');
  const dmg = miniAppDmgName(kit.slug, '1.0.0', 'x64');
  assert.throws(() => validateArtifacts(intel, workspace, false, 'x64'), /not produced by the build/);
  fs.mkdirSync(path.join(workspace, 'dist-electron'));
  // The build copies the declared artifact to the workspace root under its final name.
  fs.writeFileSync(path.join(workspace, dmg), 'dmg-bytes');
  assert.deepEqual(validateArtifacts(intel, workspace, false, 'x64').map((artifact) => artifact.uploadName), [dmg]);
  fs.rmSync(path.join(workspace, dmg));
  fs.symlinkSync('/etc/hosts', path.join(workspace, dmg));
  assert.throws(() => validateArtifacts(intel, workspace, false, 'x64'), /symlinked artifact/);

  // ── "Install as app" renames the source key; Builder keeps the repository and release ──
  const { builderState, targetRecord } = await import('../lib/builder/store');
  const { miniAppContext } = await import('../lib/builder/miniapps/sync');
  const { writeInstalledAppsIndexForTest } = await import('../lib/installed-apps/store');
  builderState();
  fs.writeFileSync(path.join(stateDir, 'miniapps.json'), JSON.stringify({ version: 1, apps: [{ id: 'tally-aaaaaa', name: 'Tally', template: 'blank', idea: 'x', path: named, createdAt: new Date().toISOString() }] }));
  const before = miniAppContext('gen:tally-aaaaaa').targetId;
  targetRecord(before).sourceSync = { commit: 'c'.repeat(40) } as never;
  const hash = 'a'.repeat(64);
  const now = new Date().toISOString();
  const appId = '0a1b2c3d-1111-4222-8333-444455556666';
  writeInstalledAppsIndexForTest({ version: 1, apps: [{ id: appId, title: 'Tally', snapshotHash: hash, grant: { level: 1, hash }, source: { path: entryFile, provider: 'codex', slug: 's', sessionId: 'x' }, installedAt: now, updatedAt: now }] } as never);
  assert.equal(miniAppContext(`app:${appId}`).targetId, before, 'the installed app still owns its Builder record');
  // A record made while the app was only known as installed stays reachable.
  targetRecord(before).sourceSync = null as never;
  const asInstalled = miniAppTargetId(`app:${appId}`, miniAppKeySlug({ ...source, key: `app:${appId}` }));
  targetRecord(asInstalled).sourceSync = { commit: 'd'.repeat(40) } as never;
  assert.equal(miniAppContext(`app:${appId}`).targetId, asInstalled);

  // ── The Sync step reports what the folder holds beyond the last push ──
  const { miniAppLocalState } = await import('../lib/builder/miniapps/sync');
  git(named, 'init', '-q');
  git(named, 'add', '-A');
  git(named, '-c', 'user.name=t', '-c', 'user.email=t@t.invalid', 'commit', '-qm', 'synced');
  const pushed = git(named, 'rev-parse', 'HEAD');
  assert.deepEqual(await miniAppLocalState(`app:${appId}`), { head: pushed, dirtyFiles: 0 });
  fs.writeFileSync(path.join(named, 'notes.txt'), 'not pushed yet');
  assert.deepEqual(await miniAppLocalState(`app:${appId}`), { head: pushed, dirtyFiles: 1 });
  fs.rmSync(path.join(named, 'notes.txt'));

  // ── Uninstalling keeps the project listed, with what Builder recorded for it ──
  const { forgetMiniAppFolder, keepUninstalledMiniApp, listMiniAppSources } = await import('../lib/builder/mini-apps');
  const installedRecord = { id: appId, title: 'Tally', source: { path: entryFile, provider: 'codex', slug: 's', sessionId: 'x' } };
  writeInstalledAppsIndexForTest({ version: 1, apps: [] } as never);
  keepUninstalledMiniApp(installedRecord);
  const kept = listMiniAppSources().find((item) => item.path === named)!;
  assert.deepEqual([kept.key, kept.name, kept.entry, kept.installedAppId], ['gen:tally-aaaaaa', 'Tally', entryFile, null]);
  assert.equal(miniAppContext(kept.key).targetId, asInstalled, 'the record made while installed is still the app’s');
  // An app Builder never listed, whose page is not index.html.
  const loose = fs.mkdtempSync(path.join(project, 'loose-'));
  const loosePage = path.join(loose, 'dashboard.html');
  fs.writeFileSync(loosePage, '<!doctype html><title>Loose page</title>');
  forgetMiniAppFolder(loose); // dismissed earlier; uninstalling lists it again
  const looseId = '1a1b2c3d-1111-4222-8333-444455556666';
  keepUninstalledMiniApp({ id: looseId, title: 'Dashboard', source: { path: loosePage, provider: 'claude', slug: 'l', sessionId: 'y' } });
  const listedLoose = listMiniAppSources().find((item) => item.path === loose)!;
  assert.deepEqual([listedLoose.kind, listedLoose.name, listedLoose.entry, listedLoose.origin?.sessionId], ['generated', 'Dashboard', loosePage, 'y']);
  const looseRecord = miniAppTargetId(`app:${looseId}`, miniAppKeySlug({ ...source, key: `app:${looseId}` }));
  targetRecord(looseRecord).sourceSync = { commit: 'e'.repeat(40) } as never;
  assert.equal(miniAppContext(listedLoose.key).targetId, looseRecord);
  // Nothing to keep once the page is gone (the app was deleted with its folder).
  fs.rmSync(loose, { recursive: true, force: true });
  keepUninstalledMiniApp({ id: looseId, title: 'Dashboard', source: { path: loosePage, provider: 'claude', slug: 'l', sessionId: 'y' } });
  assert.equal(listMiniAppSources().some((item) => item.path === loose), false);

  console.log('verify:builder-miniapp-package ok');
}

main().catch((error) => { console.error(error); process.exit(1); }).finally(() => {
  for (const dir of [stateDir, stubDir, project]) fs.rmSync(dir, { recursive: true, force: true });
});
