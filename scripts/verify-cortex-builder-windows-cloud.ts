// Verifier for the Windows half of a Builder release (lib/builder/windows-cloud.ts):
// dispatching release-windows.yml after a published macOS release, following the
// run, recognising an account without GitHub Actions minutes, and copying the
// Windows assets into the distribution release.
//
// Hermetic: GitHub's API is a fetch stub, `curl` is a scripted stand-in on PATH,
// and every Builder path is redirected into a temp directory.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { writeCliExecutable } from './test-cli-executable.mjs';

const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-builder-win-state-'));
const stubDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-builder-win-stub-'));
const TOKEN = 'ghp_stubtoken0123456789abcdefghijklmnop';
const SOURCE = 'octocat/cortex-ai-source';
const DIST = 'octocat/cortex-ai-sessions-dist';
const TAG = 'cortex-v0.0.7';
const COMMIT = 'a'.repeat(40);

process.env.CORTEX_BUILDER_STATE_DIR = stateDir;
process.env.CORTEX_PROJECT_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-builder-win-project-'));

// curl stand-in: downloads write a fixed body, uploads are logged. The token must
// arrive only through the --config file, never on the command line.
if (process.platform === 'win32') writeCliExecutable(path.join(stubDir, 'curl.exe'), `
const fs = require('node:fs'), path = require('node:path');
const dir = ${JSON.stringify(stubDir)}, token = ${JSON.stringify(TOKEN)};
const args = process.argv.slice(2);
const cfg = args[args.indexOf('--config') + 1];
if (!cfg || !fs.readFileSync(cfg, 'utf8').includes('Authorization: Bearer ' + token)) process.exit(2);
if (args.some(arg => arg.includes('uploads.github.com'))) {
  const failure = path.join(dir, 'fail-uploads');
  const count = fs.existsSync(failure) ? Number(fs.readFileSync(failure, 'utf8')) : 0;
  if (count > 0) {
    fs.writeFileSync(failure, String(count - 1));
    console.error('curl: (56) Recv failure: Connection reset by peer'); process.exit(56);
  }
}
fs.appendFileSync(path.join(dir, 'curl.log'), args.join(' ') + '\\n');
if (args.includes('-o')) fs.writeFileSync(args[args.indexOf('-o') + 1], 'windows-bytes');
`);
else fs.writeFileSync(path.join(stubDir, 'curl'), `#!/bin/sh
# A scripted number of uploads drop mid-transfer (curl exit 56) and are not logged.
case "$*" in *uploads.github.com*)
  n=$(cat "${stubDir}/fail-uploads" 2>/dev/null || echo 0)
  if [ "$n" -gt 0 ]; then echo $((n - 1)) > "${stubDir}/fail-uploads"; echo "curl: (56) Recv failure: Connection reset by peer" >&2; exit 56; fi;;
esac
echo "$*" >> "${stubDir}/curl.log"
out=""; cfg=""
while [ $# -gt 0 ]; do
  case "$1" in
    -o) out="$2"; shift;;
    --config) cfg="$2"; shift;;
  esac
  shift
done
grep -q "Authorization: Bearer ${TOKEN}" "$cfg" || { echo "no token in config" >&2; exit 2; }
[ -n "$out" ] && printf 'windows-bytes' > "$out"
exit 0
`, { mode: 0o755 });
process.env.PATH = `${stubDir}${path.delimiter}${process.env.PATH}`;

type Scenario = {
  workflow: 'active' | 'missing';
  dispatchStatus: number;
  run: { status: string; conclusion: string | null };
  annotation: string | null;
  distHasZip: boolean;
  distMissing: boolean;
  /** Commit the Builder pin tag already names in the source repository (null: absent). */
  pinSha: string | null;
  /** Commit the release tag names in the distribution repository (null: not published). */
  distTagSha: string | null;
};
const scenario: Scenario = {
  workflow: 'active',
  dispatchStatus: 204,
  run: { status: 'queued', conclusion: null },
  annotation: null,
  distHasZip: false,
  distMissing: false,
  pinSha: null,
  distTagSha: null,
};
const calls: { method: string; url: string; body?: unknown }[] = [];
const curlLogPath = path.join(stubDir, 'curl.log');
const uploaded = () => fs.existsSync(curlLogPath) && /uploads\.github\.com/.test(fs.readFileSync(curlLogPath, 'utf8'));

