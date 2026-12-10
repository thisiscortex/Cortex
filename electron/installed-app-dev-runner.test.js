'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { PassThrough } = require('node:stream');
const test = require('node:test');
const { createInstalledAppDevRunner, __testUtils } = require('./installed-app-dev-runner');

class FakeChild extends EventEmitter {
  constructor(pid) {
    super();
    this.pid = pid;
    this.stdout = new PassThrough();
    this.stderr = new PassThrough();
    this.exitCode = null;
    this.signalCode = null;
  }
  kill() {
    if (this.exitCode !== null || this.signalCode !== null) return false;
    this.signalCode = 'SIGTERM';
    queueMicrotask(() => this.emit('exit', null, 'SIGTERM'));
    return true;
  }
}

test('native dev runner reuses, restarts and stops one owned process tree', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-dev-runner-'));
  try {
    const revision = path.join(root, 'revision');
    const cwd = path.join(revision, 'source');
    const profile = path.join(revision, 'dev-profile');
    const executable = path.join(revision, 'tools', 'bun');
    const logFile = path.join(revision, 'native-debug.log');
    fs.mkdirSync(cwd, { recursive: true });
    fs.mkdirSync(profile);
    fs.mkdirSync(path.dirname(executable), { recursive: true });
    fs.writeFileSync(executable, 'fixture');
    const plan = {
      runtime: 'electron',
      packageManager: 'bun@1.3.14',
      script: 'cortex:run',
      executable,
      args: ['run', 'cortex:run', '--', `--user-data-dir=${profile}`],
      cwd,
      logFile,
      env: { PATH: '/fixture/bin', HOME: path.join(revision, 'home'), NODE_ENV: 'development' },
      sourceHash: 'a'.repeat(64),
      lockHash: 'b'.repeat(64),
      binaryHash: 'c'.repeat(64),
    };
    const children = [];
    const spawnProcess = (_command, _args, options) => {
      assert.equal(options.shell, false);
      assert.equal(options.detached, false);
      const child = new FakeChild(9000 + children.length);
      children.push(child);
      queueMicrotask(() => child.emit('spawn'));
      return child;
    };
    const runner = createInstalledAppDevRunner({ spawnProcess, platform: 'win32' });
    const appId = 'b2345678-1234-4123-8123-123456789abc';
    const started = await runner.start(appId, plan);
    assert.equal(started.running, true);
    assert.equal(started.pid, 9000);
    assert.match(started.runId, /^[0-9a-f-]{36}$/);
    children[0].stdout.write('ready on native fixture\n');
    children[0].stderr.write(`token=private-value renderer probe failed\n`);
    const diagnostics = runner.diagnostics(appId);
    assert.equal(diagnostics.pid, 9000);
    assert.match(diagnostics.log, /\[stdout\] ready on native fixture/);
    assert.match(diagnostics.log, /\[stderr\] token=\[redacted\] renderer probe failed/);
    assert.doesNotMatch(diagnostics.log, /private-value/);
    assert.equal(fs.readFileSync(logFile, 'utf8').includes('private-value'), false);
    if (process.platform !== 'win32') assert.equal(fs.statSync(logFile).mode & 0o777, 0o600);
    assert.equal((await runner.start(appId, plan)).reused, true);
    assert.equal(children.length, 1);
    assert.equal((await runner.restart(appId, plan)).running, true);
    assert.equal(children.length, 2);
    assert.equal(children[0].signalCode, 'SIGTERM');
    assert.equal((await runner.stop(appId)).running, false);
    assert.equal(children[1].signalCode, 'SIGTERM');
    assert.equal(runner.status(appId).state, 'stopped');
    assert.match(runner.diagnostics(appId).log, /exitCode=null signal=SIGTERM/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('native dev runner accepts only an owned Tauri artifact and labels its process logs', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-tauri-dev-runner-'));
  try {
    const cwd = path.join(root, 'source');
    const executable = path.join(root, 'tools', 'bun');
    fs.mkdirSync(cwd, { recursive: true });
    fs.mkdirSync(path.dirname(executable), { recursive: true });
    fs.writeFileSync(executable, 'fixture', { mode: 0o755 });
    const children = [];
    const runner = createInstalledAppDevRunner({
      platform: 'win32',
      spawnProcess: () => {
        const child = new FakeChild(9100 + children.length);
        children.push(child);
        return child;
      },
    });
    const plan = {
      runtime: 'tauri', packageManager: 'bun@1.3.14', script: 'cortex:run',
      executable, args: ['run', 'cortex:run'], cwd,
      logFile: path.join(root, 'native-debug.log'), env: { PATH: '/fixture/bin', HOME: path.join(root, 'runtime-home'), RUST_LOG: 'info' },
      sourceHash: 'd'.repeat(64), lockHash: 'e'.repeat(64), binaryHash: 'f'.repeat(64),
    };
    const status = await runner.start('c2345678-1234-4123-8123-123456789abc', plan);
    assert.equal(status.pid, 9100);
    assert.match(runner.diagnostics('c2345678-1234-4123-8123-123456789abc').log, /process=tauri/);
    await runner.stop('c2345678-1234-4123-8123-123456789abc');
    assert.equal(children[0].signalCode, 'SIGTERM');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('native dev launch plans reject renderer credentials and redact output', () => {
  assert.equal(__testUtils.redact(`token=secret ${os.homedir()}`), 'token=[redacted] <home>');
  const source = fs.readFileSync(path.join(__dirname, 'installed-app-dev-runner.js'), 'utf8');
  assert.match(source, /process\.kill\(-child\.pid, signal\)/);
  assert.match(source, /detached:\s*platform !== 'win32'/);
  assert.match(source, /MAX_OUTPUT_BYTES = 1024 \* 1024/);
  assert.match(source, /MAX_DIAGNOSTIC_BYTES = 128 \* 1024/);
  assert.match(source, /native-debug\.log/);
});

test('quitting ends every dev run and refuses to start another', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-dev-runner-quit-'));
  try {
    const executable = path.join(root, 'tools', 'bun');
    const cwd = path.join(root, 'source');
    fs.mkdirSync(cwd);
    fs.mkdirSync(path.join(root, 'dev-profile'));
    fs.mkdirSync(path.dirname(executable));
    fs.writeFileSync(executable, 'fixture');
    const plan = {
      runtime: 'electron', packageManager: 'bun@1.3.14', script: 'cortex:run',
      executable, args: ['run', 'cortex:run', '--', `--user-data-dir=${path.join(root, 'dev-profile')}`], cwd,
      logFile: path.join(root, 'native-debug.log'), env: { PATH: '/fixture/bin', HOME: root, NODE_ENV: 'development' },
      sourceHash: 'a'.repeat(64), lockHash: 'b'.repeat(64), binaryHash: 'c'.repeat(64),
    };
    const children = [];
    const treeKills = [];
    const spawnProcess = (command, args) => {
      if (command === 'taskkill') { treeKills.push(args); return new EventEmitter(); }
      const child = new FakeChild(9200 + children.length);
      children.push(child);
      queueMicrotask(() => child.emit('spawn'));
      return child;
    };
    assert.equal(createInstalledAppDevRunner({ spawnProcess, platform: 'win32' }).shutdown(), null, 'nothing to wait for');

    const runner = createInstalledAppDevRunner({ spawnProcess, platform: 'win32' });
    const first = 'd2345678-1234-4123-8123-123456789abc';
    const second = 'e2345678-1234-4123-8123-123456789abc';
    await runner.start(first, plan);
    await runner.start(second, plan);
    const stopping = runner.shutdown();
    await assert.rejects(runner.start(first, plan), (error) => error.code === 'INSTALLED_APP_DEV_CLOSED');
    await stopping;
    assert.deepEqual(treeKills.map((args) => args[1]), ['9200', '9201'], 'Windows ends each tree while its root is alive');
    assert.equal(runner.status(first).running, false);
    assert.equal(runner.status(second).running, false);
    assert.equal(children.length, 2);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
