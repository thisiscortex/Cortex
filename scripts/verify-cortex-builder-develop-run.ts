// Verifier for the Builder development loop (lib/builder/develop-run.ts and
// app/api/builder/develop-run): start, restart (the old process tree is gone and
// its late exit cannot clobber the new run), a failing restart that reports a
// readable error excerpt, recovery after a fix, stop, and that Cortex's own UI
// reads only the tail-free progress view.
//
// Hermetic: the "development app" is a tiny bun script in a throwaway git
// checkout under $HOME (Builder refuses workspaces under /tmp and /var).

import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-builder-devrun-state-'));
process.env.CORTEX_BUILDER_STATE_DIR = stateDir;
const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-builder-devrun-project-'));
process.env.CORTEX_PROJECT_DIR = projectDir;
fs.writeFileSync(path.join(projectDir, 'settings.json'), JSON.stringify({ installedProducts: { 'cortex-builder': true } }));
const workspace = fs.mkdtempSync(path.join(os.homedir(), '.cortex-builder-devrun-verify-'));
process.env.CORTEX_DEVELOP_WORKSPACE = workspace;

process.env.CORTEX_BUILDER_DEV_STOP_GRACE_MS = '3000';

// The fixture mirrors Cortex's electron-dev.js: a launcher that starts the app
// in its OWN process group and shuts it down gracefully on SIGTERM, while the
// app holds a single-instance lock (like Electron) and takes 1.5 s to quit. The
// direct child (bun) exits at once, so a stop that only waits for it lets the
// next run collide with the old app's lock.
const READY = 'Next.js ready — starting Electron';
fs.writeFileSync(path.join(workspace, 'app.js'), `
const fs = require('fs');
fs.writeFileSync('app.lock', String(process.pid));
setTimeout(() => console.log(${JSON.stringify(READY)} + ' on ' + process.env.PORT), 300);
// Like Electron: a broken main.js prints its load error and stays open behind
// the error dialog; a healthy one loads the window, which calls /api/status.
if (process.env.MAIN_ERROR) setTimeout(() => console.error("App threw an error during load\\n/ws/electron/main.js:2\\nconst = ;\\n      ^\\nSyntaxError: Unexpected token '='"), 500);
else setTimeout(() => console.log(' GET /api/status 200 in 12ms'), 500);
if (!process.env.STUBBORN) process.on('SIGTERM', () => setTimeout(() => { fs.rmSync('app.lock', { force: true }); process.exit(0); }, 1500));
else process.on('SIGTERM', () => {});
setInterval(() => {}, 1000);
`);
function writeApp(mode: 'ok' | 'broken' | 'stubborn' | 'main-error') {
  fs.writeFileSync(path.join(workspace, 'dev.js'), mode === 'broken'
    ? `console.error('SyntaxError: Unexpected token in electron/main.js');\nprocess.exit(1);\n`
    : `
const { spawn } = require('child_process');
const fs = require('fs');
if (fs.existsSync('app.lock')) {
  const pid = Number(fs.readFileSync('app.lock', 'utf8'));
  try { process.kill(pid, 0); console.log('single-instance lock held by ' + pid + ', quitting'); process.exit(0); } catch {}
}
const app = spawn(process.execPath, ['app.js'], { detached: true, stdio: 'inherit', env: { ...process.env, ${mode === 'stubborn' ? "STUBBORN: '1'" : mode === 'main-error' ? "MAIN_ERROR: '1'" : ''} } });
fs.writeFileSync('app.pid', String(app.pid));
// Like the real launcher seen in E2E: it signals the app and is gone while the app still quits.
process.on('SIGTERM', () => { try { process.kill(-app.pid, 'SIGTERM'); } catch {} process.exit(0); });
app.on('exit', (code) => process.exit(code ?? 0));
`);
}
fs.writeFileSync(path.join(workspace, 'package.json'), JSON.stringify({ name: 'devrun-fixture', scripts: { 'electron:dev': 'bun dev.js' } }));
fs.mkdirSync(path.join(workspace, 'node_modules', '.bin'), { recursive: true });
writeApp('ok');
execFileSync('git', ['init', '-q'], { cwd: workspace });