const json = (status: number, body: unknown) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  const method = init?.method || 'GET';
  calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
  const api = 'https://api.github.com/repos';
  if (url === `${api}/${SOURCE}/actions/workflows/release-windows.yml`) {
    return scenario.workflow === 'missing' ? json(404, { message: 'Not Found' }) : json(200, { state: 'active' });
  }
  if (url === `${api}/${SOURCE}/git/ref/tags/builder-windows/${TAG}`) {
    return scenario.pinSha ? json(200, { object: { sha: scenario.pinSha, type: 'commit' } }) : json(404, { message: 'Not Found' });
  }
  if (url === `${api}/${SOURCE}/git/refs/tags/builder-windows/${TAG}` && method === 'PATCH') return json(200, {});
  if (url === `${api}/${DIST}/git/ref/tags/${TAG}`) {
    return scenario.distTagSha ? json(200, { object: { sha: scenario.distTagSha, type: 'commit' } }) : json(404, { message: 'Not Found' });
  }
  if (url === `${api}/${SOURCE}/git/ref/tags/${TAG}`) throw new Error('the release tag itself must never be created in the source repository');
  if (url === `${api}/${SOURCE}/git/refs` && method === 'POST') return json(201, {});
  if (url === `${api}/${SOURCE}/actions/workflows/release-windows.yml/dispatches`) {
    return scenario.dispatchStatus === 204 ? json(204, null) : json(scenario.dispatchStatus, { message: 'Actions is disabled for this repository' });
  }
  if (url.startsWith(`${api}/${SOURCE}/actions/workflows/release-windows.yml/runs`)) {
    return json(200, { workflow_runs: [
      // An older run of another commit must never be picked.
      { id: 1, html_url: 'https://github.com/x/runs/1', status: 'completed', conclusion: 'success', created_at: new Date(Date.now() - 3_600_000).toISOString(), head_sha: 'b'.repeat(40), event: 'workflow_dispatch' },
      { id: 42, html_url: `https://github.com/${SOURCE}/actions/runs/42`, ...scenario.run, created_at: new Date().toISOString(), head_sha: COMMIT, event: 'workflow_dispatch' },
    ] });
  }
  if (url === `${api}/${SOURCE}/actions/runs/42`) {
    return json(200, { id: 42, html_url: `https://github.com/${SOURCE}/actions/runs/42`, ...scenario.run, created_at: new Date().toISOString(), head_sha: COMMIT, event: 'workflow_dispatch' });
  }
  if (url === `${api}/${SOURCE}/actions/runs/42/cancel` && method === 'POST') {
    return scenario.run.status === 'completed' ? json(409, { message: 'Cannot cancel a workflow run that is completed.' }) : json(202, {});
  }
  if (url === `${api}/${SOURCE}/actions/runs/42/jobs`) return json(200, { jobs: [{ id: 900, conclusion: 'failure' }] });
  if (url === `${api}/${SOURCE}/check-runs/900/annotations`) return json(200, scenario.annotation ? [{ message: scenario.annotation }] : []);
  if (url === `${api}/${SOURCE}/releases/tags/${TAG}`) {
    return json(200, { id: 5, assets: [
      { id: 51, name: 'Cortex-win-x64.zip', size: 13, browser_download_url: 'https://github.com/src/zip' },
      { id: 52, name: 'install.ps1', size: 13, browser_download_url: 'https://github.com/src/ps1' },
      { id: 54, name: 'Cortex-Installer.exe', size: 13, browser_download_url: 'https://github.com/src/exe' },
      { id: 53, name: 'support.tar.gz', size: 13, browser_download_url: 'https://github.com/src/support' },
    ] });
  }
  if (url === `${api}/${DIST}/releases` && method === 'POST') {
    scenario.distMissing = false;
    return json(201, { id: 6, assets: [] });
  }
  if (url === `${api}/${DIST}/releases/tags/${TAG}` && scenario.distMissing) return json(404, { message: 'Not Found' });
  if (url === `${api}/${DIST}/releases/tags/${TAG}`) {
    const assets = [{ id: 61, name: 'Cortex-arm64.zip', size: 99, browser_download_url: `https://github.com/${DIST}/releases/download/${TAG}/Cortex-arm64.zip` }];
    if (uploaded() || scenario.distHasZip) {
      assets.push(
        { id: 62, name: 'Cortex-win-x64.zip', size: 13, browser_download_url: `https://github.com/${DIST}/releases/download/${TAG}/Cortex-win-x64.zip` },
        { id: 63, name: 'install.ps1', size: 13, browser_download_url: `https://github.com/${DIST}/releases/download/${TAG}/install.ps1` },
        { id: 64, name: 'Cortex-Installer.exe', size: 13, browser_download_url: `https://github.com/${DIST}/releases/download/${TAG}/Cortex-Installer.exe` },
      );
    }
    return json(200, { id: 6, assets });
  }
  if (url === `${api}/${DIST}`) return json(200, { private: false });
  return json(500, { message: `unstubbed ${method} ${url}` });
}) as typeof fetch;

