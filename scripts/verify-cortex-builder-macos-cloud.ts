// Verifier for the macOS half of a release made on a Windows PC
// (lib/builder/macos-cloud.ts on the lib/builder/cloud-build.ts engine):
// dispatching release.yml on a Builder pin with builder_source_release, waiting
// for the Windows release, copying only the macOS apps (the support bundle only
// when missing), quota and outdated-workflow reporting, and the workflow
// template's Builder mode.
//
// Hermetic: GitHub's API is a fetch stub, `curl` is a scripted stand-in on PATH,
// and every Builder path is redirected into a temp directory.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { writeCliExecutable } from './test-cli-executable.mjs';

const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-builder-mac-state-'));
const stubDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-builder-mac-stub-'));
const TOKEN = 'ghp_stubtoken0123456789abcdefghijklmnop';
const SOURCE = 'octocat/cortex-ai-source';
const DIST = 'octocat/cortex-ai-sessions-dist';
const TAG = 'cortex-v0.0.9';
const PIN = `builder-macos/${TAG}`;
const COMMIT = 'c'.repeat(40);

process.env.CORTEX_BUILDER_STATE_DIR = stateDir;
process.env.CORTEX_PROJECT_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-builder-mac-project-'));

if (process.platform === 'win32') writeCliExecutable(path.join(stubDir, 'curl.exe'), `
const fs = require('node:fs'), path = require('node:path');
const dir = ${JSON.stringify(stubDir)}, token = ${JSON.stringify(TOKEN)};
const args = process.argv.slice(2);
const cfg = args[args.indexOf('--config') + 1];
if (!cfg || !fs.readFileSync(cfg, 'utf8').includes('Authorization: Bearer ' + token)) process.exit(2);
fs.appendFileSync(path.join(dir, 'curl.log'), args.join(' ') + '\\n');
if (args.includes('-o')) fs.writeFileSync(args[args.indexOf('-o') + 1], 'mac-bytes');
`);
else fs.writeFileSync(path.join(stubDir, 'curl'), `#!/bin/sh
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
[ -n "$out" ] && printf 'mac-bytes' > "$out"
exit 0
`, { mode: 0o755 });
process.env.PATH = `${stubDir}${path.delimiter}${process.env.PATH}`;

const scenario = {
  dispatchStatus: 204,
  dispatchMessage: '',
  run: { status: 'queued', conclusion: null as string | null },
  annotation: null as string | null,
  /** A source release of the pin left by an earlier attempt. */
  staleSourceRelease: true,
  /** The Windows release already carries support.tar.gz. */
  distHasSupport: true,
  workflowHasBuilderInput: true,
};
const calls: { method: string; url: string; body?: unknown }[] = [];
const curlLogPath = path.join(stubDir, 'curl.log');
const curlLog = () => (fs.existsSync(curlLogPath) ? fs.readFileSync(curlLogPath, 'utf8') : '');
const uploadedNames = () => [...curlLog().matchAll(/assets\?name=([^\s]+)/g)].map((match) => decodeURIComponent(match[1]));