const {
  electronDevelopRunProgress,
  electronDevelopRunStatus,
  restartElectronDevelopRun,
  startElectronDevelopRun,
  stopAllDevelopRunsForQuit,
  stopElectronDevelopRun,
  stopElectronDevelopRunAndWait,
} = await import('../lib/builder/develop-run');
const { builderMcpToken } = await import('../lib/builder/status');
const route = await import('../app/api/builder/develop-run/route');
const { actOnCortexApp, cortexAppState } = await import('../lib/builder/cortex-app');
const { CORTEX_BUILDER_TARGET } = await import('../lib/cortex-develop-source');
const { builderState, setActiveTargetId } = await import('../lib/builder/store');

async function waitFor(predicate: () => boolean, label: string, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}: ${JSON.stringify(electronDevelopRunStatus())}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}
const run = () => electronDevelopRunStatus()!;
const appPid = () => Number(fs.readFileSync(path.join(workspace, 'app.pid'), 'utf8'));
function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

try {
  // ── Start ───────────────────────────────────────────────────
  const started = await startElectronDevelopRun();
  assert.equal(started.trigger, 'start');
  assert.equal(started.stage, 'launching');
  assert.ok(started.port && started.port >= 31000 && started.port <= 31999, 'the Cortex range');
  await waitFor(() => run().state === 'running', 'the first run to be ready');
  assert.equal(run().stage, 'ready');
  assert.ok(run().readyAt && run().readyAt! >= run().startedAt);
  assert.match(electronDevelopRunStatus()!.tail, new RegExp(`on ${started.port}`), 'the selected port reaches the app through PORT');
  const firstStartedAt = run().startedAt;

  // A second start while running returns the same run instead of a new one.
  assert.equal((await startElectronDevelopRun()).startedAt, firstStartedAt);

  // ── Restart replaces the whole process tree ────────────────
  const firstApp = appPid();
  const restartPromise = restartElectronDevelopRun();
  assert.equal(run().stopReason, 'restart', 'the old run\'s stop is the first step of the restart');
  const restarted = await restartPromise;
  assert.equal(restarted.trigger, 'restart');
  assert.equal(restarted.stopReason, null);
  assert.ok(!alive(firstApp), 'the old app (in its own process group) is gone before the new run starts');
  await waitFor(() => run().state === 'running', 'the restarted run to be ready');
  await new Promise((resolve) => setTimeout(resolve, 600));
  assert.equal(run().state, 'running', 'the new run did not collide with the old app\'s lock');
  assert.doesNotMatch(electronDevelopRunStatus()!.tail, /lock held/);
  assert.equal(run().trigger, 'restart');
  assert.equal(run().port, started.port, 'a restart keeps the app on the same port, so its URL does not change');
  assert.ok(run().readyAt! - run().startedAt >= 1_500, 'the restart time includes stopping the old app');

  // ── An app that ignores SIGTERM is killed after the grace window ──
  writeApp('stubborn');
  await restartElectronDevelopRun();
  await waitFor(() => run().state === 'running', 'the stubborn app to start');
  const stubborn = appPid();
  writeApp('ok');
  const startedKill = Date.now();
  await restartElectronDevelopRun();
  assert.ok(!alive(stubborn), 'a process that ignores SIGTERM is SIGKILLed');
  if (process.platform !== 'win32') assert.ok(Date.now() - startedKill >= 3_000, 'it first got the graceful window');
  else assert.ok(Date.now() - startedKill < 15_000, 'Windows taskkill completes the exact owned tree within the stop deadline');
  await waitFor(() => run().state === 'running', 'the run after a forced kill to be ready');
  fs.rmSync(path.join(workspace, 'app.lock'), { force: true });

  // ── A broken change: restart fails with a readable excerpt ──
  writeApp('broken');
  await restartElectronDevelopRun();
  await waitFor(() => run().state === 'error', 'the broken restart to fail');
  assert.equal(run().stage, 'error');
  const failed = electronDevelopRunProgress()!;
  assert.ok(!('tail' in failed) && !('workspace' in failed), 'the UI view carries no log tail or path');
  assert.match(failed.errorExcerpt || '', /SyntaxError: Unexpected token/, 'the error excerpt shows what broke');
  assert.match(failed.error || '', /exited with 1/);

  // ── Fix and restart: nothing runs, so it is a plain start ──
  writeApp('ok');
  assert.equal((await restartElectronDevelopRun()).trigger, 'start', 'restarting with nothing running starts fresh');
  await waitFor(() => run().state === 'running', 'the app to recover');

  // ── A broken main process: the server is up, the process lives, it still failed ──
  writeApp('main-error');
  await restartElectronDevelopRun();
  await waitFor(() => run().state === 'error', 'the main-process load error to fail the run');
  assert.ok(run().serverReadyAt, 'the server line alone did not count as ready');
  assert.equal(run().readyAt, null);
  assert.equal(run().error, 'App threw an error during load');
  assert.match(run().failure || '', /SyntaxError: Unexpected token '='/, 'the failure keeps the lines after the error');
  const stuck = appPid();
  assert.ok(alive(stuck), 'the failed app is still alive, like Electron behind its error dialog');
  assert.match(electronDevelopRunProgress()!.errorExcerpt || '', /^App threw an error during load\n[\s\S]*SyntaxError/);
  assert.ok(!('failure' in electronDevelopRunProgress()!), 'the UI view gets the excerpt, not the raw failure');

  writeApp('ok');
  const recovered = await restartElectronDevelopRun();
  assert.equal(recovered.trigger, 'restart', 'a failed run that is still alive is replaced, not left behind');
  assert.ok(!alive(stuck), 'the stuck failed app was stopped');
  await waitFor(() => run().state === 'running', 'the fixed app to be ready');
  assert.equal(electronDevelopRunProgress()!.errorExcerpt, null);

  // ── A run left behind by an earlier Cortex (quit or crash) is stopped first ──
  const recordFile = path.join(stateDir, 'develop-run-cortex.json');
  assert.ok(fs.existsSync(recordFile), 'a ready run records its process tree');
  const orphan = appPid();
  globalThis.__cortexBuilderDevelopRuns!.clear(); // Cortex restarted: the in-memory run is gone
  const adopted = await startElectronDevelopRun();
  assert.equal(adopted.trigger, 'restart', 'stopping the earlier app shows as a restart');
  assert.ok(!alive(orphan), 'the earlier app was stopped before the new one started');
  await waitFor(() => run().state === 'running', 'the app after the earlier one was stopped');
  assert.doesNotMatch(electronDevelopRunStatus()!.tail, /lock held/);

  // A recorded pid now running something else is never signalled.
  stopElectronDevelopRun();
  await waitFor(() => run().state === 'stopped', 'the app to stop before the pid-reuse check');
  assert.ok(!fs.existsSync(recordFile), 'a clean stop forgets the record');
  fs.writeFileSync(recordFile, JSON.stringify({ pids: [[process.pid, 'bun some-other-command']] }));
  await startElectronDevelopRun();
  await waitFor(() => run().state === 'running', 'a start next to an unrelated reused pid');
  assert.equal(run().trigger, 'start', 'a stale record with a mismatched command is ignored');

  // ── Route: the MCP reads the tail; the UI reads progress only ──
  const mcpGet = await route.GET(new Request('http://127.0.0.1:3100/api/builder/develop-run', {
    headers: { 'x-cortex-builder-token': builderMcpToken() },
  }));
  const mcpBody = await mcpGet.json();
  assert.match(mcpBody.run.tail, /Next\.js ready/);
  const uiGet = await route.GET(new Request('http://127.0.0.1:3100/api/builder/develop-run', {
    headers: { 'x-cortex-builder-ui': '1', 'sec-fetch-site': 'same-origin', host: '127.0.0.1:3100' },
  }));
  const uiBody = await uiGet.json();
  assert.equal(uiBody.progress.state, 'running');
  assert.equal(uiBody.progress.tail, undefined);
  const strangerGet = await route.GET(new Request('http://127.0.0.1:3100/api/builder/develop-run'));
  assert.equal(strangerGet.status, 403, 'a caller that is neither the MCP nor the UI reads nothing');
  const uiRestart = await route.POST(new Request('http://127.0.0.1:3100/api/builder/develop-run', {
    method: 'POST',
    headers: { 'x-cortex-builder-ui': '1', 'sec-fetch-site': 'same-origin', host: '127.0.0.1:3100', 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'restart' }),
  }));
  assert.equal(uiRestart.status, 200, 'the user can reload the dev app by click from the Builder session panel');
  const uiRestartBody = await uiRestart.json();
  assert.equal(uiRestartBody.progress.state, 'starting', 'the click answers once the fresh app is launching; the panel polls the rest');
  assert.equal(uiRestartBody.progress.trigger, 'restart');
  assert.equal(uiRestartBody.progress.tail, undefined, 'a click gets the tail-free progress view, never the log');
  assert.equal(uiRestartBody.run, undefined);
  const strangerPost = await route.POST(new Request('http://127.0.0.1:3100/api/builder/develop-run', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'stop' }),
  }));
  assert.equal(strangerPost.status, 403, 'a caller that is neither the MCP nor the UI cannot run the dev app');
  const crossSitePost = await route.POST(new Request('http://127.0.0.1:3100/api/builder/develop-run', {
    method: 'POST',
    headers: { 'x-cortex-builder-ui': '1', 'sec-fetch-site': 'cross-site', host: '127.0.0.1:3100', 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'stop' }),
  }));
  assert.equal(crossSitePost.status, 403, 'another site cannot click for the user');
  await waitFor(() => run().state === 'running', 'the clicked reload to finish');
  assert.equal(run().trigger, 'restart', 'refused callers changed nothing');

  // ── Stop ────────────────────────────────────────────────────
  const lastApp = appPid();
  assert.equal(stopElectronDevelopRun().stopped, true);
  assert.equal(run().state, 'stopping');
  assert.equal(run().stopReason, 'stop', 'a plain stop is not shown as a restart, even for a run that began as one');
  await waitFor(() => run().state === 'stopped', 'the app to stop');
  assert.equal(run().stage, 'stopped');
  assert.ok(!alive(lastApp), 'stopped means the whole tree is gone, not just the direct child');

  // ── Quitting Cortex ends the run and a tree an earlier Cortex left behind ──
  writeApp('stubborn');
  await startElectronDevelopRun();
  await waitFor(() => run().state === 'running', 'the app to quit with');
  const atQuit = appPid();
  const kept = fs.readFileSync(recordFile, 'utf8');
  assert.equal(JSON.parse(kept).ownerPid, process.pid, 'a record names the Cortex that owns the run');
  // The same tree, owned by a Cortex that is gone: no run in memory, a dead owner.
  const exited = spawnSync(process.execPath, ['-e', '']).pid;
  const runs = new Map(globalThis.__cortexBuilderDevelopRuns!);
  globalThis.__cortexBuilderDevelopRuns!.clear();
  fs.writeFileSync(recordFile, kept);
  assert.equal(await stopAllDevelopRunsForQuit(), 0, 'a tree whose owner is still alive is not this quit\'s to end');
  assert.ok(alive(atQuit));
  globalThis.__cortexBuilderDevelopQuitting = false;
  fs.writeFileSync(recordFile, JSON.stringify({ ...JSON.parse(kept), ownerPid: exited }));
  assert.equal(await stopAllDevelopRunsForQuit(), 1, 'an orphaned tree is ended');
  assert.ok(!alive(atQuit), 'even one that ignores SIGTERM');
  assert.ok(!fs.existsSync(recordFile));
  await assert.rejects(startElectronDevelopRun(), /quitting/i, 'nothing new starts while Cortex quits');
  runs.clear();

  globalThis.__cortexBuilderDevelopQuitting = false;

  // ── Cortex's row in the toolbar's app list ─────────────────
  // It runs Cortex whichever target Builder has active, and only `select` changes that.
  writeApp('ok');
  setActiveTargetId('callbot');
  assert.equal(cortexAppState().path, workspace);
  assert.ok(cortexAppState().otherTargetName, 'another active target is listed apart');
  await actOnCortexApp('start');
  await waitFor(() => electronDevelopRunStatus(CORTEX_BUILDER_TARGET)?.state === 'running', 'the Cortex row to start Cortex');
  assert.equal(builderState().activeTargetId, 'callbot', 'running Cortex from the list keeps the active target');
  assert.equal(electronDevelopRunStatus(), null, 'the active target got no run');
  const listed = appPid();
  assert.equal((await actOnCortexApp('restart')).run?.trigger, 'restart');
  assert.ok(!alive(listed));
  await waitFor(() => electronDevelopRunStatus(CORTEX_BUILDER_TARGET)?.state === 'running', 'the Cortex row restart');
  const restartedListed = appPid();
  await actOnCortexApp('stop');
  await waitFor(() => electronDevelopRunStatus(CORTEX_BUILDER_TARGET)?.state === 'stopped', 'the Cortex row to stop Cortex');
  assert.ok(!alive(restartedListed));
  writeApp('broken');
  await actOnCortexApp('start');
  await waitFor(() => electronDevelopRunStatus(CORTEX_BUILDER_TARGET)?.state === 'error', 'the Cortex row to show a failed run');
  await new Promise((resolve) => setTimeout(resolve, 300));
  const dismissed = (await actOnCortexApp('stop')).run!;
  assert.equal(dismissed.state, 'stopped', 'Stop clears a failed run whose process already exited');
  assert.equal(dismissed.errorExcerpt, null);
  writeApp('ok');
  assert.equal((await actOnCortexApp('select')).otherTargetName, null);
  assert.equal(builderState().activeTargetId, 'cortex');
  await assert.rejects(actOnCortexApp('delete'), /Unknown Cortex app action/);
  const cortexRoute = await import('../app/api/builder/cortex-app/route');
  const click = { 'x-cortex-builder-ui': '1', 'sec-fetch-site': 'same-origin', host: '127.0.0.1:3100' };
  const listedGet = await cortexRoute.GET(new Request('http://127.0.0.1:3100/api/builder/cortex-app', { headers: click }));
  assert.equal((await listedGet.json()).app.run.tail, undefined, 'the list never gets the log');
  assert.equal((await cortexRoute.GET(new Request('http://127.0.0.1:3100/api/builder/cortex-app'))).status, 403);
  assert.equal((await cortexRoute.POST(new Request('http://127.0.0.1:3100/api/builder/cortex-app', {
    method: 'POST', headers: { 'x-cortex-builder-token': builderMcpToken(), 'content-type': 'application/json' }, body: JSON.stringify({ action: 'start' }),
  }))).status, 403, 'the agent runs the development app through Builder MCP');
  writeApp('stubborn');
  await startElectronDevelopRun();
  await waitFor(() => run().state === 'running', 'an owned app to quit with');
  const owned = appPid();
  assert.equal(await stopAllDevelopRunsForQuit(), 1, 'the run this Cortex started is ended');
  assert.ok(!alive(owned), 'and is gone by the time quit continues');
  console.log('Cortex Builder development loop verification passed.');
} finally {
  await stopElectronDevelopRunAndWait();
  fs.rmSync(workspace, { recursive: true, force: true });
  fs.rmSync(stateDir, { recursive: true, force: true });
  fs.rmSync(projectDir, { recursive: true, force: true });
}
process.exit(0);
