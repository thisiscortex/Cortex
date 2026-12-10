import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Codex Remote Control: the manager (enable/disable through the CLI, status,
 * pairing, devices, thread ownership) and the Codex engine's daemon route
 * (resume on the daemon, approvals answered elsewhere, Stop as turn/interrupt,
 * writer-conflict mapping), end to end in Node against a fake daemon socket and
 * scripts/codex-remote-control/fake-codex.mjs. The live ChatGPT pairing is not
 * exercised here; see docs/FEATURES.md for that check.
 */

const REPO_ROOT = path.join(__dirname, '..');
const FIXTURES = path.join(REPO_ROOT, 'scripts', 'codex-remote-control');

function nodeBin(): string {
  if (process.env.NODE_BIN) return process.env.NODE_BIN;
  try { return execFileSync('which', ['node'], { encoding: 'utf8' }).trim() || 'node'; } catch { return 'node'; }
}

function bundle(tmp: string, entry: string): string {
  const outfile = path.join(tmp, `${path.basename(entry, '.ts')}.cjs`);
  const build = spawnSync('bun', [
    'build', path.join(REPO_ROOT, entry),
    '--target=node', '--format=cjs', '--external', 'ws', '--outfile', outfile,
  ], { cwd: REPO_ROOT, encoding: 'utf8' });
  assert.equal(build.status, 0, `bundling ${entry} failed: ${build.stderr}`);
  return outfile;
}

// A short base keeps the socket path under the 104-byte AF_UNIX limit on macOS.
const tmp = fs.mkdtempSync(path.join(process.platform === 'darwin' ? '/tmp' : os.tmpdir(), 'cxrc-'));
try {
  if (process.platform === 'win32') {
    console.log('skip: the daemon control socket is a Unix socket');
  } else {
    const fakeCodex = path.join(FIXTURES, 'fake-codex.mjs');
    fs.chmodSync(fakeCodex, 0o755);
    const codexHome = fs.mkdtempSync(path.join(tmp, 'h-'));
    const run = spawnSync(nodeBin(), [
      path.join(FIXTURES, 'harness.cjs'),
      bundle(tmp, 'lib/codex-remote-control/manager.ts'),
      bundle(tmp, 'lib/engines/codex-app-server.ts'),
    ], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      timeout: 90_000,
      env: { ...process.env, CODEX_HOME: codexHome, CODEX_BIN: fakeCodex, NODE_PATH: path.join(REPO_ROOT, 'node_modules') },
    });
    process.stdout.write(run.stdout);
    process.stderr.write(run.stderr);
    assert.equal(run.status, 0, 'harness.cjs failed');

    // Remote Control reuses runAppServerTurn with a daemon-backed client. Keep
    // Fast per turn: never add it to daemon selection, pool identity, or thread resume.
    const appServerSource = fs.readFileSync(path.join(REPO_ROOT, 'lib/engines/codex-app-server.ts'), 'utf8');
    const daemonSelection = appServerSource.indexOf('daemonClientForThread(binPath, cwd, clientOptions, sessionId)');
    const turnStart = appServerSource.indexOf("client.request('turn/start'");
    assert(daemonSelection >= 0 && turnStart > daemonSelection, 'daemon path must reach the shared turn/start request');
    assert.match(appServerSource.slice(turnStart, turnStart + 1_500), /serviceTierForTurn: fastMode\.serviceTier/);
    assert.doesNotMatch(appServerSource.slice(0, turnStart), /serviceTierForTurn/,
      'Remote Control Fast tier must not alter daemon, pool, thread/start, or thread/resume state');
    const codexSource = fs.readFileSync(path.join(REPO_ROOT, 'lib/engines/codex.ts'), 'utf8');
    assert.match(codexSource, /fastMode: !chatGptWebRoute && fastMode\?\.provider === 'codex' \? fastMode : undefined/,
      'native Codex must forward host-derived Fast config while web transport stays isolated');
  }
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