const json = (status: number, body: unknown) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const run = () => ({ id: 77, html_url: `https://github.com/${SOURCE}/actions/runs/77`, ...scenario.run, created_at: new Date().toISOString(), head_sha: COMMIT, event: 'workflow_dispatch' });
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  const method = init?.method || 'GET';
  calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
  const api = 'https://api.github.com/repos';
  if (url === `${api}/${SOURCE}/actions/workflows/release.yml`) return json(200, { state: 'active' });
  if (url.startsWith(`${api}/${SOURCE}/contents/.github/workflows/release.yml?ref=`)) {
    const text = scenario.workflowHasBuilderInput ? 'on:\n  workflow_dispatch:\n    inputs:\n      builder_source_release:\n' : 'on: push\n';
    return json(200, { encoding: 'base64', content: Buffer.from(text).toString('base64') });
  }
  if (url === `${api}/${SOURCE}/git/ref/tags/${PIN}`) return json(404, { message: 'Not Found' });
  if (url === `${api}/${SOURCE}/git/ref/tags/${TAG}`) throw new Error('the release tag itself must never be touched in the source repository');
  if (url === `${api}/${SOURCE}/git/refs` && method === 'POST') return json(201, {});
  if (url === `${api}/${SOURCE}/releases?per_page=100`) {
    const releases = [{ id: 1, tag_name: TAG, assets: [{ id: 9, name: 'Cortex-win-x64.zip', size: 5, browser_download_url: 'x' }] }];
    if (scenario.staleSourceRelease || scenario.run.conclusion === 'success') {
      releases.push({ id: 70, tag_name: PIN, assets: [
        { id: 71, name: 'Cortex-arm64.zip', size: 9, browser_download_url: 'a' },
        { id: 72, name: 'Cortex-x64.zip', size: 9, browser_download_url: 'b' },
        { id: 73, name: 'install.sh', size: 9, browser_download_url: 'c' },
        { id: 74, name: 'support.tar.gz', size: 9, browser_download_url: 'd' },
      ] } as never);
    }
    return json(200, releases);
  }
  if (url === `${api}/${SOURCE}/releases/70` && method === 'DELETE') {
    scenario.staleSourceRelease = false;
    return json(204, null);
  }
  if (url === `${api}/${SOURCE}/actions/workflows/release.yml/dispatches`) {
    return scenario.dispatchStatus === 204 ? json(204, null) : json(scenario.dispatchStatus, { message: scenario.dispatchMessage });
  }
  if (url.startsWith(`${api}/${SOURCE}/actions/workflows/release.yml/runs`)) return json(200, { workflow_runs: [run()] });
  if (url === `${api}/${SOURCE}/actions/runs/77`) return json(200, run());
  if (url === `${api}/${SOURCE}/actions/runs/77/cancel` && method === 'POST') return json(202, {});
  if (url === `${api}/${SOURCE}/actions/runs/77/jobs`) return json(200, { jobs: [{ id: 900, conclusion: 'failure' }] });
  if (url === `${api}/${SOURCE}/check-runs/900/annotations`) return json(200, scenario.annotation ? [{ message: scenario.annotation }] : []);
  if (url === `${api}/${DIST}/releases/tags/${TAG}`) {
    const assets = [
      { id: 61, name: 'Cortex-win-x64.zip', size: 5, browser_download_url: `https://github.com/${DIST}/releases/download/${TAG}/Cortex-win-x64.zip` },
      ...(scenario.distHasSupport ? [{ id: 62, name: 'support.tar.gz', size: 3, browser_download_url: `https://github.com/${DIST}/releases/download/${TAG}/support.tar.gz` }] : []),
    ];
    for (const name of uploadedNames()) assets.push({ id: 100 + assets.length, name, size: 9, browser_download_url: `https://github.com/${DIST}/releases/download/${TAG}/${name}` });
    return json(200, { id: 6, assets });
  }
  if (url === `${api}/${DIST}`) return json(200, { private: false });
  return json(500, { message: `unstubbed ${method} ${url}` });
}) as typeof fetch;

const store = await import('../lib/builder/store');
type Job = NonNullable<ReturnType<typeof store.builderState>['activeJob']>;
const auth = await import('../lib/builder/auth');
const macos = await import('../lib/builder/macos-cloud');
const { BUILDER_JOBS_DIR } = await import('../lib/paths');
const { CORTEX_BUILDER_TARGET } = await import('../lib/cortex-develop-source');

auth.saveAuth({ kind: 'pat', accessToken: TOKEN, user: { login: 'octocat', name: 'Octo', avatarUrl: null }, scopes: ['repo', 'workflow'] } as Parameters<typeof auth.saveAuth>[0]);

