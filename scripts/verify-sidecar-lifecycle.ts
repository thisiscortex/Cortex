import { messengerSource } from './messenger-runtime-source.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BOT_PID_FILE, TELEGRAM_BOT_PID_FILE, STATE_DIR } from '../lib/paths';
import {
  clearSidecarPidFile,
  reapOrphanedSidecar,
  writeSidecarPidFile,
} from '../lib/sidecar-process';

/**
 * A detached messenger sidecar that outlives its app keeps replying as the
 * user's own account, with no UI left to stop it. This proves each of the three
 * layers that close that, by actually orphaning processes rather than asserting
 * the code looks right.
 */

const REPO_ROOT = path.join(__dirname, '..');

/**
 * The managers spawn their sidecars with `node`, so every fixture here must
 * too. This verifier runs under bun, where `process.execPath` is bun — using it
 * would test a runtime the sidecars never run on, and the stubbing in the
 * Telegram harness (Node's Module._load) does not apply there.
 */
const NODE_BIN = (() => {
  if (process.env.NODE_BIN) return process.env.NODE_BIN;
  try {
    return execFileSync('which', ['node'], { encoding: 'utf8' }).trim() || 'node';
  } catch {
    return 'node';
  }
})();
const FIXTURES = path.join(REPO_ROOT, 'scripts', 'sidecar-lifecycle');
const ORPHAN_PARENT = path.join(FIXTURES, 'orphan-parent.js');
const DECOY = path.join(FIXTURES, 'decoy-sidecar.js');

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitForExit(pid: number, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!alive(pid)) return true;
    await sleep(100);
  }
  return false;
}

function killQuietly(pid: number): void {
  try { process.kill(-pid, 'SIGKILL'); } catch { /* not a group leader */ }
  try { process.kill(pid, 'SIGKILL'); } catch { /* already gone */ }
}

/** Run the fixture parent and return the pid of the detached child it spawned. */
function spawnOrphanPair(env: Record<string, string>): number {
  const result = spawnSync(NODE_BIN, [ORPHAN_PARENT], {
    encoding: 'utf8',
    timeout: 20_000,
    env: { ...process.env, NODE_BIN, ...env },
  });
  const match = /CHILD_PID=(\d+)/.exec(result.stdout || '');
  assert.ok(match, `the fixture parent did not report a child pid: ${result.stdout}${result.stderr}`);
  return Number(match[1]);
}

// ── Layer 1: the sidecar stops itself once orphaned ────────────────────────
async function verifyOrphanSelfExit(): Promise<void> {
  // The app is SIGKILLed, so nothing on the parent side can clean up. The child
  // must still be gone shortly afterwards.
  const pid = spawnOrphanPair({ ORPHAN_POLL_MS: '300' });
  try {
    assert.ok(await waitForExit(pid, 10_000), 'an orphaned sidecar must stop itself after its app is killed');
  } finally {
    if (alive(pid)) killQuietly(pid);
  }

  // Without an IPC channel the process was not started by the manager — a hand
  // run from start-bot.command — and must be left alone.
  const manual = spawnOrphanPair({ WITH_IPC: '0', ORPHAN_POLL_MS: '300' });
  try {
    await sleep(2_500);
    assert.ok(
      alive(manual),
      'a sidecar started without an IPC channel is a manual run and must not shut itself down',
    );
  } finally {
    killQuietly(manual);
  }
}

/**
 * The same thing again with the real Telegram sidecar — every module it loads,
 * its real shutdown path — only the network stubbed. The fixture above proves
 * the guard; this proves the sidecar's own shutdown actually terminates, and
 * that it leaves a state file the UI can believe.
 */
