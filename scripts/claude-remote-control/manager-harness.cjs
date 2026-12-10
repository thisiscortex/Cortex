// Drives the bundled Remote Control manager against fake-claude.mjs in a real
// pty. Runs under node (node-pty does not work under bun). Usage:
//   node manager-harness.cjs <bundled-manager.cjs> <state-dir> <fake-claude>
// Exits non-zero on the first failed expectation.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const [bundle, stateDir, fakeClaude] = process.argv.slice(2);
process.env.CORTEX_PROJECT_DIR = stateDir;
process.env.CLAUDE_BIN = fakeClaude;
const manager = require(bundle);
const pidFile = path.join(stateDir, '.claude-remote-control.pid');
const workDir = path.join(stateDir, 'work');
fs.mkdirSync(workDir, { recursive: true });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor(label, predicate, timeoutMs = 6000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const status = manager.getRemoteControlStatus();
    if (predicate(status)) return status;
    if (Date.now() > deadline) {
      throw new Error(`Timed out waiting for ${label}; last status: ${JSON.stringify({ ...status, log: status.log.slice(-8) })}`);
    }
    await sleep(50);
  }
}
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

async function main() {
  // 1. Enabling without a folder is refused clearly, not started.
  let status = manager.updateRemoteControlConfig({ enabled: true, directory: null });
  assert.equal(status.phase, 'error');
  assert.equal(status.errorCode, 'directory_missing');
  manager.updateRemoteControlConfig({ enabled: false });

  // 2. First-run consent surfaces as a question; Cortex never answers it itself.
  process.env.FAKE_RC_MODE = 'consent';
  manager.updateRemoteControlConfig({ enabled: true, directory: workDir });
  status = await waitFor('consent question', (s) => s.phase === 'awaiting_confirmation');
  assert.ok(status.prompt.some((line) => line.includes('Enable Remote Control? (y/n)')), 'prompt carries the question');
  await sleep(400);
  assert.equal(manager.getRemoteControlStatus().phase, 'awaiting_confirmation', 'question stays open until answered');
  assert.equal(manager.answerRemoteControlPrompt(true), true);
  status = await waitFor('ready', (s) => s.phase === 'ready' && s.environmentUrl && s.capacity);
  assert.equal(status.environmentUrl, 'https://claude.ai/code?environment=env_fakeEnvironment01');
  assert.equal(status.label, 'Cortex-AI · main');
  assert.equal(status.capacity, '0/32');
  assert.equal(status.config.spawnMode, 'same-dir');
  const firstPid = status.pid;
  assert.ok(firstPid && alive(firstPid));
  const record = JSON.parse(fs.readFileSync(pidFile, 'utf8'));
  assert.equal(record.pid, firstPid, 'pid file records the server');
  assert.equal(manager.answerRemoteControlPrompt(true), false, 'no question is open once ready');

  // 3. A config change while running restarts with the new arguments.
  process.env.FAKE_RC_MODE = 'ready';
  manager.updateRemoteControlConfig({ permissionMode: 'plan' });
  status = await waitFor('restart after config change', (s) => s.phase === 'ready' && s.pid && s.pid !== firstPid);
  assert.equal(status.config.permissionMode, 'plan');
  await waitFor('old server gone', () => !alive(firstPid));

  // 4. Turning it off stops the process and clears the pid file.
  const secondPid = status.pid;
  manager.updateRemoteControlConfig({ enabled: false });
  status = await waitFor('stopped', (s) => s.phase === 'stopped' && s.pid === null);
  assert.ok(!alive(secondPid), 'server process exited');
  assert.ok(!fs.existsSync(pidFile), 'pid file cleared');

  // 5. A login problem is terminal: explained, and not restarted in a loop.
  process.env.FAKE_RC_MODE = 'not-logged-in';
  manager.updateRemoteControlConfig({ enabled: true });
  status = await waitFor('login error', (s) => s.phase === 'error' && s.errorCode === 'not_logged_in');
  await sleep(700);
  assert.equal(manager.getRemoteControlStatus().phase, 'error', 'no restart for a login error');
  manager.updateRemoteControlConfig({ enabled: false });

  // 6. An unexpected exit while enabled schedules a restart.
  process.env.FAKE_RC_MODE = 'crash';
  manager.updateRemoteControlConfig({ enabled: true });
  status = await waitFor('restart scheduled', (s) => s.phase === 'restarting' && s.restartAt > Date.now());
  assert.equal(status.errorCode, 'exited');
  manager.updateRemoteControlConfig({ enabled: false });
  status = await waitFor('stopped after disable', (s) => s.phase === 'stopped');

  // 7. Answering No is final: no restart loop re-asking, and the toggle turns off.
  process.env.FAKE_RC_MODE = 'consent';
  manager.updateRemoteControlConfig({ enabled: true });
  await waitFor('consent question again', (s) => s.phase === 'awaiting_confirmation');
  assert.equal(manager.answerRemoteControlPrompt(false), true);
  status = await waitFor('declined', (s) => s.phase === 'error' && s.errorCode === 'declined');
  assert.equal(status.config.enabled, false, 'declining turns the toggle off');
  await sleep(800);
  assert.equal(manager.getRemoteControlStatus().phase, 'error', 'no restart after declining');
  assert.equal(manager.getRemoteControlStatus().pid, null);

  // 8. The persisted config is normalized on disk.
  const saved = JSON.parse(fs.readFileSync(path.join(stateDir, 'claude-remote-control.json'), 'utf8'));
  assert.deepEqual(saved, { enabled: false, directory: workDir, spawnMode: 'same-dir', permissionMode: 'plan' });

  console.log('manager harness: 8 scenarios passed');
}

main().then(() => process.exit(0), (error) => {
  console.error(error);
  process.exit(1);
});