const store = await import('../lib/builder/store');
type Job = NonNullable<ReturnType<typeof store.builderState>['activeJob']>;
const auth = await import('../lib/builder/auth');
const windows = await import('../lib/builder/windows-cloud');
const { BUILDER_JOBS_DIR } = await import('../lib/paths');
const { CORTEX_BUILDER_TARGET } = await import('../lib/cortex-develop-source');

auth.saveAuth({ kind: 'pat', accessToken: TOKEN, user: { login: 'octocat', name: 'Octo', avatarUrl: null }, scopes: ['repo', 'workflow'] } as Parameters<typeof auth.saveAuth>[0]);

function publishedJob(): void {
  const job = {
    id: `job-${Math.random().toString(16).slice(2)}`,
    targetId: 'cortex',
    state: 'completed' as const,
    phase: 'Release published',
    repo: SOURCE,
    publishRepo: DIST,
    tag: TAG,
    commit: COMMIT,
    startedAt: Date.now() - 60_000,
    completedAt: Date.now(),
    error: null,
    tail: '',
    result: { repo: DIST, tag: TAG },
    commands: null,
    buildDmg: false,
    windows: null,
  };
  store.writePrivateJson(path.join(BUILDER_JOBS_DIR, `${job.id}.json`), job);
  store.targetRecord('cortex').lastJob = job;
}

const current = () => store.targetRecord('cortex').lastJob!.windows!;
const step = () => windows.advanceWindowsBuilds();

