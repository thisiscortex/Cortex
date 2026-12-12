const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');
const ts = require('typescript');
const { EventEmitter } = require('node:events');
const root = path.resolve(__dirname, '..');
// Freeze the pre-compatibility contract so the check remains useful after commit.
const MACOS_BASELINE = '0376345e2fc90c58e18573ec7c21e0c5c01950a8';

function source(file, baseline) {
  return baseline ? execFileSync('git', ['show', `${MACOS_BASELINE}:${file}`], { cwd: root, encoding: 'utf8' })
    : fs.readFileSync(path.join(root, file), 'utf8');
}
function loadSymbol(file, name, context, baseline = false) {
  const parsed = ts.createSourceFile(file, source(file, baseline), ts.ScriptTarget.Latest, true);
  const statement = parsed.statements.find(node => (ts.isFunctionDeclaration(node) && node.name?.text === name)
    || (ts.isVariableStatement(node) && node.declarationList.declarations.some(row => row.name.getText(parsed) === name)));
  assert.ok(statement, `${file} must declare ${name}`);
  const code = ts.transpileModule(statement.getText(parsed).replace(/^export\s+/, ''), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  vm.runInNewContext(`${code}\nglobalThis.selected = ${name};`, context, { filename: file });
  return context.selected;
}
const plain = value => JSON.parse(JSON.stringify(value));
const errorType = class extends Error { constructor(message, code) { super(message); this.code = code; } };

async function gitCommands(platform, baseline) {
  const calls = [];
  const context = { process: { platform }, fs: { mkdirSync() {} }, EngineError: errorType };
  const fetch = loadSymbol('lib/appstore/engine/sources.ts', 'gitFetchSource', context, baseline);
  await fetch({ source: { repo: 'fixture', commit: 'a'.repeat(40) }, destination: '/app/source',
    run: async (command, args) => { calls.push([command, [...args]]); return { code: 0, stdout: args[0] === 'rev-parse' ? 'a'.repeat(40) : '', stderr: '' }; } });
  return calls;
}
function removalContext(platform, calls) {
  const context = { process: { platform }, path, EngineError: errorType, CORTEX_APP_MANIFEST_FILENAME: 'cortex-app.json',
    fs: { existsSync: () => true, rmSync: (target, options) => calls.push(['remove', target, plain(options)]),
      promises: { rm: async (target, options) => calls.push(['remove', target, plain(options)]) },
      renameSync: (...args) => calls.push(['rename', ...args]) },
    appPaths: () => ({ current: '/app/current' }), copyTree: () => 1 };
  context.removeAppRoot = loadSymbol('lib/appstore/engine/removal.ts', 'removeAppRoot', context);
  context.removeAppRootAsync = loadSymbol('lib/appstore/engine/removal.ts', 'removeAppRootAsync', context);
  context.removeInstallTree = loadSymbol('lib/appstore/engine/removal.ts', 'removeInstallTree', context);
  context.removeInstallTreeAsync = loadSymbol('lib/appstore/engine/removal.ts', 'removeInstallTreeAsync', context);
  return context;
}
async function stageCalls(name, args, platform, baseline) {
  const calls = [];
  const context = removalContext(platform, calls);
  await loadSymbol('lib/appstore/engine/stage.ts', name, context, baseline)(...args);
  return calls;
}
async function shutdown(mode, baseline) {
  const calls = []; let reads = 0; let tick = 0;
  const context = { process: { platform: 'darwin', kill: (...args) => calls.push(['signal', ...args]) },
    recordFile: () => '/app/runtime/control.json', fs: { rmSync: (...args) => calls.push(['remove', ...plain(args)]) },
    readJsonFile: () => ({ pid: 123, marker: 'owned-server' }),
    serviceRunning: () => { calls.push(['identity']); return mode !== 'absent' && (mode === 'timeout' || reads++ < 2); },
    assertServiceCanStop: async () => { calls.push(['activity']); if (mode === 'busy') throw new errorType('active', 'service_busy'); },
    processAlive: () => { throw Error('Windows PID polling must not run on macOS'); },
    stopWindowsService: () => { throw Error('Windows shutdown must not run on macOS'); },
    EngineError: errorType, Date: { now: () => tick += 100 }, setTimeout: callback => callback() };
  try { await loadSymbol('lib/appstore/engine/process-supervisor.ts', 'stopService', context, baseline)('app', 'control', 300, {}); }
  catch (error) { calls.push(['error', error.code || error.message]); }
  return calls;
}
function checkout(platform, baseline, headExists) {
  const reads = [];
  const context = { process: { platform }, path,
    fs: { statSync: file => { reads.push(file); if (file.endsWith('HEAD') && !headExists) throw Error('missing'); return { isDirectory: () => true, isFile: () => true }; } } };
  const result = loadSymbol('lib/cortex-develop-source.ts', 'isCheckout', context, baseline)('/source');
  return { result, reads };
}
async function chromeProbe(mode, baseline) {
  const calls = []; const child = new EventEmitter();
  child.pid = 123; child.stdout = new EventEmitter();
  child.stdin = { end: () => calls.push(['end']), write: line => {
    const message = JSON.parse(line); calls.push(['write', message]);
    if (mode === 'zero-exit' || mode === 'nonzero-exit') {
      if (message.id === 1) queueMicrotask(() => child.emit('close', mode === 'zero-exit' ? 0 : 1));
    } else if (message.id) queueMicrotask(() => child.stdout.emit('data', JSON.stringify({ id: message.id,
      ...(message.id === 2 && mode === 'rpc-error' ? { error: { message: 'fixture error' } } : { result: {} }) }) + '\n'));
  } };
  child.kill = signal => calls.push(['kill', signal]);
  const state = {};
  const context = { process: { platform: 'darwin' }, path, spawn: () => child,
    safeChildEnvironment: () => ({}), attachChildLogs() {}, setTimeout, clearTimeout, INSTALL_TIMEOUT_MS: 30 };
  try { await loadSymbol('lib/chrome-devtools-mcp-installer.ts', 'smokeStage', context, baseline)(state, '/stage', '/node'); }
  catch (error) { calls.push(['error', error.message]); }
  return { calls, retainedChild: state.proc === child };
}
async function dopamineCommands(baseline) {
  const calls = [];
  const context = { process: { platform: 'darwin', execPath: '/node' }, path,
    TRADINGVIEW_MCP_REPO_URL: 'fixture-repo', TRADINGVIEW_MCP_REVISION: 'fixture-pin', TRADINGVIEW_MCP_SMOKE_SCRIPT: 'fixture-smoke',
    fs: { mkdirSync() {}, existsSync: () => true, readFileSync: () => '{"main":"src/server.js"}', rmSync: (...args) => calls.push(['remove', ...plain(args)]) },
    runCommand: async (...args) => calls.push(plain(args)) };
  await loadSymbol('lib/dopamine-installer.ts', 'installTradingViewMcp', context, baseline)('/stage', '/git', '/npm');
  return calls;
}
async function builderReset(baseline) {
  const calls = []; const context = removalContext('darwin', calls);
  context.process.pid = 7; context.Date = { now: () => 9 };
  context.fs.lstatSync = () => ({ isDirectory: () => true, isSymbolicLink: () => false });
  context.resolveGit = () => '/git'; context.runGit = async (...args) => calls.push(plain(args));
  await loadSymbol('lib/cortex-develop-source.ts', 'resetTargetWorkspaceHistory', context, baseline)({ displayName: 'Fixture' }, '/source');
  return calls;
}
function builderEnvironment(platform, baseline) {
  const context = { process: { platform, env: { HOME: '/home', PATH: '/bin', SystemRoot: 'C:\\Windows',
    USERPROFILE: 'C:\\Users\\fixture', APPDATA: 'fixture-data', LOCALAPPDATA: 'fixture-local' } }, path,
    resolveTargetBun: () => '/bin/bun' };
  return plain(loadSymbol('lib/cortex-develop-source.ts', 'targetCommandEnv', context, baseline)({}));
}
async function main() {
  assert.deepEqual(await gitCommands('darwin', false), await gitCommands('darwin', true), 'macOS source-fetch argv must match HEAD');
  assert.ok((await gitCommands('win32', false)).some(([, args]) => args.includes('core.autocrlf')), 'Windows must configure canonical bytes locally');
  for (const [name, args] of [['stageAppPackageAt', ['app', '/package', '/app/current']],
    ['restoreAppPackageReplacement', ['app', '/app/backup']], ['commitAppPackageReplacement', ['/app/backup']]]) {
    assert.deepEqual(await stageCalls(name, args, 'darwin', false), await stageCalls(name, args, 'darwin', true), `${name}: macOS removal behavior must match HEAD`);
    assert.ok((await stageCalls(name, args, 'win32', false)).some(row => row[0] === 'remove' && row[2].maxRetries >= 5), `${name}: Windows sharing violations retain retries`);
  }
  for (const mode of ['absent', 'idle', 'busy', 'timeout']) assert.deepEqual(await shutdown(mode, false), await shutdown(mode, true), `${mode}: macOS shutdown must match HEAD`);
  for (const mode of ['success', 'rpc-error', 'zero-exit', 'nonzero-exit']) assert.deepEqual(await chromeProbe(mode, false), await chromeProbe(mode, true), `${mode}: macOS Chrome probe completion must match the baseline`);
  assert.deepEqual(await dopamineCommands(false), await dopamineCommands(true), 'macOS Dopamine installer commands must match the baseline');
  // The history reset intentionally diverged from the frozen baseline: it now
  // builds the new history beside the workspace and swaps it in, so `.git` is
  // never missing (Builder reads a missing `.git` as "not installed").
  const reset = await builderReset(false);
  const commitAt = reset.findIndex(row => row[0] === '/git' && row[2].includes('commit'));
  const swapAt = reset.findIndex(row => row[0] === 'rename' && row[1] === '/source/.git');
  assert.ok(commitAt >= 0 && swapAt > commitAt, 'Builder history reset must commit before moving the old .git aside');
  assert.ok(!reset.some(row => row[0] === 'remove' && row[1] === '/source/.git'), 'Builder history reset must never delete the live .git');
  assert.deepEqual(reset.find(row => row[0] === 'rename' && row[2] === '/source/.git'), ['rename', '/.source.git-reset-7-9', '/source/.git'], 'staged history must replace .git');
  assert.deepEqual(builderEnvironment('darwin', false), builderEnvironment('darwin', true), 'macOS Builder environment must match the baseline');
  assert.equal(builderEnvironment('win32', false).SystemRoot, 'C:\\Windows');
  assert.deepEqual(checkout('darwin', false, false), checkout('darwin', true, false), 'macOS checkout detection must match HEAD');
  assert.equal(checkout('win32', false, false).result, false, 'Windows incomplete checkout must be rejected');
  const nativeContext = { process: { platform: 'darwin', env: {} }, path, fs: { existsSync: () => { throw Error('macOS must not resolve Windows shims'); } } };
  const native = loadSymbol('lib/native-command.ts', 'nativeCommand', nativeContext);
  assert.deepEqual(plain(native('npm', ['install', 'literal & argument'], {}, 'darwin')), { command: 'npm', args: ['install', 'literal & argument'] });
  console.log('PASS: macOS fetch, replacement, checkout, npm, shutdown, Chrome, Dopamine and Builder match the pre-fix contract; Windows fixes remain selected.');
}
void main().catch(error => { console.error(error); process.exitCode = 1; });
