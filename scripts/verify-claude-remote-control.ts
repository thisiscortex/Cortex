import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  loadRemoteControlConfig,
  normalizeRemoteControlConfig,
  saveRemoteControlConfig,
} from '../lib/claude-remote-control/config';
import {
  interpretRemoteControlLines,
  interpretSessionMenu,
  interpretSessionRemoteControlLines,
  remoteControlArgs,
  sessionComposerInput,
  sessionMenuAnswerKeys,
  sessionRemoteControlArgs,
  terminalChunkToLines,
} from '../lib/claude-remote-control/output';
import { supportsSessionRemoteControl } from '../lib/claude-remote-control/types';

/**
 * Claude Remote Control: the output parser against real CLI strings, config
 * normalization, and the manager end to end in a real pty against
 * scripts/claude-remote-control/fake-claude.mjs. The live claude.ai
 * registration is not exercised here; see docs/FEATURES.md for that check.
 */

const REPO_ROOT = path.join(__dirname, '..');
const FIXTURES = path.join(REPO_ROOT, 'scripts', 'claude-remote-control');
const ESC = '\u001b';

function parserChecks() {
  // TUI redraws become lines; colour, OSC titles and emails are removed.
  const lines = terminalChunkToLines(
    `${ESC}]0;claude${ESC}\\${ESC}[2K${ESC}[1G·|· Connecting · Cortex-AI · main${ESC}[1B`
    + `${ESC}[2K${ESC}[1G${ESC}[32m·✔︎· Ready · Cortex-AI · main${ESC}[0m\r\n`
    + 'Capacity: 0/32 · New sessions will be created in the current directory\r\n'
    + 'Code anywhere with the Claude mobile app or https://claude.ai/code?environment=env_01AbC-xyz\r\n'
    + 'Signed in as someone@example.com\r\n',
  );
  assert.ok(lines.includes('·✔︎· Ready · Cortex-AI · main'));
  assert.ok(lines.includes('Signed in as <email>'), 'emails are redacted');
  assert.ok(lines.every((line) => !line.includes(ESC)), 'no escape sequences survive');

  const ready = interpretRemoteControlLines(lines);
  assert.equal(ready.readyLabel, 'Cortex-AI · main');
  assert.equal(ready.connecting, false);
  assert.equal(ready.environmentUrl, 'https://claude.ai/code?environment=env_01AbC-xyz');
  assert.equal(ready.capacity, '0/32');
  assert.equal(ready.prompt, undefined);

  // Real CLI output colours each segment and spaces words with cursor-forward;
  // that must still read as one line. "Connected" (a session attached) is ready too.
  const connected = terminalChunkToLines(
    `${ESC}[2K${ESC}[1G${ESC}[2m·${ESC}[22m${ESC}[32m✔︎${ESC}[39m${ESC}[2m·${ESC}[22m${ESC}[1C${ESC}[32mConnected${ESC}[39m${ESC}[1C${ESC}[2m·${ESC}[22m${ESC}[1C${ESC}[1mCortex-AI${ESC}[22m${ESC}[1C·${ESC}[1Cmain${ESC}[1B`,
  );
  assert.deepEqual(connected, ['·✔︎· Connected · Cortex-AI · main']);
  assert.equal(interpretRemoteControlLines(connected).readyLabel, 'Cortex-AI · main');

  // A later Connecting supersedes an earlier Ready (dropped connection).
  const reconnecting = interpretRemoteControlLines(['·✔︎· Ready · Cortex-AI · main', '·/· Reconnecting · Cortex-AI · main']);
  assert.equal(reconnecting.connecting, true);
  assert.equal(reconnecting.readyLabel, undefined);

  // Both real question shapes are recognized, only while they are the last line.
  assert.ok(interpretRemoteControlLines(['Take this session with you…', 'Enable Remote Control? (y/n)']).prompt);
  assert.ok(interpretRemoteControlLines(['Quick safety check: is this a project you trust?', 'Trust /tmp/x? [y/N]']).prompt);
  assert.equal(interpretRemoteControlLines(['Enable Remote Control? (y/n)', 'y']).prompt, undefined);

  // Login errors are classified; "logged in" wins over the subscription line printed after it.
  const notLoggedIn = interpretRemoteControlLines([
    'Error: You must be logged in to use Remote Control.',
    'Remote Control is only available with claude.ai subscriptions. Run `claude auth login` to sign in with your claude.ai account.',
  ]);
  assert.equal(notLoggedIn.error?.code, 'not_logged_in');
  assert.equal(
    interpretRemoteControlLines(['Remote Control is only available with claude.ai subscriptions.']).error?.code,
    'subscription_required',
  );

  // --spawn is always passed, or the CLI stops at an interactive spawn-mode question.
  assert.deepEqual(
    remoteControlArgs({ spawnMode: 'worktree', permissionMode: 'plan' }),
    ['remote-control', '--spawn', 'worktree', '--permission-mode', 'plan'],
  );
}

function configChecks(tmp: string) {
  assert.deepEqual(normalizeRemoteControlConfig({
    enabled: 'yes', directory: 'relative/dir', spawnMode: 'session', permissionMode: 'bypassPermissions',
  }), { enabled: false, directory: null, spawnMode: 'same-dir', permissionMode: 'default' });
  assert.equal(normalizeRemoteControlConfig({ directory: '/tmp/a\u0000b' }).directory, null);
  assert.equal(normalizeRemoteControlConfig({ directory: '/tmp/a/../b' }).directory, path.resolve('/tmp/b'));

  const file = path.join(tmp, 'config.json');
  assert.equal(loadRemoteControlConfig(file).enabled, false, 'missing file reads as defaults');
  fs.writeFileSync(file, '{not json');
  assert.equal(loadRemoteControlConfig(file).enabled, false, 'corrupt file reads as defaults');
  saveRemoteControlConfig({ enabled: true, directory: '/tmp', spawnMode: 'worktree', permissionMode: 'acceptEdits' }, file);
  assert.deepEqual(loadRemoteControlConfig(file), { enabled: true, directory: '/tmp', spawnMode: 'worktree', permissionMode: 'acceptEdits' });
}

