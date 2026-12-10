// Drives the bundled per-session Remote Control manager against
// fake-claude-session.mjs in a real pty. Runs under node. Usage:
//   node session-harness.cjs <bundled-session-manager.cjs> <work-dir> <fake-claude>
// Exits non-zero on the first failed expectation.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const [bundle, workDir, fakeClaude] = process.argv.slice(2);
process.env.CORTEX_PROJECT_DIR = workDir;
process.env.CLAUDE_BIN = fakeClaude;
const received = path.join(workDir, 'received.jsonl');
process.env.FAKE_RC_RECEIVED = received;
const rc = require(bundle);

const SESSION = '11111111-2222-4333-8444-555555555555';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor(label, predicate, timeoutMs = 6000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const status = rc.getSessionRemoteControl(SESSION);
    if (predicate(status)) return status;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${label}; last status: ${JSON.stringify(status)}`);
    await sleep(50);
  }
}
const readReceived = () => fs.existsSync(received)
  ? fs.readFileSync(received, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line))
  : [];

async function main() {
  // 1. Off by default; nothing owns the session.
  assert.equal(rc.getSessionRemoteControl(SESSION).phase, 'off');
  assert.equal(rc.isSessionRemoteControlRunning(SESSION), false);
  assert.equal(rc.sendToSessionRemoteControl(SESSION, 'hi'), false, 'nothing to send to while off');

  // 2. A missing folder is refused before anything is spawned.
  let status = rc.startSessionRemoteControl({ sessionId: SESSION, cwd: path.join(workDir, 'missing'), name: 'x' });
  assert.equal(status.phase, 'error');
  assert.equal(status.errorCode, 'directory_missing');

  // 3. Starting resumes the session and reports its claude.ai link.
  status = rc.startSessionRemoteControl({ sessionId: SESSION, cwd: workDir, name: 'My session\nwith newline' });
  assert.equal(status.phase, 'connecting');
  assert.equal(rc.isSessionRemoteControlRunning(SESSION), true, 'Cortex turns are routed away from the moment it starts');
  status = await waitFor('active', (s) => s.phase === 'active');
  assert.equal(status.sessionUrl, 'https://claude.ai/code/session_fakeSession01');

  // 4. A Cortex message is pasted into the same process, multi-line intact.
  assert.equal(rc.sendToSessionRemoteControl(SESSION, 'first line\nsecond line'), true);
  await waitFor('message received', () => readReceived().length === 1, 3000);
  assert.deepEqual(readReceived()[0], { pasted: true, text: 'first line\nsecond line' });
  // A message cannot close the paste early.
  rc.sendToSessionRemoteControl(SESSION, 'evil\u001b[201~tail');
  await waitFor('second message', () => readReceived().length === 2, 3000);
  assert.deepEqual(readReceived()[1], { pasted: true, text: 'eviltail' });

  // 5. Turning it off ends the process and frees the session for Cortex turns.
  rc.stopSessionRemoteControl(SESSION);
  assert.equal(rc.isSessionRemoteControlRunning(SESSION), false, 'stopping no longer owns the session');
  status = await waitFor('off', (s) => s.phase === 'off');
  assert.equal(status.sessionUrl, null);

  // 6. The folder-trust menu (cursor on "No" by default) surfaces as a question;
  //    Yes moves the selection down and confirms, then the session connects.
  process.env.FAKE_RC_TRUST = '1';
  rc.startSessionRemoteControl({ sessionId: SESSION, cwd: workDir, name: 'x' });
  status = await waitFor('trust menu', (s) => s.phase === 'awaiting_confirmation');
  assert.ok(status.prompt.some((line) => line.includes('Yes, I trust this folder')), 'menu text is shown');
  assert.equal(rc.answerSessionRemoteControl(SESSION, true), true);
  status = await waitFor('active after trust', (s) => s.phase === 'active');
  assert.ok(status.log.length > 0, 'status carries the screen log');
  rc.stopSessionRemoteControl(SESSION);
  await waitFor('off after trust test', (s) => s.phase === 'off');
  delete process.env.FAKE_RC_TRUST;

  // 7. An unexpected exit is reported, not restarted.
  process.env.CLAUDE_BIN = path.join(workDir, 'exit-now.sh');
  fs.writeFileSync(process.env.CLAUDE_BIN, '#!/bin/sh\necho "Error: You must be logged in to use Remote Control."\nexit 1\n', { mode: 0o755 });
  rc.startSessionRemoteControl({ sessionId: SESSION, cwd: workDir, name: 'x' });
  status = await waitFor('login error', (s) => s.phase === 'error');
  assert.equal(status.errorCode, 'not_logged_in');
  await sleep(500);
  assert.equal(rc.getSessionRemoteControl(SESSION).phase, 'error', 'no automatic restart');

  console.log('session harness: 7 scenarios passed');
}

main().then(() => process.exit(0), (error) => {
  console.error(error);
  process.exit(1);
});