try {
  // ── Happy path: dispatch → queued → running → copy → completed ─────
  publishedJob();
  assert.equal(windows.startWindowsBuild(CORTEX_BUILDER_TARGET)?.state, 'dispatching');
  assert.throws(() => windows.startWindowsBuild(CORTEX_BUILDER_TARGET), /already running/);
  await step();
  assert.equal(current().state, 'queued');
  const tagRef = calls.find((call) => call.url.endsWith('/git/refs'));
  assert.deepEqual(tagRef?.body, { ref: `refs/tags/builder-windows/${TAG}`, sha: COMMIT }, 'the run is pinned to the published commit by a Builder-owned tag');
  const dispatched = calls.find((call) => call.url.endsWith('/dispatches'));
  assert.deepEqual(dispatched?.body, { ref: `builder-windows/${TAG}`, inputs: { tag: TAG } });
  // release.yml starts a macOS cloud build on every pushed release tag; the pin must not match its triggers.
  const releaseTriggers = [...fs.readFileSync(path.join(process.cwd(), 'installer/ci/release.yml'), 'utf8').matchAll(/^\s+- '([^']+)'$/gm)].map((match) => match[1]);
  assert.ok(releaseTriggers.length >= 2, 'release.yml tag triggers found');
  const triggers = releaseTriggers.map((pattern) => new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*')}$`));
  assert.ok(triggers.some((regex) => regex.test(TAG)), `sanity: ${TAG} is a release.yml trigger`);
  assert.ok(!triggers.some((regex) => regex.test(windows.windowsPinRef(TAG))), `${windows.windowsPinRef(TAG)} must not trigger release.yml`);

  scenario.run = { status: 'in_progress', conclusion: null };
  await step();
  assert.equal(current().state, 'running');
  assert.equal(current().runId, 42, 'the run of the published commit is followed, not an older one');

  scenario.run = { status: 'completed', conclusion: 'success' };
  await step();
  assert.equal(current().state, 'completed', current().detail || '');
  assert.deepEqual(current().assets.map((entry) => entry.name).sort(), ['Cortex-Installer.exe', 'Cortex-win-x64.zip', 'install.ps1']);
  assert.match(fs.readFileSync(path.join(stubDir, 'curl.log'), 'utf8'), /assets\?name=Cortex-Installer\.exe/, 'the .exe installer is copied into the release');
  assert.match(current().command || '', /irm 'https:\/\/github\.com\/octocat\/cortex-ai-sessions-dist\/releases\/download\/cortex-v0\.0\.7\/install\.ps1' \| iex/);
  const curlLog = fs.readFileSync(path.join(stubDir, 'curl.log'), 'utf8');
  assert.ok(!curlLog.includes(TOKEN), 'the token never appears on curl\'s command line');
  assert.match(curlLog, /releases\/assets\/51/);
  assert.match(curlLog, /uploads\.github\.com\/repos\/octocat\/cortex-ai-sessions-dist\/releases\/6\/assets\?name=Cortex-win-x64\.zip/);
  assert.ok(!/support\.tar\.gz/.test(curlLog), 'the platform-neutral support bundle is not copied over the macOS one');
  const persisted = JSON.parse(fs.readFileSync(path.join(BUILDER_JOBS_DIR, `${store.targetRecord('cortex').lastJob!.id}.json`), 'utf8'));
  assert.equal(persisted.windows.state, 'completed', 'progress is persisted with the job');

  // ── A pin left by an earlier, unpublished attempt moves to the new commit ──
  scenario.run = { status: 'queued', conclusion: null };
  scenario.pinSha = 'd'.repeat(40);
  scenario.distTagSha = null;
  publishedJob();
  calls.length = 0;
  assert.equal(windows.startWindowsBuild(CORTEX_BUILDER_TARGET)?.state, 'dispatching');
  await step();
  assert.equal(current().state, 'queued', current().detail || '');
  const moved = calls.find((call) => call.method === 'PATCH' && call.url.endsWith(`/git/refs/tags/builder-windows/${TAG}`));
  assert.deepEqual(moved?.body, { sha: COMMIT, force: true }, 'the stale pin is moved to the commit being built');
  assert.ok(calls.some((call) => call.url.endsWith('/dispatches')), 'the build is dispatched after the pin moves');

  // ── …but never away from a release already published from it ───────────
  scenario.distTagSha = 'd'.repeat(40);
  publishedJob();
  calls.length = 0;
  windows.startWindowsBuild(CORTEX_BUILDER_TARGET);
  await step();
  assert.equal(current().state, 'failed');
  assert.match(current().detail || '', /already published/);
  assert.ok(!calls.some((call) => call.method === 'PATCH'), 'a pin behind a published release is left alone');
  assert.ok(!calls.some((call) => call.url.endsWith('/dispatches')), 'nothing is dispatched');
  scenario.pinSha = null;
  scenario.distTagSha = null;

  // ── No GitHub Actions minutes left ──────────────────────────────────
  scenario.run = { status: 'queued', conclusion: null };
  publishedJob();
  windows.startWindowsBuild(CORTEX_BUILDER_TARGET);
  await step();
  scenario.run = { status: 'completed', conclusion: 'failure' };
  scenario.annotation = 'The job was not started because recent account payments have failed or your spending limit needs to be increased.';
  await step();
  assert.equal(current().state, 'quota');
  assert.match(current().detail || '', /no minutes left/);
  assert.equal(current().runUrl, `https://github.com/${SOURCE}/actions/runs/42`);

  // ── An ordinary build failure is not reported as quota ──────────────
  publishedJob();
  windows.startWindowsBuild(CORTEX_BUILDER_TARGET);
  scenario.run = { status: 'queued', conclusion: null };
  await step();
  scenario.run = { status: 'completed', conclusion: 'failure' };
  scenario.annotation = 'Process completed with exit code 1.';
  await step();
  assert.equal(current().state, 'failed');
  assert.match(current().detail || '', /exit code 1/);
  // Retrying a finished Windows build is allowed.
  assert.equal(windows.startWindowsBuild(CORTEX_BUILDER_TARGET)?.state, 'dispatching');

  // ── The workflow mirrored itself already (DIST_REPO_TOKEN): no copy ──
  fs.rmSync(path.join(stubDir, 'curl.log'), { force: true });
  scenario.annotation = null;
  scenario.distHasZip = true;
  scenario.run = { status: 'completed', conclusion: 'success' };
  publishedJob();
  windows.startWindowsBuild(CORTEX_BUILDER_TARGET);
  await step();
  await step();
  await step();
  assert.equal(current().state, 'completed');
  assert.ok(!fs.existsSync(path.join(stubDir, 'curl.log')), 'assets already in the release are not uploaded again');
  scenario.distHasZip = false;

  // ── Parallel: Windows finishes before the macOS release is published ──
  scenario.distHasZip = false;
  fs.rmSync(path.join(stubDir, 'curl.log'), { force: true });
  scenario.run = { status: 'queued', conclusion: null };
  publishedJob();
  const running: Job = { ...store.targetRecord('cortex').lastJob!, state: 'running', completedAt: null, logPath: '/dev/null' };
  running.windows = windows.initialWindowsBuild(running, null);
  store.builderState().activeJob = running;
  await step();
  assert.equal(running.windows!.state, 'queued', 'the running job itself carries the Windows build');
  scenario.run = { status: 'completed', conclusion: 'success' };
  await step();
  assert.equal(running.windows!.state, 'publishing');
  assert.match(running.windows!.detail || '', /as soon as the macOS build is published/);
  assert.ok(!fs.existsSync(path.join(stubDir, 'curl.log')), 'nothing is copied before the macOS release exists');
  // A failed macOS build keeps the finished Windows build for its retry.
  running.state = 'error';
  assert.equal(windows.reusableWindowsBuild(running, TAG, COMMIT)?.state, 'publishing');
  assert.equal(windows.reusableWindowsBuild(running, 'cortex-v9.9.9', COMMIT), null, 'another tag starts its own build');
  assert.equal(windows.reusableWindowsBuild({ ...running, windows: { ...running.windows!, state: 'failed' } }, TAG, COMMIT), null, 'a failed build is not reused');
  // The macOS release is published: the waiting assets are copied.
  running.state = 'completed';
  store.builderState().activeJob = null;
  store.targetRecord('cortex').lastJob = running;
  await step();
  assert.equal(running.windows!.state, 'completed', running.windows!.detail || '');

  // ── Windows host on Actions: no local build creates the release ──────
  fs.rmSync(path.join(stubDir, 'curl.log'), { force: true });
  scenario.distMissing = true;
  scenario.run = { status: 'completed', conclusion: 'success' };
  publishedJob();
  const cloudOnly: Job = { ...store.targetRecord('cortex').lastJob!, state: 'running', completedAt: null, logPath: '/dev/null' };
  cloudOnly.windows = windows.initialWindowsBuild(cloudOnly, null, { prerelease: false, publishBranch: 'main' });
  store.builderState().activeJob = cloudOnly;
  await step();
  await step();
  assert.equal(cloudOnly.windows!.state, 'completed', `${cloudOnly.windows!.detail}`);
  const createdRelease = calls.filter((call) => call.method === 'POST' && call.url === `https://api.github.com/repos/${DIST}/releases`).at(-1);
  assert.deepEqual(
    { tag: (createdRelease?.body as Record<string, unknown>)?.tag_name, draft: (createdRelease?.body as Record<string, unknown>)?.draft, prerelease: (createdRelease?.body as Record<string, unknown>)?.prerelease },
    { tag: TAG, draft: false, prerelease: false },
    'an Actions-only release is created, published and stable',
  );
  assert.match(String((createdRelease?.body as Record<string, unknown>)?.body), new RegExp(`<!-- cortex-builder-source ${SOURCE}@${COMMIT} -->`), 'it carries the source marker retries read');
  store.builderState().activeJob = null;

  // ── Windows host, local build: the bundled PowerShell release ─────────
  {
    const local = await import('../lib/builder/windows-local');
    const run = local.windowsLocalRun({ target: CORTEX_BUILDER_TARGET, workspace: '/w', tag: TAG, sourceRepo: SOURCE, publishRepo: DIST, publishTarget: 'main', token: TOKEN });
    assert.equal(run.command, 'powershell.exe');
    const script = run.args[run.args.indexOf('-File') + 1];
    assert.match(script, /release-windows-local\.ps1$/);
    assert.ok(!script.startsWith('/w'), 'Cortex\'s own copy runs, never the workspace\'s');
    assert.deepEqual(run.args.slice(-3), [TAG, '-TargetArch', 'x64'], 'x64 only');
    assert.ok(!run.args.some((arg) => arg.includes(TOKEN)), 'the token is not on the command line');
    assert.equal(run.env.GITHUB_TOKEN, TOKEN);
    assert.equal(run.env.CORTEX_BUILDER_RELEASE, '1');
    assert.equal(run.env.CORTEX_SOURCE_DIR, '/w');
    assert.equal(run.env.PUBLISH_REPO, DIST);
    assert.equal(run.env.CORTEX_RELEASE_REQUIRE, 'windows', 'a Windows PC publishes Windows only');
    assert.equal(run.env.CORTEX_RELEASE_PRERELEASE, '0', 'stable, so installers find it');
    assert.equal(run.env.BUILD_EXE, '1');
    assert.equal(run.env.CORTEX_INSTALLER_DISTRIBUTION_REPO, DIST, 'the .exe installs from the user\'s repository');
    assert.match(String(run.env.CORTEX_INSTALL_SCRIPT), /install\.ps1$/);
    assert.equal(local.installerSupportsRepoOverride(process.cwd()), true, 'this source\'s build-installer.ps1 supports the override');
    assert.equal(local.installerSupportsRepoOverride('/nonexistent'), false);
    const releaseScript = fs.readFileSync(path.join(process.cwd(), 'release-windows-local.ps1'), 'utf8');
    assert.match(releaseScript, /'--prerelease', \$\(if \(\$PublishPrerelease\)/, 'finalize follows the requested channel');
    assert.match(fs.readFileSync(path.join(process.cwd(), 'release/windows-local-common.ps1'), 'utf8'), /'--prerelease', \$\(if \(\$PublishPrerelease\)/, 'open follows the requested channel');
    assert.match(fs.readFileSync(path.join(process.cwd(), 'electron/copy-assets.mjs'), 'utf8'), /'release-windows-local\.ps1',\s+path\.join\('release', 'windows-local-common\.ps1'\),\s+'install\.ps1',/, 'the Windows release script ships with Builder');
  }

  // ── Source repository without the workflow ──────────────────────────
  scenario.workflow = 'missing';
  publishedJob();
  windows.startWindowsBuild(CORTEX_BUILDER_TARGET);
  await step();
  assert.equal(current().state, 'unavailable');
  assert.match(current().detail || '', /"workflow" permission/);

  // ── GitHub refuses the dispatch ─────────────────────────────────────
  scenario.workflow = 'active';
  scenario.dispatchStatus = 422;
  publishedJob();
  windows.startWindowsBuild(CORTEX_BUILDER_TARGET);
  await step();
  assert.equal(current().state, 'failed');
  assert.match(current().detail || '', /Actions is disabled/);

  // ── A dropped upload is retried; then only the copy is retried ──────
  {
    const failUploads = path.join(stubDir, 'fail-uploads');
    const earlierLog = fs.readFileSync(curlLogPath, 'utf8');
    const finishRun = async () => {
      fs.rmSync(curlLogPath, { force: true });
      scenario.workflow = 'active';
      scenario.dispatchStatus = 204;
      scenario.annotation = null;
      scenario.distHasZip = false;
      scenario.run = { status: 'queued', conclusion: null };
      publishedJob();
      windows.startWindowsBuild(CORTEX_BUILDER_TARGET);
      await step();
      scenario.run = { status: 'completed', conclusion: 'success' };
      await step();
    };

    fs.writeFileSync(failUploads, '1');
    await finishRun();
    assert.equal(current().state, 'publishing', 'one dropped connection does not fail the build');
    assert.match(current().detail || '', /interrupted .*56.*trying again \(2 of 4\)/);
    await step();
    assert.equal(current().state, 'completed', current().detail || '');
    assert.match(fs.readFileSync(curlLogPath, 'utf8'), /--retry 3 --retry-all-errors/, 'downloads retry on their own');

    fs.writeFileSync(failUploads, '99');
    await finishRun();
    for (let attempt = 0; attempt < 3; attempt += 1) await step();
    assert.equal(current().state, 'failed');
    assert.equal(current().built, true);
    assert.match(current().detail || '', /succeeded, but Builder could not add it to the release/);
    const dispatches = calls.filter((call) => call.url.endsWith('/dispatches')).length;
    fs.writeFileSync(failUploads, '0');
    assert.equal(windows.startWindowsBuild(CORTEX_BUILDER_TARGET)?.state, 'publishing', 'a retry after a failed copy copies again');
    await step();
    assert.equal(current().state, 'completed', current().detail || '');
    assert.equal(calls.filter((call) => call.url.endsWith('/dispatches')).length, dispatches, 'no second run, no extra Actions minutes');
    fs.writeFileSync(curlLogPath, earlierLog + fs.readFileSync(curlLogPath, 'utf8'));
  }

  // ── Cancel from the release studio ──────────────────────────────────
  publishedJob();
  windows.startWindowsBuild(CORTEX_BUILDER_TARGET);
  await assert.rejects(windows.cancelWindowsBuild(CORTEX_BUILDER_TARGET), /not started the Windows run yet/, 'nothing to cancel before the dispatch');
  scenario.run = { status: 'in_progress', conclusion: null };
  await step();
  await step();
  assert.equal(current().state, 'running');
  const cancelled = await windows.cancelWindowsBuild(CORTEX_BUILDER_TARGET);
  assert.equal(cancelled.state, 'canceled');
  assert.ok(calls.some((call) => call.method === 'POST' && call.url.endsWith('/actions/runs/42/cancel')), 'the GitHub run is cancelled');
  assert.equal(windows.windowsBuildActive(current()), false, 'a cancelled build is finished');
  // A poll already in flight cannot bring it back.
  scenario.run = { status: 'completed', conclusion: 'cancelled' };
  await step();
  assert.equal(current().state, 'canceled');
  const persistedCancel = JSON.parse(fs.readFileSync(path.join(BUILDER_JOBS_DIR, `${store.targetRecord('cortex').lastJob!.id}.json`), 'utf8'));
  assert.equal(persistedCancel.windows.state, 'canceled');
  await assert.rejects(windows.cancelWindowsBuild(CORTEX_BUILDER_TARGET), /no Windows build running/);
  // "Build Windows again" starts a new run.
  assert.equal(windows.startWindowsBuild(CORTEX_BUILDER_TARGET)?.state, 'dispatching');
  // A run that finished on GitHub between two polls is not reported as cancelled.
  scenario.run = { status: 'queued', conclusion: null };
  await step();
  scenario.run = { status: 'completed', conclusion: 'success' };
  await assert.rejects(windows.cancelWindowsBuild(CORTEX_BUILDER_TARGET), /already finished/);
  assert.equal(current().state, 'queued', 'the next poll reports how it ended');

  // ── Stop of the release stops the Windows half too ──────────────────
  {
    const cancelCalls = () => calls.filter((call) => call.method === 'POST' && call.url.endsWith('/actions/runs/42/cancel')).length;
    // A running run is cancelled on GitHub at once.
    publishedJob();
    windows.startWindowsBuild(CORTEX_BUILDER_TARGET);
    scenario.run = { status: 'in_progress', conclusion: null };
    await step();
    await step();
    assert.equal(current().state, 'running');
    let before = cancelCalls();
    await windows.stopWindowsWithRelease('cortex');
    assert.equal(current().state, 'canceled');
    assert.equal(current().cancelPending, false);
    assert.equal(cancelCalls(), before + 1, 'Stop cancels the GitHub run');

    // Stopped before GitHub created the run: cancelled once it appears.
    publishedJob();
    windows.startWindowsBuild(CORTEX_BUILDER_TARGET);
    await step(); // dispatched, queued, no run id yet
    store.targetRecord('cortex').lastJob!.windows!.runId = null;
    scenario.run = { status: 'queued', conclusion: null };
    before = cancelCalls();
    await windows.stopWindowsWithRelease('cortex');
    assert.equal(current().state, 'canceled');
    assert.equal(cancelCalls(), before + 1, 'the run listed right after dispatch is found and cancelled');
    assert.equal(windows.windowsBuildActive(current()), false);

    // Stopped while the dispatch request is in flight: the run it starts is
    // still found and cancelled, and the dispatch cannot revive the build.
    publishedJob();
    windows.startWindowsBuild(CORTEX_BUILDER_TARGET);
    before = cancelCalls();
    const inFlight = step();
    await windows.stopWindowsWithRelease('cortex');
    await inFlight;
    assert.equal(current().state, 'canceled', 'the finished dispatch does not overwrite the stop');
    assert.ok(current().dispatchedAt, 'its dispatch time is kept so the run can be found');
    await step();
    assert.equal(current().cancelPending, false);
    assert.equal(cancelCalls(), before + 1, 'the run started by the in-flight dispatch is cancelled');

    // Stopped while still dispatching: nothing on GitHub yet, nothing to cancel later.
    publishedJob();
    windows.startWindowsBuild(CORTEX_BUILDER_TARGET);
    before = cancelCalls();
    const dispatchesBefore = calls.filter((call) => call.url.endsWith('/dispatches')).length;
    await windows.stopWindowsWithRelease('cortex');
    assert.equal(current().cancelPending, true, 'kept pending until the dispatch question is settled');
    await step();
    assert.equal(current().state, 'canceled');
    assert.equal(current().cancelPending, false);
    assert.equal(calls.filter((call) => call.url.endsWith('/dispatches')).length, dispatchesBefore, 'a stopped build is never dispatched');
    assert.equal(cancelCalls(), before);
  }

  // ── Only a published release gets a Windows build ───────────────────
  store.targetRecord('cortex').lastJob = { ...store.targetRecord('cortex').lastJob!, state: 'error', windows: null };
  assert.equal(windows.startWindowsBuild(CORTEX_BUILDER_TARGET), null);
  assert.equal(windows.windowsInstallCommand("o'wner/r", 'cortex-v1.0.0').includes("'o''wner/r'"), true, 'PowerShell quoting');

  console.log('Cortex Builder Windows cloud build verification passed.');
} finally {
  fs.rmSync(stateDir, { recursive: true, force: true });
  fs.rmSync(stubDir, { recursive: true, force: true });
}

// ── Published download URLs ──────────────────────────────────────────
// The driver uploads into a draft; its asset URLs (`untagged-…`) 404 once the
// release is published, so the job result carries tag URLs instead.
{
  const core = await import('../lib/builder/core');
  const fixed = core.withPublishedAssetUrls({
    repo: DIST,
    tag: TAG,
    assets: {
      dmg: { name: 'Cortex-Installer.dmg', browser_download_url: `https://github.com/${DIST}/releases/download/untagged-9d83edc77fb9e21487bd/Cortex-Installer.dmg` },
      install: { id: 7, name: 'install.sh' },
    },
  } as Parameters<typeof core.withPublishedAssetUrls>[0]);
  const assets = fixed.assets as Record<string, { browser_download_url: string; id?: number }>;
  assert.equal(assets.dmg.browser_download_url, `https://github.com/${DIST}/releases/download/${TAG}/Cortex-Installer.dmg`);
  assert.equal(assets.install.id, 7, 'other asset fields are kept');
  console.log('Cortex Builder published asset URL verification passed.');
}