function nodeBin(): string {
  if (process.env.NODE_BIN) return process.env.NODE_BIN;
  try { return execFileSync('which', ['node'], { encoding: 'utf8' }).trim() || 'node'; } catch { return 'node'; }
}

function sessionParserChecks() {
  // The interactive TUI's markers, as the real CLI draws them.
  const lines = terminalChunkToLines(
    `${ESC}[2K${ESC}[1G${ESC}[2m~/project${ESC}[22m${ESC}[1B${ESC}[2K${ESC}[1Gconnecting…${ESC}[1B`,
  );
  assert.equal(interpretSessionRemoteControlLines(lines).connecting, true);
  const active = interpretSessionRemoteControlLines([
    'connecting…',
    '/remote-control is active · Continue here, on your phone, or at https://claude.ai/code/session_013bxHbCczBgpqGZh71WHP6x',
  ]);
  assert.equal(active.sessionUrl, 'https://claude.ai/code/session_013bxHbCczBgpqGZh71WHP6x');
  assert.equal(active.connecting, false);
  assert.equal(
    interpretSessionRemoteControlLines(['Error: You must be logged in to use Remote Control.']).error?.code,
    'not_logged_in',
  );

  assert.deepEqual(sessionRemoteControlArgs('abc', 'Fix\nthe build'), ['--resume', 'abc', '--remote-control', 'Fix the build']);
  assert.deepEqual(sessionRemoteControlArgs('abc', '  '), ['--resume', 'abc', '--remote-control', 'Cortex session']);
  assert.equal(sessionRemoteControlArgs('abc', 'x'.repeat(200))[3].length, 60);
  const input = sessionComposerInput(`two\nlines${ESC}[201~`);
  assert.equal(input.paste, `${ESC}[200~two\nlines${ESC}[201~`, 'paste markers inside the text are stripped');
  assert.equal(input.submit, '\r');

  // The interactive TUI places words with cursor-to-column (ESC[nG).
  assert.deepEqual(terminalChunkToLines(`${ESC}[2GQuick${ESC}[8Gsafety${ESC}[15Gcheck:`), ['Quick safety check:']);
  const menu = interpretSessionMenu(['Accessing workspace:', '/tmp/x', '❯ No, exit', 'Yes, I trust this folder', 'Enter to confirm · Esc to cancel']);
  assert.ok(menu, 'trust menu detected');
  assert.deepEqual(menu!.options.map((o) => o.selected), [true, false]);
  assert.equal(sessionMenuAnswerKeys(menu!, true), `${ESC}[B\r`, 'Yes moves down from the default No');
  assert.equal(sessionMenuAnswerKeys(menu!, false), '\r');
  assert.equal(interpretSessionMenu(['❯ No, exit', 'Yes, I trust this folder', 'Enter to confirm', 'later output', 'more', 'and more', 'still more']), undefined, 'a menu scrolled away is closed');

  // Only Claude sessions can be shared with Remote Control.
  assert.equal(supportsSessionRemoteControl('claude'), true);
  assert.equal(supportsSessionRemoteControl('codex'), false);
  assert.equal(supportsSessionRemoteControl(undefined), false);
}

function bundle(tmp: string, entry: string): string {
  const outfile = path.join(tmp, `${path.basename(entry, '.ts')}.cjs`);
  const build = spawnSync('bun', [
    'build', path.join(REPO_ROOT, 'lib', 'claude-remote-control', entry),
    '--target=node', '--format=cjs', '--external', 'node-pty', '--outfile', outfile,
  ], { cwd: REPO_ROOT, encoding: 'utf8' });
  assert.equal(build.status, 0, `bundling ${entry} failed: ${build.stderr}`);
  return outfile;
}

function runHarness(harness: string, args: string[]) {
  // cwd is the repo so the bundle resolves node-pty from its node_modules.
  const run = spawnSync(nodeBin(), [path.join(FIXTURES, harness), ...args], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    timeout: 90_000,
    env: { ...process.env, NODE_PATH: path.join(REPO_ROOT, 'node_modules') },
  });
  process.stdout.write(run.stdout);
  process.stderr.write(run.stderr);
  assert.equal(run.status, 0, `${harness} failed`);
}

function managerChecks(tmp: string) {
  if (process.platform === 'win32') {
    console.log('skip: pty harnesses are POSIX-only (fake CLIs use a shebang)');
    return;
  }
  for (const fake of ['fake-claude.mjs', 'fake-claude-session.mjs']) fs.chmodSync(path.join(FIXTURES, fake), 0o755);
  runHarness('manager-harness.cjs', [bundle(tmp, 'manager.ts'), fs.mkdtempSync(path.join(tmp, 'state-')), path.join(FIXTURES, 'fake-claude.mjs')]);
  runHarness('session-harness.cjs', [bundle(tmp, 'session-manager.ts'), fs.mkdtempSync(path.join(tmp, 'session-')), path.join(FIXTURES, 'fake-claude-session.mjs')]);
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-remote-control-'));
try {
  parserChecks();
  console.log('ok: output parser');
  sessionParserChecks();
  console.log('ok: session output parser');
  configChecks(tmp);
  console.log('ok: config normalization');
  managerChecks(tmp);
  console.log('ok: folder server and session managers in a real pty');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