function windowsJob(state: 'running' | 'completed'): Job {
  const job: Job = {
    id: `job-${Math.random().toString(16).slice(2)}`,
    targetId: 'cortex',
    state,
    phase: state === 'running' ? 'Building' : 'Release published',
    repo: SOURCE,
    publishRepo: DIST,
    tag: TAG,
    commit: COMMIT,
    startedAt: Date.now() - 60_000,
    completedAt: state === 'completed' ? Date.now() : null,
    error: null,
    tail: '',
    result: state === 'completed' ? { repo: DIST, tag: TAG } : null,
    commands: null,
    buildDmg: false,
    windows: null,
    logPath: '/dev/null',
  };
  job.macos = macos.initialMacosBuild(job, null);
  job.buildMacos = true;
  store.writePrivateJson(path.join(BUILDER_JOBS_DIR, `${job.id}.json`), job);
  return job;
}

const step = () => macos.advanceMacosBuilds();

try {
  // ── Workflow template: Builder mode never publishes to the distribution ──
  {
    const template = fs.readFileSync(path.join(process.cwd(), 'installer/ci/release.yml'), 'utf8');
    assert.match(template, /^ {6}builder_source_release:\n/m, 'release.yml takes the Builder input');
    assert.match(template, /HAS_DIST_TOKEN: \$\{\{ secrets\.DIST_REPO_TOKEN != '' && inputs\.builder_source_release == '' \}\}/, 'a Builder run never mirrors to the distribution repository');
    assert.match(template, /tag_name: \$\{\{ env\.BUILDER_SOURCE_RELEASE \}\}/, 'a Builder run publishes to the pin release');
    assert.match(template, /"builder-macos\/\$RELEASE_TAG"/, 'the pin must be builder-macos/<tag>');
    for (const step of ['Refuse rewriting a published source tag', 'Stage private source release', 'Publish complete private release']) {
      assert.match(template, new RegExp(`- name: ${step}\\n {8}if: env\\.BUILDER_SOURCE_RELEASE == ''`), `${step} is skipped for a Builder run`);
    }
    const triggers = [...template.matchAll(/^\s+- '([^']+)'$/gm)].map((match) => new RegExp(`^${match[1].replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*')}$`));
    assert.ok(triggers.some((regex) => regex.test(TAG)), 'sanity: the release tag is a trigger');
    assert.ok(!triggers.some((regex) => regex.test(macos.macosPinRef(TAG))), 'the pin never triggers release.yml by push');
  }

  // ── Safety check reads the workflow at the release commit ──────────
  assert.equal((await macos.macosWorkflowAcceptsBuilder(TOKEN, SOURCE, COMMIT)).ok, true);
  scenario.workflowHasBuilderInput = false;
  assert.match((await macos.macosWorkflowAcceptsBuilder(TOKEN, SOURCE, COMMIT)).detail, /older than this Builder/);
  scenario.workflowHasBuilderInput = true;

  // ── Parallel with the Windows build: dispatch → run → wait → copy ──
  const running = windowsJob('running');
  store.builderState().activeJob = running;
  await step();
  assert.equal(running.macos!.state, 'queued', running.macos!.detail || '');
  assert.deepEqual(calls.find((call) => call.url.endsWith('/git/refs'))?.body, { ref: `refs/tags/${PIN}`, sha: COMMIT }, 'pinned to the release commit by a Builder tag');
  assert.ok(calls.some((call) => call.method === 'DELETE' && call.url.endsWith(`/${SOURCE}/releases/70`)), 'a stale pin release from an earlier attempt is removed first');
  assert.deepEqual(calls.find((call) => call.url.endsWith('/dispatches'))?.body, { ref: PIN, inputs: { tag: TAG, builder_source_release: PIN } });

  scenario.run = { status: 'in_progress', conclusion: null };
  await step();
  assert.equal(running.macos!.state, 'running');
  assert.equal(running.macos!.runId, 77);

  scenario.run = { status: 'completed', conclusion: 'success' };
  await step();
  assert.equal(running.macos!.state, 'publishing');
  assert.match(running.macos!.detail || '', /as soon as the Windows build is published/);
  assert.equal(uploadedNames().length, 0, 'nothing is copied before the Windows release exists');

  // The Windows release is published: the macOS apps join it.
  running.state = 'completed';
  store.builderState().activeJob = null;
  store.targetRecord('cortex').lastJob = running;
  await step();
  assert.equal(running.macos!.state, 'completed', running.macos!.detail || '');
  assert.deepEqual(uploadedNames().sort(), ['Cortex-arm64.zip', 'Cortex-x64.zip', 'install.sh'], 'the Windows release keeps its own support bundle');
  assert.match(curlLog(), /releases\/assets\/71/, 'downloaded from the pin release');
  assert.deepEqual(running.macos!.assets.map((entry) => entry.name).sort(), ['Cortex-arm64.zip', 'Cortex-x64.zip', 'install.sh']);
  assert.match(running.macos!.command || '', /curl -fsSL 'https:\/\/github\.com\/octocat\/cortex-ai-sessions-dist\/releases\/download\/cortex-v0\.0\.9\/install\.sh' \| CORTEX_PUBLIC_REPO=/);
  const stored = JSON.parse(fs.readFileSync(path.join(BUILDER_JOBS_DIR, `${running.id}.json`), 'utf8'));
  assert.equal(stored.macos.state, 'completed', 'progress is persisted with the job');
  assert.equal(stored.windows, null, 'the Windows half is untouched');

  // ── A release without a support bundle gets the macOS one ──────────
  fs.rmSync(curlLogPath, { force: true });
  scenario.distHasSupport = false;
  scenario.staleSourceRelease = false;
  scenario.run = { status: 'completed', conclusion: 'success' };
  const bare = windowsJob('completed');
  store.targetRecord('cortex').lastJob = bare;
  await step();
  await step();
  await step();
  assert.equal(bare.macos!.state, 'completed', bare.macos!.detail || '');
  assert.ok(uploadedNames().includes('support.tar.gz'), 'support.tar.gz is copied when missing');
  scenario.distHasSupport = true;

  // ── No minutes left ────────────────────────────────────────────────
  fs.rmSync(curlLogPath, { force: true });
  scenario.run = { status: 'completed', conclusion: 'failure' };
  scenario.annotation = 'The job was not started because your account has reached its spending limit.';
  store.targetRecord('cortex').lastJob = windowsJob('completed');
  await step();
  await step();
  assert.equal(store.targetRecord('cortex').lastJob!.macos!.state, 'quota');
  assert.match(store.targetRecord('cortex').lastJob!.macos!.detail || '', /macOS apps was skipped\. The Windows release is complete/);
  scenario.annotation = null;

  // ── An older release.yml refuses Builder's input ────────────────────
  scenario.dispatchStatus = 422;
  scenario.dispatchMessage = 'Unexpected inputs provided: ["builder_source_release"]';
  store.targetRecord('cortex').lastJob = windowsJob('completed');
  await step();
  assert.equal(store.targetRecord('cortex').lastJob!.macos!.state, 'failed');
  assert.match(store.targetRecord('cortex').lastJob!.macos!.detail || '', /older than this Builder\. Sync the source/);
  scenario.dispatchStatus = 204;

  // ── Retry from the result view; only a published release ────────────
  scenario.run = { status: 'queued', conclusion: null };
  assert.equal(macos.startMacosBuild(CORTEX_BUILDER_TARGET)?.state, 'dispatching');
  assert.throws(() => macos.startMacosBuild(CORTEX_BUILDER_TARGET), /macOS build is already running/);
  await step();
  assert.equal(store.targetRecord('cortex').lastJob!.macos!.state, 'queued');
  assert.equal((await macos.cancelMacosBuild(CORTEX_BUILDER_TARGET)).state, 'canceled');
  store.targetRecord('cortex').lastJob = { ...store.targetRecord('cortex').lastJob!, state: 'error', macos: null };
  assert.equal(macos.startMacosBuild(CORTEX_BUILDER_TARGET), null);

  console.log('Cortex Builder macOS cloud build verification passed.');
} finally {
  fs.rmSync(stateDir, { recursive: true, force: true });
  fs.rmSync(stubDir, { recursive: true, force: true });
}
