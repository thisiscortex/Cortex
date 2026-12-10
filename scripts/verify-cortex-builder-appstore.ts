// Verifier for the Cortex Builder add-on (lib/builder/*, app/api/builder/*).
//
// Hermetic: every path the add-on writes is redirected into a temporary
// directory before lib/builder is imported, so running this never touches the
// developer's real GitHub token, jobs or clones.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { assertPrivateState } from '../lib/private-state';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-builder-verify-'));
const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-builder-project-'));
const workspaceDir = path.join(stateDir, 'workspace');
const callbotWorkspaceDir = path.join(stateDir, 'callbot-workspace');

process.env.CORTEX_BUILDER_STATE_DIR = stateDir;
process.env.CORTEX_PROJECT_DIR = projectDir;
process.env.CORTEX_DEVELOP_WORKSPACE = workspaceDir;
process.env.CALLBOT_DEVELOP_WORKSPACE = callbotWorkspaceDir;

const read = (relative: string) => fs.readFileSync(path.join(root, relative), 'utf8');

function settings(installed: boolean): void {
  fs.writeFileSync(
    path.join(projectDir, 'settings.json'),
    JSON.stringify({ installedProducts: installed ? { 'cortex-builder': true } : {} }),
  );
}

try {
  // ── Catalog ──────────────────────────────────────────────────
  const { BUNDLED_APP_STORE_PRODUCTS, CORTEX_BUILDER_PRODUCT_ID, KNOWN_PRODUCT_IDS } =
    await import('../lib/appstore');
  const listing = BUNDLED_APP_STORE_PRODUCTS.find((product) => product.id === CORTEX_BUILDER_PRODUCT_ID);
  assert.ok(listing, 'Cortex Builder must have bundled App Store metadata');
  assert.equal(listing.kind, 'addon', 'Cortex Builder runs inside Cortex now');
  assert.equal(listing.installer, 'flag', 'there is no separate application to build any more');
  assert.equal(listing.status, 'available');
  assert.ok(KNOWN_PRODUCT_IDS.has(CORTEX_BUILDER_PRODUCT_ID));
  assert.ok(fs.existsSync(path.join(root, 'public', 'cortex-builder-icon.png')));

  // The script-install route must no longer know about Cortex Builder, or an
  // install would try to build a .app that no longer exists.
  const installRoute = read('app/api/appstore/install/route.ts');
  assert.doesNotMatch(installRoute, /CORTEX_BUILDER_PRODUCT_ID/);
  assert.doesNotMatch(installRoute, /cortex-builder-installer/);
  assert.ok(!fs.existsSync(path.join(root, 'lib/cortex-builder-installer.ts')));
  assert.ok(!fs.existsSync(path.join(root, 'electron/cortex-builder-assistant-main.js')));
  assert.doesNotMatch(read('electron/main.js'), /cortex-builder-assistant/);

  // ── Release assets ship with Cortex, not with the build workspace ──
  for (const asset of [
    'release-macos-local.sh',
    'cortex-release-driver.sh',
    'install.sh',
    'build-installer.sh',
    path.join('installer', 'CortexInstaller.swift'),
    path.join('installer', 'runtime-preflight.sh'),
    path.join('assets', 'cortex_logo.png'),
    path.join('assets', 'icon.png'),
    path.join('installer', 'ci', 'release.yml'),
    path.join('installer', 'ci', 'release-windows.yml'),
  ]) {
    assert.ok(fs.existsSync(path.join(root, asset)), `release asset missing from the repository: ${asset}`);
  }
  // ── GitHub Actions release workflows ──
  {
    const ci = await import('../lib/builder/ci');
    const copyAssets = read('electron/copy-assets.mjs');
    for (const workflow of ci.CI_WORKFLOWS) {
      const template = read(workflow.template);
      assert.ok(copyAssets.includes(path.basename(workflow.template)), `${workflow.template} must be bundled by copy-assets`);
      assert.ok(!/thisiscortex|cortex-ai-sessions-dist/.test(template), `${workflow.file} template must not name Cortex's own repositories`);
      assert.ok(!/verify-installer-sync|--required/.test(template), `${workflow.file} template must not require Cortex-only secrets or sync`);
      assert.match(template, /HAS_DIST_TOKEN/, `${workflow.file} must treat the distribution mirror as optional`);
      assert.match(template, /SENTRY_AUTH_TOKEN != ''/, `${workflow.file} must treat Sentry as optional`);
    }
    // Only Builder's own workflow files may be synced.
    const workflowRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-builder-ci-'));
    fs.mkdirSync(path.join(workflowRoot, '.github', 'workflows'), { recursive: true });
    ci.assertWorkflowsAllowed(workflowRoot);
    fs.writeFileSync(path.join(workflowRoot, '.github', 'workflows', 'release.yml'), 'x');
    ci.assertWorkflowsAllowed(workflowRoot);
    fs.writeFileSync(path.join(workflowRoot, '.github', 'workflows', 'verify-windows.yml'), 'x');
    assert.deepEqual(ci.foreignWorkflowFiles(workflowRoot), ['verify-windows.yml']);
    assert.throws(() => ci.assertWorkflowsAllowed(workflowRoot), (error: { code?: string }) => error.code === 'WORKFLOWS_NOT_ALLOWED');
    // GitHub's workflow-permission rejection becomes an actionable, coded error.
    const refused = ci.explainWorkflowPushRejection(new Error('refusing to allow an OAuth App to create or update workflow `.github/workflows/release.yml` without `workflow` scope'), 'gh-cli') as { code?: string; message: string };
    assert.equal(refused.code, 'WORKFLOW_PUSH_REFUSED');
    assert.match(refused.message, /"workflow" scope/);
    assert.match(refused.message, /Grant permissions/);
    // git itself only says "git exited with 1"; the reason is on stderr.
    const viaStderr = ci.explainWorkflowPushRejection(Object.assign(new Error('git exited with 1'), { stderr: ' ! [remote rejected] main -> main (refusing to allow an OAuth App to create or update workflow `.github/workflows/release.yml` without `workflow` scope)' }), 'gh-cli') as { code?: string } | null;
    assert.equal(viaStderr?.code, 'WORKFLOW_PUSH_REFUSED');
    assert.equal(ci.explainWorkflowPushRejection(new Error('connection reset'), 'pat'), null);
    fs.rmSync(workflowRoot, { recursive: true, force: true });
    const route = read('app/api/builder/ci/route.ts');
    assert.ok(!/dispatch|git\/refs|startCloud/.test(route + read('lib/builder/ci.ts')), 'the CI setup surface must not start GitHub Actions runs');
    // The runs Builder starts: the other platform's half of a release the user
    // already confirmed (Windows from a Mac, macOS from a Windows PC), and only
    // Builder's own release workflows, through one dispatch call site.
    const windowsCloud = read('lib/builder/windows-cloud.ts');
    const macosCloud = read('lib/builder/macos-cloud.ts');
    const cloudEngine = read('lib/builder/cloud-build.ts');
    assert.match(windowsCloud, /WINDOWS_WORKFLOW_FILE = 'release-windows\.yml'/);
    assert.match(macosCloud, /MACOS_WORKFLOW_FILE = 'release\.yml'/);
    assert.match(windowsCloud, /workflowFile: WINDOWS_WORKFLOW_FILE,/);
    assert.match(macosCloud, /workflowFile: MACOS_WORKFLOW_FILE,/);
    assert.equal((cloudEngine.match(/\/dispatches/g) || []).length, 1, 'only one dispatch call site');
    assert.match(cloudEngine, /actions\/workflows\/\$\{spec\.workflowFile\}\/dispatches/, 'Builder may only dispatch its own release workflows');
    for (const source of [windowsCloud, macosCloud, read('lib/builder/release.ts'), read('app/api/builder/job/route.ts')]) {
      assert.ok(!/\/dispatches/.test(source), 'no other module dispatches a workflow');
    }
    assert.match(read('lib/builder/release.ts'), /windowsHost && buildMacos && targetBuildsMacosInCloud\(target\)/, 'the macOS build starts only on a Windows PC whose release asked for it');
    assert.match(read('components/cortex-builder/useReleaseSetup.ts'), /const \[buildMacos, setBuildMacosState\] = useState\(false\)/, 'the macOS build starts off');
    // It starts only inside a confirmed build, and only when the user opted in
    // (it uses their Actions minutes).
    assert.match(read('lib/builder/release.ts'), /windows: buildWindows && targetBuildsWindowsInCloud\(target\)/, 'the Windows build starts only when the release asked for it');
    assert.match(read('lib/builder/confirmations.ts'), /startBuild\(pending\.kind \|\| 'patch', pending\.signed, pending\.buildDmg, target, pending\.buildWindows, pending\.macArch, Boolean\(pending\.buildMacos\)\)/, 'buildWindows and buildMacos ride the user-confirmed request');
    assert.match(read('components/cortex-builder/useReleaseSetup.ts'), /setBuildWindowsState\(stored\.buildWindows \?\? false\)/, 'the Windows build is off until the user chooses it');
    assert.match(read('components/cortex-builder/useReleaseSetup.ts'), /const \[buildWindows, setBuildWindowsState\] = useState\(false\)/, 'the Windows build starts off');
    // The workflows publish to the user's distribution repository, never to the
    // official one named in products/<id>/profile.json.
    for (const file of ['installer/ci/release.yml', 'installer/ci/release-windows.yml']) {
      const template = read(file);
      // Writing the user's repository into the installer's profile copy is the
      // one allowed mention; every other use would read the official one.
      const reads = template.replace(/^.*release\.distributionRepository = \$env:CORTEX_BUILDER_DIST_REPO.*$/m, '');
      assert.ok(!/release\.distributionRepository/.test(reads), `${file} must not read the official distribution repository`);
      assert.match(template, new RegExp(ci.DIST_REPO_PLACEHOLDER), `${file} must carry the distribution repository placeholder`);
      const rendered = ci.renderWorkflowTemplate(template, 'someone/cortex-ai-sessions-dist');
      assert.ok(!rendered.includes(ci.DIST_REPO_PLACEHOLDER) && rendered.includes('someone/cortex-ai-sessions-dist'));
    }
    assert.throws(() => ci.renderWorkflowTemplate('x', 'not a repo'));
    // The Windows workflow builds the .exe against the user's distribution
    // repository (it installs that repository's newest release).
    const windowsTemplate = read('installer/ci/release-windows.yml');
    assert.match(windowsTemplate, /release\.distributionRepository = \$env:CORTEX_BUILDER_DIST_REPO/);
    assert.match(windowsTemplate, /build-installer\.ps1 -Arch win-x64/);
    assert.match(windowsTemplate, /\$\{\{ env\.WIN_INSTALLER \}\}/);
    // Installers follow "Latest", which never names a prerelease.
    assert.equal((await import('../lib/cortex-develop-source')).CORTEX_BUILDER_TARGET.release.prerelease, false, 'Cortex Builder releases are stable so installers find them');
    assert.match(read('installer/ci/release.yml'), /workflow_dispatch:\s+inputs:\s+tag:/, 'the release workflow must be startable from the GitHub UI with a tag');
  }

  const releaseDriver = read('release-macos-local.sh');
  assert.match(releaseDriver, /PYAUTOGUI_PYTHON=\/nonexistent bun install --frozen-lockfile/,
    'release dependency setup must skip the optional GUI-bound PyAutoGUI venv');
  assert.match(read('setup.command'), /importlib\.util\.find_spec\('pyautogui'\)/,
    'setup readiness checks must not initialize PyAutoGUI against the window server');
  const copyAssets = read('electron/copy-assets.mjs');
  assert.match(copyAssets, /cortex-builder-assets/);
  assert.match(copyAssets, /release-macos-local\.sh/);
  assert.match(copyAssets, /cortex-release-driver\.sh/,
    'the generic release driver must ship as a bundled Builder asset, not read from the workspace');
  const { bundledReleaseFile } = await import('../lib/builder/process');
  assert.equal(
    bundledReleaseFile('release-macos-local.sh'),
    path.join(process.cwd(), 'release-macos-local.sh'),
  );
  assert.equal(
    bundledReleaseFile('cortex-release-driver.sh'),
    path.join(process.cwd(), 'cortex-release-driver.sh'),
  );

  // ── Tag arithmetic and redaction (pure) ──────────────────────
  const core = await import('../lib/builder/core');
  assert.equal(core.bumpTag([], 'patch'), 'cortex-v0.0.1');
  assert.equal(core.bumpTag(['cortex-v1.2.3'], 'patch'), 'cortex-v1.2.4');
  assert.equal(core.bumpTag(['cortex-v1.2.3'], 'minor'), 'cortex-v1.3.0');
  assert.equal(core.bumpTag(['cortex-v1.2.3'], 'major'), 'cortex-v2.0.0');
  assert.throws(() => core.normalizeRepository('../evil'));
  assert.equal(core.redact(`token ghp_${'a'.repeat(30)}`), 'token [REDACTED]');
  assert.equal(core.redact('secret=abc123xyz', ['abc123xyz']), 'secret=[REDACTED]');

  // ── MCP gating ───────────────────────────────────────────────
  settings(false);
  const mcp = await import('../lib/cortex-builder-mcp');
  assert.equal(mcp.cortexBuilderMcpSpawnSpec(), null, 'an uninstalled add-on must expose no MCP');

  settings(true);
  process.env.PORT = '3210';
  assert.equal(
    mcp.cortexBuilderMcpSpawnSpec(),
    null,
    'a stale installed flag without a Builder workspace must expose no MCP',
  );
  // Real checkout evidence on Windows includes .git/HEAD; an empty .git is stale.
  fs.mkdirSync(workspaceDir, { recursive: true });
  execFileSync('git', ['init', '-q'], { cwd: workspaceDir });
  const spec = mcp.cortexBuilderMcpSpawnSpec();
  assert.ok(spec, 'an installed add-on must expose an MCP spawn spec');
  assert.equal(spec.serverPath, path.join(process.cwd(), 'scripts', 'cortex-builder-mcp', 'server.mjs'));
  assert.equal(spec.env.CORTEX_BUILDER_BRIDGE_URL, 'http://127.0.0.1:3210');
  assert.ok(spec.env.CORTEX_BUILDER_BRIDGE_TOKEN.length >= 32);
  // The bridge token is not a GitHub credential, and no GitHub credential may
  // ride along into provider-visible MCP configuration.
  assert.doesNotMatch(JSON.stringify(spec), /gh[oprsu]_|github_pat_|accessToken/);
  assertPrivateState(path.join(stateDir, 'mcp-token'), 'file');
  assert.equal(
    mcp.cortexBuilderMcpSpawnSpec()?.env.CORTEX_BUILDER_BRIDGE_TOKEN,
    spec.env.CORTEX_BUILDER_BRIDGE_TOKEN,
    'the bridge token must be stable across spawns',
  );

  const codexArgs = mcp.codexCortexBuilderMcpArgs(spec);
  assert.ok(codexArgs.some((entry) => entry.includes('mcp_servers.cortex_builder.command')));
  assert.ok(codexArgs.some((entry) => entry.includes('CORTEX_BUILDER_BRIDGE_URL')));
  fs.rmSync(workspaceDir, { recursive: true, force: true });

  // ── Post-publish cleanup never fails a published release ──────
  {
    const { removeGeneratedOutput } = await import('../lib/builder/fsutil');
    const leftover = path.join(stateDir, 'generated-output');
    fs.mkdirSync(path.join(leftover, 'standalone'), { recursive: true });
    fs.writeFileSync(path.join(leftover, 'standalone', 'a.js'), 'x');
    assert.equal(removeGeneratedOutput(leftover), null);
    assert.ok(!fs.existsSync(leftover));
    assert.equal(removeGeneratedOutput(leftover), null, 'a missing directory is already clean');
    // A directory Finder keeps writing into: rmSync throws ENOTEMPTY.
    const realRm = fs.rmSync;
    fs.rmSync = (() => { throw Object.assign(new Error("ENOTEMPTY, Directory not empty: '/x/.next'"), { code: 'ENOTEMPTY' }); }) as typeof fs.rmSync;
    try {
      const warning = removeGeneratedOutput(path.join(stateDir, '.next'));
      assert.match(warning || '', /Could not remove \.next: ENOTEMPTY/);
    } finally {
      fs.rmSync = realRm;
    }
    // The candidate must never reset the build workspace while a build runs in it.
    {
      const store = await import('../lib/builder/store');
      const { proposeRelease } = await import('../lib/builder/release');
      const record = store.activeTargetRecord();
      const state = store.builderState();
      const saved = { repo: record.selectedRepo, candidate: record.currentCandidate, job: state.activeJob };
      const cached = { repo: 'octo/src', publishRepo: 'octo/dist', private: false, defaultBranch: 'main', latestTag: null, tag: 'cortex-v9.9.9', commit: 'a'.repeat(40), kind: 'patch' as const };
      // An unreachable clone URL: if the guard is missing, proposeRelease tries to clone and throws.
      record.selectedRepo = { id: 1, fullName: 'octo/src', private: true, defaultBranch: 'main', cloneUrl: 'https://127.0.0.1:1/octo/src.git' };
      record.currentCandidate = cached;
      state.activeJob = { id: 'running-job' } as never;
      try {
        assert.deepEqual(await proposeRelease('patch'), cached, 'a running build keeps its candidate and leaves the workspace alone');
        record.currentCandidate = null;
        await assert.rejects(() => proposeRelease('patch'), /A build is already running/);
      } finally {
        record.selectedRepo = saved.repo;
        record.currentCandidate = saved.candidate;
        state.activeJob = saved.job;
      }
    }
    assert.match(read('lib/builder/workspace.ts'), /async function cleanBuildWorkspace[\s\S]*attempt >= 4/,
      'the build workspace clean must retry when Finder writes into a directory being removed');
    const releaseSource = read('lib/builder/release.ts');
    assert.match(releaseSource, /for \(const warning of cleanupSuccessfulWorkspace/,
      'a leftover build directory is logged, never thrown after the release is published');
    assert.doesNotMatch(releaseSource, /fs\.rmSync\(dest, \{ recursive: true, force: true \}\)/);
  }

  // ── Secret handling ──────────────────────────────────────────
  const { saveAuth, authStatus } = await import('../lib/builder/auth');
  saveAuth({
    kind: 'pat',
    accessToken: `github_pat_${'z'.repeat(30)}`,
    user: { login: 'octocat', name: 'Octo' },
  });
  assertPrivateState(path.join(stateDir, 'auth.json'), 'file');
  const status = authStatus();
  assert.equal(status.connected, true);
  assert.equal(status.user?.login, 'octocat');
  assert.doesNotMatch(JSON.stringify(status), /github_pat_/, 'status must never carry the token');

  const { builderStatus } = await import('../lib/builder/status');
  const full = await builderStatus();
  assert.doesNotMatch(JSON.stringify(full), /github_pat_/, 'the read model must never carry the token');
  assert.equal(full.workspace.path, workspaceDir);
  assert.equal(full.workspace.ready, false, 'a missing checkout is a state, not an error');
  const { requestBuilderOverlay } = await import('../lib/builder/store');
  const overlayRequest = requestBuilderOverlay('https://github.com/login/device', false);
  assert.equal((await builderStatus()).overlayOpenRequest?.id, overlayRequest.id);
  assert.equal(overlayRequest.externalUrl, 'https://github.com/login/device');
  assert.equal(overlayRequest.openOverlay, false);
  assert.ok(overlayRequest.expiresAt > Date.now(), 'the MCP overlay request must be short-lived but usable');

  // Signing out must not leave later steps looking finished. Selected repo,
  // last sync and candidate all belong to the account that is now gone.
  const { activeTargetRecord } = await import('../lib/builder/store');
  const signedIn = activeTargetRecord();
  signedIn.selectedRepo = {
    id: 1,
    fullName: 'octocat/Cortex-AI',
    private: true,
    defaultBranch: 'main',
    cloneUrl: 'https://github.com/octocat/Cortex-AI.git',
  };
  signedIn.sourceSync = { repository: 'octocat/Cortex-AI', commit: 'b'.repeat(40) };
  assert.equal((await builderStatus()).selectedRepository?.fullName, 'octocat/Cortex-AI');
  const { clearAuth } = await import('../lib/builder/auth');
  clearAuth();
  signedIn.selectedRepo = {
    id: 1,
    fullName: 'octocat/Cortex-AI',
    private: true,
    defaultBranch: 'main',
    cloneUrl: 'https://github.com/octocat/Cortex-AI.git',
  };
  signedIn.sourceSync = { repository: 'octocat/Cortex-AI', commit: 'b'.repeat(40) };
  const signedOut = await builderStatus();
  assert.equal(signedOut.auth.connected, false);
  assert.equal(signedOut.selectedRepository, null, 'a disconnected account has no selected repository');
  assert.equal(signedOut.sourceSync, null, 'a disconnected account has no recorded sync');
  assert.equal(signedOut.releaseCandidate, null);
  saveAuth({
    kind: 'pat',
    accessToken: `github_pat_${'z'.repeat(30)}`,
    user: { login: 'octocat', name: 'Octo' },
  });

  // ── Confirmations: a request is one-time; a later conversation turn decides ──
  const { requestRetry, decideConfirmation, publicConfirmation } = await import('../lib/builder/confirmations');
  const { builderState, activeTargetRecord: activeRecordForJob } = await import('../lib/builder/store');
  const state = builderState();
  activeRecordForJob().lastJob = {
    id: 'job-1',
    targetId: 'cortex',
    state: 'error',
    phase: 'Build failed',
    repo: 'octocat/Cortex-AI',
    publishRepo: 'octocat/cortex-ai-sessions-dist',
    tag: 'cortex-v0.0.1',
    commit: 'a'.repeat(40),
    startedAt: Date.now(),
    completedAt: Date.now(),
    error: 'boom',
    tail: '',
    result: null,
    commands: null,
    buildDmg: false,
  };
  const pending = requestRetry({});
  assert.equal(pending?.status, 'pending');
  assert.equal(state.activeJob, null, 'a request must never start a build by itself');
  await assert.rejects(
    () => decideConfirmation('some-other-id', 'confirm'),
    /no longer available/,
    'a confirmation is bound to its id',
  );
  const denied = await decideConfirmation(pending!.id, 'deny');
  assert.equal(denied.confirmation?.status, 'denied');
  assert.equal(denied.job, null);
  await assert.rejects(
    () => decideConfirmation(pending!.id, 'confirm'),
    /expired|no longer/,
    'a decided confirmation is single-use',
  );

  const expiring = requestRetry({});
  builderState().confirmation!.expiresAt = Date.now() - 1;
  await assert.rejects(() => decideConfirmation(expiring!.id, 'confirm'), /expired/);
  assert.equal(publicConfirmation()?.status, 'expired');

  // Only two things decide a release: the user's own click in the release studio
  // (isUserInterfaceRequest) or a later explicit text/voice confirmation that
  // reaches the route through the private MCP bridge. Anything else is rejected.
  const confirmationRoute = read('app/api/builder/confirmation/route.ts');
  assert.match(confirmationRoute, /isMcpRequest\(req\)/);
  assert.match(confirmationRoute, /CONFIRMATION_NOT_ALLOWED/);
  assert.match(
    read('lib/builder/confirmations.ts'),
    /CONFIRMATION_TTL_MS = 5 \* 60_000/,
    'text and voice confirmations need enough time for the user to review and respond',
  );
  assert.match(
    confirmationRoute,
    /confirmConversationConfirmation\(body\.id\)/,
    'a later conversation confirmation must atomically consume an unchanged expired target',
  );
  const releaseSource = read('lib/builder/release.ts');
  assert.match(releaseSource, /if \(remoteCommit && remoteCommit !== commit\)[\s\S]*Published tag/,
    'Builder must never replace a conflicting published distribution tag');
  assert.match(releaseSource, /git\(workspace, \['tag', '--force', tag, commit\]\)/,
    'an unpublished local tag left by an interrupted job must be recoverable');

  // ── Source sync refuses an unfinished merge / conflict markers ──
  const sync = await import('../lib/builder/source-sync');
  const repo = path.join(stateDir, 'repo');
  fs.mkdirSync(repo, { recursive: true });
  const git = (...gitArgs: string[]) => execFileSync('git', gitArgs, { cwd: repo, stdio: 'ignore' });
  git('init', '-q');
  git('config', 'user.email', 'verify@example.com');
  git('config', 'user.name', 'Verify');
  fs.writeFileSync(path.join(repo, 'file.txt'), 'ok\n');
  git('add', '-A');
  git('commit', '-qm', 'first');
  await sync.assertMergeFinished(repo);
  await sync.assertNoConflictMarkers(repo);

  fs.writeFileSync(path.join(repo, '.git', 'MERGE_HEAD'), 'deadbeef\n');
  await assert.rejects(() => sync.assertMergeFinished(repo), /unfinished merge or rebase/);
  fs.unlinkSync(path.join(repo, '.git', 'MERGE_HEAD'));

  fs.writeFileSync(path.join(repo, 'file.txt'), '<<<<<<< HEAD\na\n>>>>>>> other\n');
  git('add', '-A');
  git('commit', '-qm', 'conflict');
  await assert.rejects(() => sync.assertNoConflictMarkers(repo), /conflict markers/);

  // A W3I/Cortex host must not override a fork's development bundle identity.
  const { releaseChildEnv } = await import('../lib/builder/process');
  const inheritedKeys = ['APP_PRODUCT_ID', 'APP_BROWSER_PARTITION', 'APP_BROWSER_NAME', 'CORTEX_DATA_DIR'] as const;
  const inherited = Object.fromEntries(inheritedKeys.map((key) => [key, process.env[key]]));
  try {
    process.env.APP_PRODUCT_ID = 'w3i';
    process.env.APP_BROWSER_PARTITION = 'persist:w3i-host';
    process.env.APP_BROWSER_NAME = 'W3I Browser';
    process.env.CORTEX_DATA_DIR = '/host-state-must-not-reach-source-build';
    const env = releaseChildEnv();
    for (const key of inheritedKeys) assert.equal(env[key], undefined);
    // The CJS packaging resolver accepts identity options beyond its narrow runtime .d.ts.
    const { resolveProductProfile } = await import('../electron/product-profile') as unknown as {
      resolveProductProfile: (options: { explicitId?: string; branchName: string; configuredIdentity: { appId: string; productName: string } }) => { productName: string; appId: string };
    };
    delete process.env.APP_PRODUCT_ID; // simulate the fresh child environment
    const sourceProfile = resolveProductProfile({ explicitId: env.APP_PRODUCT_ID, branchName: 'main', configuredIdentity: { appId: 'com.local.cortex.development', productName: 'Cortex Development' } });
    assert.equal(sourceProfile.productName, 'Cortex Development');
    assert.equal(sourceProfile.appId, 'com.local.cortex.development');
  } finally {
    for (const key of inheritedKeys) { if (inherited[key] === undefined) delete process.env[key]; else process.env[key] = inherited[key]; }
  }

  // ── Develop checkout stays the user's own working copy ───────
  const developSource = read('lib/cortex-develop-source.ts');
  assert.match(developSource, /https:\/\/github\.com\/thisiscortex\/Cortex-AI\.git/);
  assert.match(developSource, /'merge', '--ff-only', upstream/);
  assert.match(developSource, /customizeTargetAppIdentity\(target, workspace\)/,
    'the generic sync path must apply the target manifest identity rewrite');
  assert.match(developSource, /\['install', '--frozen-lockfile'\]/,
    'a fresh Builder source clone must install the pinned Bun dependencies');
  assert.match(developSource, /await installTargetDependencies\(target, log\)/,
    'source preparation must finish dependency installation before reporting ready');

  // ── Builder target registry: multi-target invariants ─────────
  const { BUILDER_TARGETS, builderTarget, requireBuilderTarget, targetForWorkspace } =
    await import('../lib/builder/targets');
  assert.ok(BUILDER_TARGETS.length >= 1, 'the registry must ship at least the cortex target');
  const seenTagPrefixes = new Set<string>();
  const seenDistRepoNames = new Set<string>();
  for (const target of BUILDER_TARGETS) {
    assert.match(target.id, /^[a-z][a-z0-9-]{0,31}$/, `target id "${target.id}" must be a safe identifier`);
    assert.match(target.source.repositoryUrl, /^https:\/\/github\.com\//,
      `target "${target.id}" must clone from an https github.com URL`);
    assert.ok(target.identity || target.allowSharedIdentity === true,
      `target "${target.id}" must declare an identity rewrite unless it explicitly opts into sharing one`);
    if (target.identity) {
      assert.ok(
        target.identity.gate.some((entry) => entry.kind === 'json' && 'notEquals' in entry),
        `target "${target.id}" identity gate must reject the official bundle identity`,
      );
    }
    assert.ok(!seenTagPrefixes.has(target.release.tagPrefix),
      `tag prefix "${target.release.tagPrefix}" is reused by more than one target`);
    seenTagPrefixes.add(target.release.tagPrefix);
    assert.ok(!seenDistRepoNames.has(target.release.distRepoName),
      `distribution repository name "${target.release.distRepoName}" is reused by more than one target`);
    seenDistRepoNames.add(target.release.distRepoName);
    for (const artifact of target.artifacts) {
      assert.doesNotMatch(artifact.name, /^\/|\.\./, `artifact name "${artifact.name}" must be a safe relative filename`);
    }
  }
  const disjointPortRanges = BUILDER_TARGETS.filter((target) => target.dev).every((target, index, list) => {
    const [start, end] = target.dev!.portRange;
    return list.every((other, otherIndex) => {
      if (otherIndex === index || !other.dev) return true;
      const [otherStart, otherEnd] = other.dev.portRange;
      return end < otherStart || start > otherEnd;
    });
  });
  assert.ok(disjointPortRanges, 'targets with a dev command must not share port ranges');
  assert.equal(builderTarget('cortex')?.id, 'cortex');
  assert.equal(builderTarget('../etc'), null, 'a path must never resolve as a target id');
  assert.equal(builderTarget('unknown-target'), null);
  assert.throws(() => requireBuilderTarget('../etc'), /Unknown Builder target/);
  assert.equal(targetForWorkspace('/tmp/not-a-builder-workspace'), null);
  assert.equal(targetForWorkspace(workspaceDir)?.id, 'cortex');
  assert.equal(targetForWorkspace(callbotWorkspaceDir)?.id, 'callbot');

  // ── Claude trust boundary for Builder Develop workspaces ────
  const { claudeBuilderWorkspaceSettingArgs } = await import('../lib/engines/claude');
  const claudeConfigFile = path.join(projectDir, 'claude.json');
  fs.writeFileSync(claudeConfigFile, JSON.stringify({
    projects: { [callbotWorkspaceDir]: { hasTrustDialogAccepted: false } },
  }));
  assert.deepEqual(
    claudeBuilderWorkspaceSettingArgs(callbotWorkspaceDir, claudeConfigFile),
    ['--setting-sources', 'user'],
    'an untrusted Builder checkout must not load repository-supplied Claude settings',
  );
  fs.writeFileSync(claudeConfigFile, JSON.stringify({
    projects: { [callbotWorkspaceDir]: { hasTrustDialogAccepted: true } },
  }));
  assert.deepEqual(
    claudeBuilderWorkspaceSettingArgs(callbotWorkspaceDir, claudeConfigFile),
    [],
    'an explicitly trusted Builder checkout may load its project settings normally',
  );
  assert.deepEqual(
    claudeBuilderWorkspaceSettingArgs('/tmp/not-a-builder-workspace', claudeConfigFile),
    [],
    'ordinary projects must retain the existing Claude settings behavior',
  );

  const sourceClean = read('lib/builder/source-clean.ts');
  assert.match(sourceClean, /repository: officialRepository\(target\)/,
    'source clean must reset to the target manifest\'s own official repository, never a caller-supplied one');
  // officialRepository() may only swap in a repository named by the target's
  // compiled-in environment variable (testing), never request input.
  const sourceMode = read('lib/builder/source-mode.ts');
  assert.match(sourceMode, /process\.env\[target\.source\.officialRepoEnvVar\]/);
  assert.match(sourceMode, /return officialOverride\(target\) \|\| target\.source\.officialRepo;/);
  assert.match(sourceClean, /branch: target\.source\.officialBranch/);
  assert.match(sourceClean, /requestGitHubSourceCredential\(credentialAppId\)/,
    'source clean must use the hosted short-lived GitHub App credential');
  assert.match(sourceClean, /\['clean', '-ffdx'\]/,
    'source clean must remove untracked, ignored, and nested repository files after resetting tracked content');
  assert.match(sourceClean, /\['rebase', '--abort'\]/,
    'source clean must recover an interrupted git operation before replacing the tree');
  assert.match(sourceClean, /\['checkout', '-B', target\.source\.officialBranch, targetCommit\]/);
  assert.match(sourceClean, /customizeTargetAppIdentity\(target, workspace\)/,
    'source clean must restore the collision-safe development app identity');
  assert.match(sourceClean, /resetTargetWorkspaceHistory\(target, workspace, targetCommit\)/,
    'source clean must recreate the same Cortex Builder-authored history as initial clone when the source kind changes');
  assert.match(sourceClean, /const keepHistory = mode === 'private' && previousMode === 'private';/,
    'a private source clean must keep its history so the next sync fast-forwards GitHub');
  assert.match(sourceClean, /\['read-tree', '-u', '--reset', targetCommit\]/,
    'a kept-history clean must replace the tree with the official one without moving the branch');
  assert.match(sourceClean, /await commitResetOnTop\(target, workspace, env, targetCommit\)/);
  assert.match(sourceClean, /await rollback\.restore\(\)/,
    'a failed clean must put the branch back instead of leaving a half-reset source');
  assert.match(sourceClean, /await stopElectronDevelopRunAndWait\(\)/,
    'source clean must stop the Builder-owned development process before deleting generated files');
  assert.doesNotMatch(sourceClean, /\['remote', 'rename', temporaryRemote, 'origin'\]/,
    'the prepared development checkout must not retain the official remote');
  assert.match(sourceClean, /await installTargetDependencies\(target\)/,
    'source clean must restore dependencies removed by git clean -ffdx');
  assert.doesNotMatch(sourceClean, /input\.(?:path|repository|branch|ref|remote|url|cloneUrl|repositoryUrl|workspace)/,
    'the destructive target must not be caller-controlled');
  const sourceCleanRoute = read('app/api/builder/source-clean/route.ts');
  assert.match(sourceCleanRoute, /isMcpRequest\(req\)/);
  assert.match(sourceCleanRoute, /SOURCE_CLEAN_REQUIRES_CONVERSATION/);
  assert.match(sourceCleanRoute, /isMcpRequest\(req\) \|\| isUserInterfaceRequest\(req\)/,
    'a source reset needs the agent confirmation or the user\'s own click, never an arbitrary caller');
  const developRun = read('lib/builder/develop-run.ts');
  assert.match(developRun, /requireDevelopWorkspace\(target\)/);
  assert.match(developRun, /target: BuilderTarget = activeBuilderTarget\(\)/,
    'a run belongs to the active target unless server code names another compiled-in one');
  assert.doesNotMatch(read('app/api/builder/cortex-app/route.ts'), /body\.(?:target|path|workspace)/,
    'the toolbar’s Cortex row chooses an action, never a target or a folder');
  assert.match(developRun, /spawn\(bin, target\.dev\.command\.args/,
    'the development command must come from the active target manifest, not a hardcoded Cortex command');
  assert.match(developRun, /const \[start, end\] = target\.dev\.portRange/,
    'the development runner must select a bounded free localhost port from the active target\'s own range');
  assert.match(developRun, /\[target\.dev\.portEnvVar\]: String\(port\)/,
    'the selected port must be passed only through the target-declared process environment variable');
  assert.match(developRun, /sourceCleanConfirmation\?\.status === 'confirming'/,
    'the development app must not restart while source clean is replacing its checkout');
  assert.match(developRun, /stopElectronDevelopRunAndWait/);
  assert.match(developRun, /installTargetDependencies\(target,/);
  assert.match(developRun, /if \(!target\.dev\) \{/,
    'a target with no development-run command must be refused, not silently attempted');
  assert.doesNotMatch(developRun, /input\.(?:cwd|path|command|port|args)/,
    'the Electron development process target and command must not be caller-controlled');
  // Runs are tracked per target so switching the active target cannot stop or
  // overwrite the status of a different target's development app.
  assert.match(developRun, /Map<string, ElectronDevelopRunRuntime>/);
  const developRunRoute = read('app/api/builder/develop-run/route.ts');
  assert.match(developRunRoute, /isMcpRequest\(req\)/);
  assert.match(developRunRoute, /DEVELOP_RUN_REQUIRES_CONVERSATION/);
  assert.match(developRunRoute, /isMcpRequest\(req\) \|\| isUserInterfaceRequest\(req\)/,
    'the dev app runs from the agent or the user\'s own click, never an arbitrary caller');
  const migrate = read('lib/builder/migrate.ts');
  assert.doesNotMatch(migrate, /CORTEX_DEVELOP/, 'migration must never touch the user checkout');

  // ── Renderer wiring ──────────────────────────────────────────
  const sessionsApp = read('components/SessionsApp.tsx');
  const storePanel = read('components/appstore/AppStorePanel.tsx');
  const modals = read('components/session-workspace/ModalsContainer.tsx');
  const badge = read('components/cortex-builder/BuilderStatusBadge.tsx');
  assert.match(storePanel, /runBuilderAddonInstall/);
  assert.match(storePanel, /fetch\('\/api\/builder\/workspace'/,
    'installing the Builder add-on must prepare the Cortex source checkout');
  assert.match(storePanel, /patchInstalled\(product, false\)/,
    'a failed source or dependency install must roll back the installed flag');
  assert.match(modals, /const BuilderApp = dynamic\(\(\) => import\('\.\.\/cortex-builder\/BuilderApp'\)/,
    'the Builder overlay must remain wired through its lazy modal boundary');
  assert.match(modals, /<BuilderApp/);
  assert.match(badge, /function BuilderStatusBadge\(/);
  assert.match(sessionsApp, /apiClient\.fetch\('\/api\/builder\/status'/);
  assert.match(
    sessionsApp,
    /\{builderSessionActive \? \([\s\S]*<BuilderStatusBadge[\s\S]*onOpen=\{\(\) => void openBuilderWithSubscription\(\)\}/,
    'the compact Builder badge must open the overlay only after an explicit entitled click',
  );
  assert.doesNotMatch(sessionsApp, /onConfirmationDecision=/);
  assert.doesNotMatch(sessionsApp, /fetch\('\/api\/builder\/confirmation'/);
  assert.match(sessionsApp, /overlayOpenRequest/);
  assert.match(
    sessionsApp,
    /request\.externalUrl[\s\S]*openExternalUrl\(request\.externalUrl\)/,
    'an agent-started Device Flow must hand its external URL directly to the native opener',
  );
  assert.match(
    sessionsApp,
    /if \(request\.openOverlay\) void openBuilderWithSubscription\(\)/,
    'an external sign-in request must not force open the Builder popup',
  );
  assert.match(read('app/api/builder/overlay/route.ts'), /isMcpRequest\(req\)/);
  assert.match(
    read('app/api/builder/overlay/route.ts'),
    /requestBuilderOverlay\(body\.externalUrl \|\| null, body\.openOverlay !== false\)/,
  );
  assert.match(
    read('app/api/builder/overlay/route.ts'),
    /body\.externalUrl !== 'https:\/\/github\.com\/login\/device'/,
    'the MCP overlay handoff must not become an arbitrary external URL opener',
  );
  assert.match(
    badge,
    /status\.releaseCandidate\.commit !== completedJob\.commit/,
    'the chat badge may show a next release only when its candidate has new source code',
  );
  assert.match(read('components/chat/types.ts'), /statusBadge\?: ReactNode/);
  const globalStyles = read('app/globals.css');
  assert.match(globalStyles, /\.chat-status-badge-slot\s*\{[\s\S]*?align-self: center;[\s\S]*?width: min\(100%, 570px\);[\s\S]*?position: sticky[\s\S]*?background: radial-gradient\([\s\S]*?\);[\s\S]*?\}/,
    'the sticky Builder status fade must mask text locally without spanning ChatView');
  assert.match(
    sessionsApp,
    /installedProducts\[CORTEX_BUILDER_PRODUCT_ID\] === true\s*&&/,
    'the Builder launcher must be gated on the install flag',
  );
  const builderApp = read('components/cortex-builder/BuilderApp.tsx');
  // The release studio's calls all go through its one /api/builder helper.
  assert.match(builderApp, /from '\.\/builderApi'/);
  assert.match(read('components/cortex-builder/builderApi.ts'), /\/api\/builder\//);
  assert.match(builderApp, /<BuilderTargetPicker/,
    'the release studio must render the target picker (Cortex or a mini app)');
  assert.match(builderApp, /activeTarget\?\.capabilities\.includes\('dmg'\)/,
    'DMG controls must be gated by the active target manifest');
  assert.match(builderApp, /activeTarget\?\.capabilities\.includes\('signing'\)/,
    'signing controls must be gated by the active target manifest');
  assert.match(builderApp, /expectedTarget: status\?\.activeTargetId/,
    'publish requests from the renderer must pin the reviewed target');
  assert.doesNotMatch(builderApp, /appstore\/install/, 'the add-on has no install-time surface');
  const ghSignIn = read('components/cortex-builder/GhSignIn.tsx');
  assert.match(builderApp, /<GhSignIn[\s\S]*mode="connect"/, 'step 1 must offer the GitHub CLI sign-in');
  assert.match(
    ghSignIn,
    /openedFor\.current === sessionId[\s\S]*onOpenUrl\(session!\.verificationUri!\)/,
    'starting the gh sign-in from the UI must open the verification page automatically',
  );
  assert.doesNotMatch(builderApp, /deviceFlow|githubAppInstallUrl|needsAppInstall/, 'the GitHub App flow is gone from the UI');
  // The GitHub token (PAT) is the primary sign-in; the CLI is the secondary flow.
  assert.ok(builderApp.indexOf('<PatSignIn') < builderApp.indexOf('<GhSignIn'),
    'the token flow must come before the GitHub CLI flow in step 1');
  assert.match(builderApp, /Use the GitHub CLI instead/, 'the CLI sign-in is the secondary option');
  assert.match(builderApp, /onGithubPatCreated\?\.\(/, 'a captured token must be saved by Builder');
  assert.match(builderApp, /connectToken\(token\)\.finally\(onShowBuilder\)/, 'the overlay returns after the capture');
  assert.match(builderApp, /<SourceResetLink[\s\S]*request=\{requestSourceReset\}/, 'step 3 offers a small reset-to-official-source link');
  assert.match(read('components/cortex-builder/SourceResetLink.tsx'), /permanently discarded/,
    'the reset link must open a destructive-action confirmation, not reset on click');
  assert.match(builderApp, /errorCode === 'REMOTE_HAS_OTHER_COMMITS'[\s\S]*<SyncDivergedNotice/,
    'a diverged GitHub history must offer an explicit replace action');
  assert.match(builderApp, /\.then\(\(result\) => \{\s+if \(!result\) return;[\s\S]{0,240}goToStep\(4\)/,
    'a failed sync must not advance to the next step');
  assert.match(read('lib/cortex-develop-source.ts'), /label: 'Bun'/, 'preflight must check bun before a 15-minute build');
  // "Create for me" is the single primary action; creating on GitHub is a link.
  assert.equal((builderApp.match(/void createSourceRepo\(\)/g) || []).length, 1,
    'the one create-for-me button must reload the list through createSourceRepo');
  assert.match(builderApp, /className=\{`\$\{styles\.button\} \$\{styles\.primary\}`\}[\s\S]{0,160}void createSourceRepo\(\)/,
    'Create for me is the primary button');
  assert.match(builderApp, /className=\{styles\.linkAction\}[\s\S]{0,400}Create on GitHub/, 'the toolbar offers a link to GitHub, not a second create button');
  assert.doesNotMatch(builderApp, /Create one for me/, 'the duplicate create button next to Refresh is gone');
  assert.match(builderApp, /justCreatedRepository\.current = result\.repository;\s*await loadRepositories\(true\)/);
  assert.match(builderApp, /<RepoPicker[\s\S]*loaded=\{repositoriesLoaded\}[\s\S]*empty=\{/,
    'the studio passes loaded state and its create guide to the shared repository picker');
  assert.match(read('components/cortex-builder/RepoPicker.tsx'), /loaded && !own\.length && !query \? empty : null/,
    'an account with no repositories must see the create-repository guide, not an endless loading notice');
  assert.match(read('electron/internal-browser-main.js'), /case 'setup-github-pat':/);
  assert.match(read('electron/internal-browser-main.js'), /'internal-browser:github-pat-created'/);
  assert.match(read('electron/preload.js'), /onGithubPatCreated:/);
  assert.match(read('lib/internal-browser-actions.ts'), /'setup-github-pat'/);
  const internalBrowserRoute = read('app/api/internal-browser/route.ts');
  assert.match(internalBrowserRoute, /const actionDefinition = internalBrowserActionDefinition\(action\)/,
    'the bridge-only route must resolve the registered setup action before forwarding it');
  assert.match(internalBrowserRoute, /const proxied = await proxyToElectronBrowser/,
    'the registered setup action must reach the native Cortex Browser bridge');
  assert.match(read('components/SessionsApp.tsx'), /action: 'setup-github-pat'/);
  assert.match(
    modals,
    /<BuilderApp[\s\S]*onOpenUrl=\{props\.onOpenExternalUrl\}/,
    'Builder GitHub links must use the external-browser bridge instead of opening behind the overlay',
  );
  assert.match(sessionsApp, /onOpenExternalUrl=\{openExternalUrl\}/);
  const electronMain = read('electron/main.js');
  assert.match(electronMain, /'github\.com'/, 'the external-browser bridge must allow exact GitHub URLs');
  assert.match(electronMain, /allowedHosts\.has\(target\.hostname\.toLowerCase\(\)\)/,
    'external URLs must remain constrained to exact allowlisted hosts');
  assert.doesNotMatch(
    read('lib/builder/store.ts'),
    /cortex-builder-app|githubClientId|githubAppInstallUrl/,
    'the Cortex Builder GitHub App identity must not come back',
  );
  // Step 4 is a read, not a command: landing on it must already show the next
  // tag rather than an empty panel behind a Recompute button.
  assert.match(builderApp, /step !== 4 \|\| busy \|\| !status\?\.selectedRepository/);
  assert.match(builderApp, /computedForRef/);
  assert.match(builderApp, /A release is waiting for your decision/);
  assert.match(builderApp, /Confirm and publish/);
  assert.doesNotMatch(builderApp, /Publish now/);
  assert.doesNotMatch(builderApp, /Open terminal|onOpenWorkspaceTerminal/,
    'the Builder workspace card must not expose a terminal launcher');
  // Builder is scoped automatically by the workspace; it has no composer
  // toggle that could accidentally attach its force-push tools elsewhere.
  assert.doesNotMatch(sessionsApp, /function BuilderToggle\(/);
  assert.doesNotMatch(sessionsApp, /settings: \{ cortexBuilder: next \}/);
  assert.match(
    sessionsApp,
    /installedProducts\[CORTEX_BUILDER_PRODUCT_ID\] === true\s*&& chat\.source === 'local'\s*&& isCortexBuilderWorkspacePath\(chat\.cwd\)/s,
    'the Builder header button must stay scoped to the Builder workspace',
  );
  assert.match(
    read('components/session-workspace/ProjectGroup.tsx'),
    /normalized\.endsWith\('cortexdev\/cortex-ai'\)[\s\S]*normalized\.endsWith\('cortexdev\/callbot'\)/,
    'the sticky Builder status and launcher must recognize every shipped Develop workspace',
  );

  // ── Workspace auto-enable and per-conversation opt-in ─────────
  const sessionSettings = read('lib/session-settings.ts');
  assert.match(sessionSettings, /cortexBuilder: boolean/);
  assert.match(sessionSettings, /cortexBuilder: raw\.cortexBuilder === true/);
  assert.match(
    read('app/api/session/[slug]/[sessionId]/route.ts'),
    /cortexBuilderEnabledForCwd\(\s*sessionCwd,\s*body\.cortexBuilder === true \|\| sessionSettings\.cortexBuilder/s,
  );
  // ── Upstream merge: pending state blocks sync, abort restores, markers block finish ──
  {
    const upstream = await import('../lib/builder/upstream');
    const { UPSTREAM_STATE_FILE } = await import('../lib/cortex-develop-source');
    const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-builder-upstream-'));
    const run = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: repo, encoding: 'utf8' });
    run('init', '-q', '-b', 'main');
    fs.writeFileSync(path.join(repo, 'f.txt'), 'one\n');
    run('add', '-A');
    run('commit', '-qm', 'first');
    const { builderTarget } = await import('../lib/builder/targets');
    const target = builderTarget('cortex')!;
    await upstream.assertNoPendingUpstreamMerge(repo, target);
    fs.writeFileSync(
      path.join(repo, '.git', UPSTREAM_STATE_FILE),
      JSON.stringify({ base: 'a'.repeat(40), branch: 'main', pending: { upstream: 'b'.repeat(40), conflicts: ['f.txt'], startedAt: 1 } }),
    );
    await assert.rejects(upstream.assertNoPendingUpstreamMerge(repo, target), (error: { code?: string }) => error.code === 'UPSTREAM_MERGE_PENDING');
    // A half-resolved merge leaves the sync blocked and the repository dirty.
    fs.writeFileSync(path.join(repo, 'f.txt'), '<<<<<<< ours\none\n=======\ntwo\n>>>>>>> theirs\n');
    const sync = read('lib/builder/source-sync.ts');
    assert.match(sync, /assertNoPendingUpstreamMerge/, 'sync must refuse while an upstream merge is pending');
    assert.match(sync, /REMOTE_HAS_OTHER_COMMITS/, 'sync must not silently erase commits that exist only on GitHub');
    assert.match(read('lib/builder/upstream.ts'), /merge-index', '-o'/, 'the merge must continue past conflicted files');
    fs.rmSync(repo, { recursive: true, force: true });
  }

} finally {
  fs.rmSync(stateDir, { recursive: true, force: true });
  fs.rmSync(projectDir, { recursive: true, force: true });
}

// ── A click in the release studio may confirm a release; nothing else but the MCP may ──
{
  const guard = await import('../lib/builder/guard');
  const { builderMcpToken } = await import('../lib/builder/status');
  const request = (headers: Record<string, string>) => new Request('http://127.0.0.1:32000/api/builder/confirmation', { method: 'POST', headers });
  const click = { 'x-cortex-builder-ui': '1', 'sec-fetch-site': 'same-origin', host: '127.0.0.1:32000', origin: 'http://127.0.0.1:32000' };
  const without = (key: string) => Object.fromEntries(Object.entries(click).filter(([name]) => name !== key));
  assert.equal(guard.isUserInterfaceRequest(request(click)), true, 'a same-origin click from the release studio must count');
  assert.equal(guard.isUserInterfaceRequest(request(without('x-cortex-builder-ui'))), false, 'the studio header is required');
  assert.equal(guard.isUserInterfaceRequest(request(without('sec-fetch-site'))), false, 'a request without Sec-Fetch-Site must not count');
  assert.equal(guard.isUserInterfaceRequest(request({ ...click, 'sec-fetch-site': 'cross-site' })), false, 'another site must not confirm a release');
  assert.equal(guard.isUserInterfaceRequest(request({ ...click, 'sec-fetch-site': 'same-site' })), false, 'a same-site (not same-origin) page must not confirm a release');
  assert.equal(guard.isUserInterfaceRequest(request({ ...click, host: 'attacker.example:32000', origin: 'http://attacker.example:32000' })), false, 'DNS rebinding must not confirm a release');
  assert.equal(guard.isUserInterfaceRequest(request({ ...click, origin: 'http://127.0.0.1:9999' })), false, 'a foreign origin must not confirm a release');
  assert.equal(guard.isUserInterfaceRequest(request({ ...click, 'x-cortex-builder-token': builderMcpToken() })), false, 'an MCP call is never a click');
  const confirmationRoute = read('app/api/builder/confirmation/route.ts');
  assert.match(confirmationRoute, /isUserInterfaceRequest\(req\)/, 'the confirmation route must accept a studio click');
  assert.match(confirmationRoute, /!byClick && !isMcpRequest\(req\)/, 'the confirmation route must still reject everything else');
  assert.match(confirmationRoute, /body\.decision === 'confirm' && !byClick/, 'a click must decide the exact request on screen, not recreate an expired one');
  assert.match(read('components/cortex-builder/builderApi.ts'), /'x-cortex-builder-ui': '1'/, 'the studio must send its header');
}

// ── Product flavour ─────────────────────────────────────────────
// The same add-on ships inside Cortex and W3I. Inside W3I it must develop the
// W3I source (branch w3i-main) and release to repositories of its own; inside
// Cortex nothing changes. Each product is evaluated in its own process because
// the active product is fixed when lib/product/profile.ts is first imported.
function targetFor(productId: 'cortex' | 'w3i'): Record<string, unknown> {
  const script = `
    const m = await import('./lib/cortex-develop-source');
    const t = m.CORTEX_BUILDER_TARGET;
    console.log(JSON.stringify({
      id: t.id, name: t.displayName, ref: t.source.ref, branch: t.source.officialBranch,
      repo: t.source.officialRepo, dir: t.workspace.directoryName, tag: t.release.tagPrefix,
      dist: t.release.distRepoName, src: t.release.sourceRepoName, bundle: t.identity.bundleId,
      dmg: [t.dmgBuiltName, t.dmgArtifactName], zips: t.artifacts.map((a) => a.name),
      devEnv: t.dev?.env ?? null, buildEnv: t.build.steps[1].env.APP_PRODUCT_ID ?? null,
    }));`;
  const output = execFileSync(process.execPath, ['-e', script], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, APP_PRODUCT_ID: productId, NEXT_PUBLIC_APP_PRODUCT_ID: productId },
  });
  return JSON.parse(output.trim().split('\n').at(-1) || '{}');
}
const cortexTarget = targetFor('cortex');
assert.deepEqual(cortexTarget, {
  id: 'cortex', name: 'Cortex', ref: '', branch: 'main', repo: 'thisiscortex/Cortex-AI', dir: 'Cortex-AI',
  tag: 'cortex-v', dist: 'cortex-ai-sessions-dist', src: 'Cortex-AI', bundle: 'com.local.cortex.development',
  dmg: ['Cortex AI Installer.dmg', 'Cortex-Installer.dmg'], zips: ['Cortex-arm64.zip', 'Cortex-x64.zip', 'support.tar.gz'],
  devEnv: null, buildEnv: null,
}, 'the Cortex target must be unchanged by the W3I flavour');
const w3iTarget = targetFor('w3i');
assert.deepEqual(w3iTarget, {
  id: 'cortex', name: 'W3I', ref: 'w3i-main', branch: 'w3i-main', repo: 'thisiscortex/Cortex-AI', dir: 'W3I',
  tag: 'w3i-v', dist: 'w3i-ai-sessions-dist', src: 'Web3Intelligence-AI', bundle: 'com.local.w3i.development',
  dmg: ['W3I Installer.dmg', 'W3I-Installer.dmg'], zips: ['W3I-arm64.zip', 'W3I-x64.zip', 'support.tar.gz'],
  devEnv: { APP_PRODUCT_ID: 'w3i' }, buildEnv: 'w3i',
}, 'inside W3I the Builder must develop w3i-main with W3I-only repositories and release names');
assert.notEqual(w3iTarget.src, cortexTarget.src, 'W3I and Cortex must not share a source repository name');
assert.notEqual(w3iTarget.dist, cortexTarget.dist, 'W3I and Cortex must not share a distribution repository name');
assert.notEqual(w3iTarget.tag, cortexTarget.tag, 'W3I and Cortex must not share a tag namespace');

console.log('Cortex Builder add-on verification passed.');