async function verifyRealSidecarStopsWhenOrphaned(): Promise<void> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-real-orphan-'));
  const parent = path.join(root, 'parent.cjs');
  try {
    fs.writeFileSync(path.join(root, 'settings.json'), JSON.stringify({
      defaultProvider: 'claude',
      telegramAutoReplyProviders: { claude: true, codex: false, local: false },
      telegramSystemPrompt: 'TELEGRAM-PERSONA',
    }));
    fs.writeFileSync(path.join(root, 'sessions.json'), '{}');
    fs.writeFileSync(path.join(root, '.telegram-credentials.json'), JSON.stringify({
      apiId: 111222, apiHash: 'a'.repeat(32),
    }));
    fs.writeFileSync(path.join(root, '.telegram-session'), 'EXISTING-SESSION-STRING');
    fs.writeFileSync(parent, `
const { spawn } = require('child_process');
const child = spawn(${JSON.stringify(NODE_BIN)}, [${JSON.stringify(path.join(REPO_ROOT, 'scripts', 'telegram-autoreply', 'sidecar-harness.js'))}], {
  cwd: ${JSON.stringify(REPO_ROOT)},
  detached: true,
  stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  env: { ...process.env, KEEP_ALIVE: '1', SCENARIO: 'stored' },
});
console.log('CHILD_PID=' + child.pid);
child.unref();
setTimeout(() => process.kill(process.pid, 'SIGKILL'), 3000);
`);
    const result = spawnSync(NODE_BIN, [parent], {
      encoding: 'utf8',
      timeout: 30_000,
      env: { ...process.env, CORTEX_PROJECT_DIR: root },
    });
    const match = /CHILD_PID=(\d+)/.exec(result.stdout || '');
    assert.ok(match, `the real-sidecar parent did not report a pid: ${result.stdout}${result.stderr}`);
    const pid = Number(match[1]);
    try {
      assert.ok(
        await waitForExit(pid, 20_000),
        'the real Telegram sidecar must stop itself once its app is killed',
      );
      const state = JSON.parse(fs.readFileSync(path.join(root, '.telegram-bot-state.json'), 'utf8'));
      assert.equal(
        state.state, 'stopped',
        'an orphaned sidecar must leave a state file the UI can believe, not a stale "ready"',
      );
    } finally {
      if (alive(pid)) killQuietly(pid);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

// ── Layer 2: the manager kills the group as the app exits ──────────────────
async function verifyParentExitCleanup(): Promise<void> {
  const script = path.join(os.tmpdir(), `cortex-sidecar-parent-${process.pid}.mjs`);
  fs.writeFileSync(script, `
import { spawn } from 'node:child_process';
import { registerParentExitCleanup } from ${JSON.stringify(path.join(REPO_ROOT, 'lib', 'sidecar-process.ts'))};
const child = spawn(${JSON.stringify(NODE_BIN)}, [${JSON.stringify(DECOY)}], {
  detached: true, stdio: 'ignore',
});
registerParentExitCleanup(child);
console.log('CHILD_PID=' + child.pid);
child.unref();
// An ordinary, graceful shutdown of the server process.
setTimeout(() => process.exit(0), 300);
`);
  try {
    const result = spawnSync('bun', [script], { encoding: 'utf8', timeout: 20_000 });
    const match = /CHILD_PID=(\d+)/.exec(result.stdout || '');
    assert.ok(match, `the parent fixture did not report a child pid: ${result.stdout}${result.stderr}`);
    const pid = Number(match[1]);
    try {
      assert.ok(
        await waitForExit(pid, 8_000),
        'a graceful app exit must take its sidecar with it',
      );
    } finally {
      if (alive(pid)) killQuietly(pid);
    }
  } finally {
    fs.rmSync(script, { force: true });
  }
}

// ── Layer 3: a pid file lets the next start reap a survivor ────────────────
async function verifyPidFileReaping(): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-sidecar-pid-'));
  const pidFile = path.join(dir, '.test.pid');
  try {
    // A real survivor is found and stopped.
    const survivor = spawn(NODE_BIN, [DECOY], { detached: true, stdio: 'ignore' });
    survivor.unref();
    await sleep(300);
    writeSidecarPidFile(pidFile, survivor, DECOY);
    assert.ok(fs.existsSync(pidFile), 'the pid file must be written on spawn');

    const reaped = reapOrphanedSidecar(pidFile, DECOY, 'test sidecar');
    assert.equal(reaped, true, 'a live recorded sidecar must be reaped');
    try {
      assert.ok(
        await waitForExit(survivor.pid!, 10_000),
        'the reaped sidecar must actually be gone',
      );
    } finally {
      if (survivor.pid && alive(survivor.pid)) killQuietly(survivor.pid);
    }

    // A pid that is alive but is NOT our script must never be signalled. This is
    // the check that stops a stale pid file from killing an unrelated process
    // after the OS reuses its pid.
    const bystander = spawn(NODE_BIN, ['-e', 'setInterval(() => {}, 1000)'], {
      detached: true, stdio: 'ignore',
    });
    bystander.unref();
    await sleep(300);
    fs.writeFileSync(pidFile, JSON.stringify({
      pid: bystander.pid, script: DECOY, startedAt: new Date().toISOString(),
    }));
    const wrongScript = reapOrphanedSidecar(pidFile, DECOY, 'test sidecar');
    assert.equal(wrongScript, false, 'a pid running something else must not be reaped');
    await sleep(500);
    assert.ok(alive(bystander.pid!), 'an unrelated process must survive a stale pid file');
    assert.ok(!fs.existsSync(pidFile), 'a stale pid file must be cleared');
    killQuietly(bystander.pid!);

    // A dead pid clears the file and reports nothing to do.
    fs.writeFileSync(pidFile, JSON.stringify({
      pid: 2147483646, script: DECOY, startedAt: new Date().toISOString(),
    }));
    assert.equal(reapOrphanedSidecar(pidFile, DECOY, 'test sidecar'), false);
    assert.ok(!fs.existsSync(pidFile), 'a dead pid must leave no pid file behind');

    // Malformed input is ignored rather than throwing on a server start path.
    fs.writeFileSync(pidFile, 'not json');
    assert.equal(reapOrphanedSidecar(pidFile, DECOY, 'test sidecar'), false);
    clearSidecarPidFile(pidFile);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// ── Wiring: both messengers get all three layers ───────────────────────────
function verifyBothSidecarsWired(): void {
  for (const [label, sidecar] of Object.entries({
    WhatsApp: messengerSource('bot', 'index.js'),
    Telegram: messengerSource('bot', 'telegram', 'index.js'),
  })) {
    const source = fs.readFileSync(sidecar, 'utf8');
    assert.match(source, /require\(['"][./]*shared\/orphan-guard['"]\)/, `${label} must load the orphan guard`);
    assert.match(source, /guardAgainstOrphaning\(/, `${label} must arm the orphan guard`);
  }

  for (const [label, manager] of Object.entries({
    WhatsApp: path.join(REPO_ROOT, 'lib', 'bot-manager.ts'),
    Telegram: path.join(REPO_ROOT, 'lib', 'telegram-bot-manager.ts'),
  })) {
    const source = fs.readFileSync(manager, 'utf8');
    assert.match(source, /registerParentExitCleanup\(child\)/, `${label}'s manager must clean up on app exit`);
    assert.match(source, /writeSidecarPidFile\(/, `${label}'s manager must record its sidecar's pid`);
    assert.match(source, /clearSidecarPidFile\(/, `${label}'s manager must clear the pid file when the sidecar exits`);
    // Once at import (a fresh app run) and again before spawning a new one.
    assert.ok(
      (source.match(/reapMessengerOrphan\(/g) || []).length >= 2,
      `${label}'s manager must reap on startup and before starting`,
    );
  }

  // The pid files are per-messenger state, never packaged or committed.
  assert.notEqual(BOT_PID_FILE, TELEGRAM_BOT_PID_FILE, 'each messenger needs its own pid file');
  for (const file of [BOT_PID_FILE, TELEGRAM_BOT_PID_FILE]) {
    assert.equal(path.dirname(file), STATE_DIR, `${file} must live in the state root`);
  }
  const policy = require('../electron/standalone-state-policy.js');
  for (const entry of ['.bot.pid', '.telegram-bot.pid']) {
    assert.ok(
      policy.FORBIDDEN_STANDALONE_ROOT_ENTRIES.includes(entry),
      `${entry} must never be packaged`,
    );
    const ignored = execFileSync('git', ['check-ignore', entry], { cwd: REPO_ROOT, encoding: 'utf8' }).trim();
    assert.equal(ignored, entry, `${entry} must be gitignored`);
  }
}

async function main(): Promise<void> {
  verifyBothSidecarsWired();
  await verifyOrphanSelfExit();
  await verifyRealSidecarStopsWhenOrphaned();
  await verifyParentExitCleanup();
  await verifyPidFileReaping();
  console.log(
    'Sidecar lifecycle verified: orphaned sidecars stop themselves, a graceful app exit takes them '
    + 'with it, a pid file reaps survivors without touching unrelated processes, and both messengers are wired.',
  );
}

await main();
