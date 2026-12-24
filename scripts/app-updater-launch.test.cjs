const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const { EventEmitter } = require('node:events');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

// Execute the production functions with isolated state/process boundaries.
// No release lookup, download, app shutdown, or installed app is exercised.
const source = fs.readFileSync(path.join(__dirname, '../lib/app-updater.ts'), 'utf8');
const parsed = ts.createSourceFile('app-updater.ts', source, ts.ScriptTarget.Latest, true);
const functions = new Set([
  'readLog', 'getUpdateStatus', 'reconcileWindowsInstallHistory', 'updaterLaunchError', 'recordUpdaterLaunchFailure',
  'isNewer', 'observeUpdaterLaunch', 'spawnWindowsUpdater', 'startUpdate', 'spawnPosixUpdater', 'shq', 'installerFailureReason',
]);
const selected = parsed.statements.filter((node) => ts.isFunctionDeclaration(node)
  && functions.has(node.name?.text)).map((node) => node.getText(parsed));
assert.equal(selected.length, functions.size);
const executable = ts.transpileModule(selected.join('\n'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;
const phaseStatement = parsed.statements.find((node) => ts.isVariableStatement(node)
  && node.declarationList.declarations.some((entry) => entry.name.getText(parsed) === 'PHASES'));
const phaseExecutable = ts.transpileModule(phaseStatement.getText(parsed), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;
const windowsParsed = ts.createSourceFile('windows-update-launcher.ts',
  fs.readFileSync(path.join(__dirname, '../lib/windows-update-launcher.ts'), 'utf8'), ts.ScriptTarget.Latest, true);
const windowsExecutable = ts.transpileModule(windowsParsed.statements.filter(ts.isFunctionDeclaration)
  .map((node) => node.getText(windowsParsed)).join('\n'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;

function context(root, spawnImpl = spawn, platform = process.platform) {
  const constants = {};
  for (const statement of parsed.statements.filter(ts.isVariableStatement)) {
    for (const declaration of statement.declarationList.declarations) {
      const name = declaration.name.getText(parsed);
      if (name.endsWith('_MARKER') && ts.isStringLiteral(declaration.initializer)) {
        constants[name] = declaration.initializer.text;
      }
    }
  }
  const result = {
    ...constants, fs, path, os: { ...os, tmpdir: () => root }, process: {
      ...process, platform, env: { ...process.env, CORTEX_TOKEN: 'expired', GH_TOKEN: 'expired', GITHUB_TOKEN: 'expired' },
    }, randomUUID,
    officialW3i: false, pinnedRelease: null, checkFailure: undefined,
    spawn(command, args, options) {
      for (const key of ['CORTEX_TOKEN', 'GH_TOKEN', 'GITHUB_TOKEN']) assert.equal(options.env[key], undefined);
      return spawnImpl(command, args, options);
    },
    exports: {}, DATA_DIR: root,
    UPDATE_LOG: path.join(root, 'update.log'), PUBLIC_REPO: 'fixture/public-release',
    MAX_LOG_LINES: 60, STALE_LOG_MS: 300000,
    buildVersion: { tag: 'v1.0.167', builtAt: '' },
    resolveLatestTag: async () => 'fixture-v1',
  };
  vm.createContext(result);
  vm.runInContext(ts.transpileModule(fs.readFileSync(path.join(__dirname, '../lib/version-tag.ts'), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText, result);
  vm.runInContext(windowsExecutable, result);
  vm.runInContext(phaseExecutable, result);
  vm.runInContext(executable, result);
  return result;
}

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex updater launch '));
  const ctx = context(root);
  const run = `${ctx.RUN_MARKER} fixture-one`;
  fs.writeFileSync(ctx.UPDATE_LOG, `${ctx.START_MARKER}\n${run}\n`);
  return { root, ctx, run };
}

test('Windows standalone completion supersedes an old timeout or failure without rewriting its log', () => {
  const { root, ctx } = fixture();
  ctx.process.platform = 'win32';
  try {
    const oldTime = new Date(Date.now() - 3600000);
    const receiptPath = path.join(root, 'app-install-result.json');
    const receipt = { schemaVersion: 1, source: 'standalone-installer', version: 'cortex-v1.0.167', completedAt: new Date(Date.now() - 60000).toISOString() };
    for (const terminal of ['', `${ctx.DONE_MARKER} rc=1\n`]) {
      fs.writeFileSync(ctx.UPDATE_LOG, `${ctx.START_MARKER}\nold installer output\n${terminal}`);
      fs.utimesSync(ctx.UPDATE_LOG, oldTime, oldTime);
      assert.equal(ctx.exports.getUpdateStatus().state, 'error');
      fs.writeFileSync(receiptPath, JSON.stringify(receipt));
      const original = fs.readFileSync(ctx.UPDATE_LOG, 'utf8');
      const result = ctx.exports.getUpdateStatus();
      assert.equal(result.state, 'success');
      assert.equal(result.error, null);
      assert.equal(result.progress, 100);
      assert.equal(fs.readFileSync(ctx.UPDATE_LOG, 'utf8'), original);
      fs.unlinkSync(receiptPath);
    }
    fs.writeFileSync(receiptPath, JSON.stringify(receipt));
    fs.utimesSync(ctx.UPDATE_LOG, new Date(), new Date());
    assert.equal(ctx.exports.getUpdateStatus().state, 'error', 'a newer genuine failure survives an older receipt');
    fs.writeFileSync(ctx.UPDATE_LOG, `${ctx.START_MARKER}\nInstalling local Jarvis voice\n`);
    assert.equal(ctx.exports.getUpdateStatus().state, 'running', 'active same-version repair still runs');
    fs.utimesSync(ctx.UPDATE_LOG, oldTime, oldTime);
    for (const invalid of [
      { ...receipt, version: 'v1.0.166' },
      { ...receipt, completedAt: new Date(Date.now() + 60000).toISOString() },
      { ...receipt, source: 'in-app-update' },
      { ...receipt, completedAt: 'invalid' },
    ]) {
      fs.writeFileSync(receiptPath, JSON.stringify(invalid));
      assert.equal(ctx.exports.getUpdateStatus().state, 'error');
    }
    fs.writeFileSync(receiptPath, '{broken json');
    assert.equal(ctx.exports.getUpdateStatus().state, 'error');
    ctx.process.platform = 'darwin';
    fs.writeFileSync(receiptPath, JSON.stringify(receipt));
    assert.equal(ctx.exports.getUpdateStatus().state, 'error', 'macOS keeps its original log semantics');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('a failed installer reports its own reason instead of only the exit code', () => {
  const { root, ctx } = fixture();
  ctx.process.platform = 'darwin';
  try {
    const log = (body) => fs.writeFileSync(ctx.UPDATE_LOG, `${ctx.START_MARKER}\n${body}${ctx.DONE_MARKER} rc=1\n`);
    log('\u001b[31m✗ could not move the old Cortex.app (Operation not permitted).\u001b[0m\n\u001b[31m  Full log: /tmp/x\u001b[0m\n');
    assert.equal(ctx.exports.getUpdateStatus().error, 'could not move the old Cortex.app (Operation not permitted).');
    log('curl: (22) failed\n');
    assert.equal(ctx.exports.getUpdateStatus().error, 'Installer exited with code 1');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('legacy Windows logs predating the installed build are historical, not an invented successful install', () => {
  const { root, ctx } = fixture();
  ctx.process.platform = 'win32';
  try {
    ctx.buildVersion.builtAt = new Date(Date.now() - 60000).toISOString();
    const oldTime = new Date(Date.now() - 3600000);
    fs.utimesSync(ctx.UPDATE_LOG, oldTime, oldTime);
    assert.equal(ctx.exports.getUpdateStatus().state, 'idle');
    ctx.buildVersion.tag = '';
    assert.equal(ctx.exports.getUpdateStatus().state, 'error', 'local development does not discard errors');
    ctx.buildVersion.tag = 'v1.0.167';
    ctx.buildVersion.builtAt = new Date(Date.now() + 60000).toISOString();
    assert.equal(ctx.exports.getUpdateStatus().state, 'error', 'future build clocks do not discard errors');
    ctx.buildVersion.builtAt = new Date(oldTime.getTime() - 10000).toISOString();
    assert.equal(ctx.exports.getUpdateStatus().state, 'error', 'a failure after the current build is still actionable');
    ctx.process.platform = 'darwin';
    ctx.buildVersion.builtAt = new Date(Date.now() - 60000).toISOString();
    assert.equal(ctx.exports.getUpdateStatus().state, 'error', 'legacy macOS logs remain unchanged');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('failed OS spawn immediately persists an actionable error without command contents', async () => {
  const { root, ctx, run } = fixture();
  try {
    const child = new EventEmitter();
    const started = ctx.observeUpdaterLaunch(child, run);
    const error = Object.assign(new Error('private command and token'), { code: 'ENOENT' });
    child.emit('error', error);
    await assert.rejects(started, { code: 'ENOENT' });
    const status = ctx.exports.getUpdateStatus();
    assert.equal(status.state, 'error');
    assert.match(status.error, /ENOENT/);
    assert.equal(fs.readFileSync(ctx.UPDATE_LOG, 'utf8').includes(error.message), false);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('macOS background handoff keeps its original command and is not treated as installer completion', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-macos-update-'));
  try {
    let launch;
    const child = new EventEmitter();
    child.unref = () => {};
    const ctx = context(root, (command, args, options) => { launch = { command, args, options }; return child; }, 'darwin');
    const result = await ctx.exports.startUpdate();
    child.emit('spawn'); child.emit('exit', 0, null);
    assert.equal(result.ok, true);
    assert.equal(launch.command, '/bin/bash');
    assert.equal(launch.options.detached, true);
    assert.match(launch.args[1], /nohup bash -lc/);
    assert.match(launch.args[1], /CORTEX_INSTALL_LOCAL_VOICE=0/);
    assert.equal(fs.readFileSync(ctx.UPDATE_LOG, 'utf8'), `${ctx.START_MARKER}\n`);
    const status = ctx.exports.getUpdateStatus();
    assert.equal(status.state, 'running');
    assert.equal(status.platform, undefined);
    assert.equal(status.error, null);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('a silent successful wrapper exit without a completion marker is a failure', async () => {
  const { root, ctx, run } = fixture();
  try {
    const child = new EventEmitter();
    const started = ctx.observeUpdaterLaunch(child, run);
    child.emit('spawn');
    await started;
    child.emit('exit', 0, null);
    assert.equal(ctx.exports.getUpdateStatus().state, 'error');
    assert.match(ctx.exports.getUpdateStatus().error, /before recording completion \(code 0\)/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('late launcher events preserve installer completion and a newer retry', async () => {
  const { root, ctx, run } = fixture();
  try {
    const child = new EventEmitter();
    const started = ctx.observeUpdaterLaunch(child, run);
    child.emit('spawn');
    await started;
    fs.appendFileSync(ctx.UPDATE_LOG, `${ctx.DONE_MARKER} rc=0\n`);
    child.emit('exit', 0, null);
    assert.equal(ctx.exports.getUpdateStatus().state, 'success');

    const newLog = `${ctx.START_MARKER}\n${ctx.RUN_MARKER} fixture-two\n`;
    fs.writeFileSync(ctx.UPDATE_LOG, newLog);
    ctx.recordUpdaterLaunchFailure(run, 'old failure');
    assert.equal(fs.readFileSync(ctx.UPDATE_LOG, 'utf8'), newLog);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('Windows wrapper executes, survives its Node parent, and records installer failure', {
  skip: process.platform !== 'win32', timeout: 15000,
}, async () => {
  const { root, ctx } = fixture();
  try {
    const quote = (value) => `'${value.replace(/'/g, "''")}'`;
    const installer = path.join(root, 'fixture installer.ps1');
    fs.writeFileSync(installer, [
      'Start-Sleep -Milliseconds 1200',
      "if ($env:CORTEX_INSTALL_LOCAL_VOICE -ne '1') { exit 8 }",
      "if ($env:CORTEX_VERSION -ne 'fixture-v1') { exit 9 }",
      "Write-Output 'Checking local Jarvis voice'",
      "Write-Error 'fixture installer stderr' -ErrorAction Continue",
      'exit 7',
    ].join('\n'));
    let launch;
    const builder = context(root, (command, args, options) => {
      launch = { command, args, options };
    });
    builder.spawnWindowsUpdater('https://example.invalid/never-downloaded', true, 'fixture-v1');
    assert.equal(launch.options.detached, false);
    assert.equal(launch.options.windowsHide, true);
    const worker = path.join(root, fs.readdirSync(root).find((name) => /^cortex-update-.*\.ps1$/.test(name)));
    const workerScript = fs.readFileSync(worker, 'utf8');
    const installerHash = require('node:crypto').createHash('sha256').update(fs.readFileSync(installer)).digest('hex');
    fs.writeFileSync(worker, workerScript.replace(
      /^  \$release = Invoke-RestMethod .*$/m,
      `  $release = [pscustomobject]@{assets=@([pscustomobject]@{name='install.ps1';size=${fs.statSync(installer).size};digest='sha256:${installerHash}'})}`,
    ).replace(
      /^  Invoke-WebRequest .*$/m,
      `  Copy-Item -LiteralPath ${quote(installer)} -Destination ${quote(path.join(root,
        /cortex-update-[a-f0-9-]+-installer\.ps1/.exec(workerScript)[0]))}`,
    ));
    const parent = path.join(root, 'parent.cjs');
    fs.writeFileSync(parent, [
      "const { spawn } = require('node:child_process');",
      "const fs = require('node:fs');",
      `const launch = ${JSON.stringify(launch)};`,
      'const child = spawn(launch.command, launch.args, launch.options);',
      "child.once('error', () => { process.exitCode = 1; });",
      `const log = ${JSON.stringify(ctx.UPDATE_LOG)};`,
      'const deadline = Date.now() + 6000;',
      'const poll = setInterval(() => {',
      "  if (fs.readFileSync(log, 'utf8').split('__CORTEX_UPDATE_START__').length > 2) { clearInterval(poll); child.unref(); }",
      '  else if (Date.now() > deadline) { clearInterval(poll); child.kill(); process.exitCode = 1; }',
      '}, 50);',
    ].join('\n'));
    const result = spawnSync(process.execPath, [parent], { windowsHide: true, timeout: 8000 });
    assert.equal(result.status, 0, result.stderr?.toString());
    assert.equal(fs.readFileSync(ctx.UPDATE_LOG, 'utf8').includes(ctx.DONE_MARKER), false);
    const deadline = Date.now() + 10000;
    while (!fs.readFileSync(ctx.UPDATE_LOG, 'utf8').includes(ctx.DONE_MARKER)
      && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 100));
    const log = fs.readFileSync(ctx.UPDATE_LOG, 'utf8');
    assert.match(log, /Checking local Jarvis voice/);
    assert.match(log, /fixture installer stderr/);
    assert.match(log, /__CORTEX_UPDATE_DONE__ rc=7/);
    assert.equal(ctx.exports.getUpdateStatus().error, 'Installer exited with code 7');
    assert.equal(fs.existsSync(worker), false, 'worker cleans its temporary script');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('public W3I launch pins the checked version and verifies anonymous downloads', async () => {
  for (const platform of ['darwin', 'win32']) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'w3i public '));
    try {
      let launch;
      const child = new EventEmitter();
      child.unref = () => {};
      const ctx = context(root, (command, args) => { launch = args; return child; }, platform);
      ctx.officialW3i = true;
      ctx.resolveLatestTag = async () => ctx.pinnedRelease?.tag ?? null;
      assert.equal((await ctx.exports.startUpdate()).ok, false);
      ctx.pinnedRelease = { tag: 'w3i-v1.0.1', digest: 'c'.repeat(64), size: 20 };
      assert.equal((await ctx.exports.startUpdate()).ok, false);
      assert.equal(launch, undefined);
      ctx.pinnedRelease.tag = 'w3i-v1.1.0';
      if (platform === 'darwin') {
        assert.equal((await ctx.exports.startUpdate()).ok, true);
        assert.match(launch[1], /curl .*releases\/download\/w3i-v1\.1\.0\/install\.sh/);
        assert.match(launch[1], /unset .*CORTEX_TOKEN GH_TOKEN GITHUB_TOKEN/);
        assert.match(launch[1], /shasum -a 256/);
        assert.match(launch[1], /w3i-v1\.1\.0/);
        assert.ok(launch[1].includes(ctx.pinnedRelease.digest));
        assert.doesNotMatch(launch[1], /gh release|gh auth token/);
        if (process.platform !== 'win32') assert.equal(spawnSync('/bin/bash', ['-n'], { input: launch[1] }).status, 0);
      } else {
        ctx.spawnWindowsUpdater('https://github.com/fixture/public-release/releases/download/w3i-v1.1.0/install.ps1', false, ctx.pinnedRelease.tag, ctx.pinnedRelease);
        const worker = fs.readdirSync(root).find(f => f.endsWith('.ps1'));
        const script = fs.readFileSync(path.join(root, worker), 'utf8');
        assert.match(script, /Invoke-WebRequest .*releases\/download\/w3i-v1\.1\.0\/install\.ps1/);
        for (const key of ['CORTEX_TOKEN', 'GH_TOKEN', 'GITHUB_TOKEN']) assert.ok(script.includes('$env:' + key + ' = $null'));
        assert.ok(script.includes(ctx.pinnedRelease.digest));
        assert.match(script, /w3i-v1\.1\.0/);
        assert.doesNotMatch(script, /gh\.exe|gh auth token/);
      }
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  }
});
