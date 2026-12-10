import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { nativeCommand } from '../lib/native-command';
import { runCommand } from '../lib/appstore/engine/run-command';
import { gitFetchSource } from '../lib/appstore/engine/sources';
import { findNodeBin } from '../lib/paths';

if (process.platform !== 'win32') {
  console.log('Windows native installation proof requires Windows.');
  process.exit(0);
}
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-win-install-'));
try {
  const npmVersion = await runCommand('npm', ['--version'], { cwd: root });
  assert.equal(npmVersion.code, 0, npmVersion.stderr);
  assert.match(npmVersion.stdout, /\d+\.\d+/);
  const directory = path.join(root, 'tool & percent% bang!');
  const bin = path.join(directory, 'node_modules', 'npm', 'bin');
  fs.mkdirSync(bin, { recursive: true });
  fs.copyFileSync(findNodeBin(), path.join(directory, 'node.exe'));
  fs.writeFileSync(path.join(bin, 'npm-cli.js'), 'process.stdout.write(JSON.stringify(process.argv.slice(2)))');
  const literal = ['a&b', '$(echo unsafe)', '%PATH%', '!bang!', 'quote"value', 'space value'];
  const invocation = nativeCommand(path.join(directory, 'npm.cmd'), literal);
  const echoed = spawnSync(invocation.command, invocation.args, { encoding: 'utf8', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, windowsHide: true });
  assert.equal(echoed.status, 0, echoed.stderr);
  assert.deepEqual(JSON.parse(echoed.stdout), literal, 'Windows npm argv must remain literal without a shell.');

  const source = path.join(root, 'source');
  fs.mkdirSync(source);
  const git = (args: string[]) => {
    const result = spawnSync('git', args, { cwd: source, encoding: 'utf8', windowsHide: true });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  git(['init', '-q']);
  git(['config', 'core.autocrlf', 'false']);
  fs.writeFileSync(path.join(source, 'pinned.txt'), 'signed source\nsecond line\n');
  git(['add', 'pinned.txt']);
  git(['-c', 'user.name=Verifier', '-c', 'user.email=verifier@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-qm', 'fixture']);
  const commit = git(['rev-parse', 'HEAD']);
  const destination = path.join(root, 'checkout');
  await gitFetchSource({
    source: { id: 'fixture', kind: 'git', repo: source, commit, into: 'upstream' }, destination,
    run: (command, args, options) => runCommand(command, args, { ...options, env: {
      GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.autocrlf', GIT_CONFIG_VALUE_0: 'true',
    } }),
  });
  assert.equal(fs.readFileSync(path.join(destination, 'pinned.txt'), 'utf8'), 'signed source\nsecond line\n');
  console.log('PASS: real Windows npm launch, literal argv, and pinned LF checkout despite autocrlf=true.');
} finally {
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
