'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {
  buildInstallLaunch,
  discoverXcodeContainers,
  parseSchemes,
} = require('./ios-simulator-build');

test('Xcode discovery stays under the canonical workspace and ignores dependency trees and symlinks', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-ios-discovery-'));
  try {
    fs.mkdirSync(path.join(root, 'Example.xcworkspace'));
    fs.mkdirSync(path.join(root, 'Nested'), { recursive: true });
    fs.mkdirSync(path.join(root, 'Nested', 'Example.xcodeproj'));
    fs.mkdirSync(path.join(root, 'node_modules', 'Ignored.xcodeproj'), { recursive: true });
    fs.symlinkSync(path.join(root, 'Nested'), path.join(root, 'Linked'));
    assert.deepEqual(discoverXcodeContainers(root).map((entry) => entry.id), [
      'workspace:Example.xcworkspace',
      'project:Nested/Example.xcodeproj',
    ]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('scheme parsing is bounded and type-specific', () => {
  assert.deepEqual(parseSchemes(JSON.stringify({ workspace: { schemes: ['Zed', 'App', 'App', 7] } }), 'workspace'), ['App', 'Zed']);
  assert.deepEqual(parseSchemes(JSON.stringify({ project: { schemes: ['Project'] } }), 'project'), ['Project']);
  assert.throws(() => parseSchemes('not-json', 'project'), (error) => error.code === 'ios_simulator_xcode_list_invalid');
});

test('build, install and launch use only discovered products and clean owned DerivedData', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-ios-build-fixture-'));
  const calls = [];
  const previousSecret = process.env.CORTEX_IOS_SIMULATOR_TOKEN;
  process.env.CORTEX_IOS_SIMULATOR_TOKEN = 'must-not-reach-build-scripts';
  try {
    fs.mkdirSync(path.join(root, 'Fixture.xcodeproj'));
    const exec = async (command, args, options) => {
      calls.push({ command, args, options });
      assert.equal(options.env.CORTEX_IOS_SIMULATOR_TOKEN, undefined);
      if (command === '/usr/bin/xcodebuild' && args.includes('-list')) {
        assert.notEqual(options.env.HOME, process.env.HOME, 'build discovery uses an isolated home');
        return { stdout: JSON.stringify({ project: { schemes: ['Fixture'] } }), stderr: '' };
      }
      if (command === '/usr/bin/xcodebuild' && args.includes('build')) {
        const derived = args[args.indexOf('-derivedDataPath') + 1];
        const app = path.join(derived, 'Build', 'Products', 'Debug-iphonesimulator', 'Fixture.app');
        fs.mkdirSync(app, { recursive: true });
        fs.writeFileSync(path.join(app, 'Info.plist'), 'fixture');
        return { stdout: '', stderr: '' };
      }
      if (command === '/usr/bin/plutil') return { stdout: 'com.example.fixture\n', stderr: '' };
      return { stdout: '', stderr: '' };
    };
    const phases = [];
    const result = await buildInstallLaunch({
      workspaceRoot: root,
      udid: '862CE249-F137-447D-AFB6-5B758665638B',
      exec,
      onPhase: (phase) => phases.push(phase),
    });
    assert.equal(result.bundleId, 'com.example.fixture');
    assert.deepEqual(phases, ['discovering', 'building', 'installing', 'launching', 'completed']);
    assert.ok(calls.some((call) => call.command === '/usr/bin/xcrun' && call.args[1] === 'install'));
    assert.ok(calls.some((call) => call.command === '/usr/bin/xcrun' && call.args[1] === 'launch'));
    const buildCall = calls.find((call) => call.command === '/usr/bin/xcodebuild' && call.args.includes('build'));
    assert.equal(fs.existsSync(buildCall.args[buildCall.args.indexOf('-derivedDataPath') + 1]), false);
  } finally {
    if (previousSecret === undefined) delete process.env.CORTEX_IOS_SIMULATOR_TOKEN;
    else process.env.CORTEX_IOS_SIMULATOR_TOKEN = previousSecret;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('an aborted turn cancels xcodebuild and removes owned DerivedData', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-ios-build-cancel-'));
  const controller = new AbortController();
  let derivedData = '';
  try {
    fs.mkdirSync(path.join(root, 'Fixture.xcodeproj'));
    const exec = async (command, args, options) => {
      if (command === '/usr/bin/xcodebuild' && args.includes('-list')) {
        return { stdout: JSON.stringify({ project: { schemes: ['Fixture'] } }), stderr: '' };
      }
      if (command === '/usr/bin/xcodebuild' && args.includes('build')) {
        derivedData = args[args.indexOf('-derivedDataPath') + 1];
        return new Promise((_resolve, reject) => {
          options.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })), { once: true });
        });
      }
      return { stdout: '', stderr: '' };
    };
    const pending = buildInstallLaunch({ workspaceRoot: root, udid: '862CE249-F137-447D-AFB6-5B758665638B', exec, signal: controller.signal });
    await new Promise((resolve) => setImmediate(resolve));
    controller.abort();
    await assert.rejects(pending, (error) => error.code === 'ios_simulator_build_cancelled');
    assert.ok(derivedData);
    assert.equal(fs.existsSync(derivedData), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('container replacement with a symlink after scheme discovery is rejected before build', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-ios-build-swap-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-ios-build-outside-'));
  const project = path.join(root, 'Fixture.xcodeproj');
  try {
    fs.mkdirSync(project);
    const exec = async (command, args) => {
      if (command === '/usr/bin/xcodebuild' && args.includes('-list')) {
        fs.rmdirSync(project);
        fs.symlinkSync(outside, project);
        return { stdout: JSON.stringify({ project: { schemes: ['Fixture'] } }), stderr: '' };
      }
      assert.fail('xcodebuild build must not run after a container swap');
    };
    await assert.rejects(
      buildInstallLaunch({ workspaceRoot: root, udid: '862CE249-F137-447D-AFB6-5B758665638B', exec }),
      (error) => error.code === 'ios_simulator_xcode_container_changed',
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});
