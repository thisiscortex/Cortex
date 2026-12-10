'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { buildInstallLaunchAndroid, discoverGradleProjects, parseBadging } = require('./android-emulator-build');

test('Gradle discovery is bounded and skips dependency/build trees', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-android-gradle-'));
  try {
    const project = path.join(root, 'android');
    fs.mkdirSync(path.join(project, 'gradle', 'wrapper'), { recursive: true });
    fs.writeFileSync(path.join(project, 'settings.gradle'), '');
    fs.writeFileSync(path.join(project, 'gradle', 'wrapper', 'gradle-wrapper.jar'), 'jar');
    fs.mkdirSync(path.join(root, 'node_modules', 'bad', 'gradle', 'wrapper'), { recursive: true });
    assert.deepEqual(discoverGradleProjects(root).map((entry) => entry.id), ['android']);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('APK badging requires exact package and launchable activity', () => {
  assert.deepEqual(parseBadging("package: name='com.example.app' versionCode='1'\nlaunchable-activity: name='com.example.app.MainActivity'"), {
    packageName: 'com.example.app', activity: 'com.example.app.MainActivity',
  });
  assert.throws(() => parseBadging("package: name='com.example.app'"), (error) => error.code === 'android_emulator_apk_invalid');
});

test('GradleWrapperMain build redirects output, installs, launches, reads back and cleans temp', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-android-build-'));
  const sdk = path.join(root, 'sdk');
  const java = path.join(root, 'java');
  const adb = path.join(sdk, 'platform-tools', 'adb');
  const aapt = path.join(sdk, 'build-tools', '35.0.0', 'aapt');
  const calls = [];
  try {
    fs.mkdirSync(path.join(root, 'gradle', 'wrapper'), { recursive: true });
    fs.writeFileSync(path.join(root, 'settings.gradle'), '');
    fs.writeFileSync(path.join(root, 'gradle', 'wrapper', 'gradle-wrapper.jar'), 'jar');
    for (const file of [java, adb, aapt]) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, 'bin'); fs.chmodSync(file, 0o755); }
    const javaReal = fs.realpathSync.native(java);
    const aaptReal = fs.realpathSync.native(aapt);
    const exec = async (command, args, options) => {
      calls.push({ command, args, options });
      assert.equal(options.env.CORTEX_ANDROID_EMULATOR_TOKEN, undefined);
      if (command === javaReal) {
        const script = args[args.indexOf('--init-script') + 1];
        const source = fs.readFileSync(script, 'utf8');
        const output = JSON.parse(/new File\(("[^"]+")/.exec(source)[1]);
        const apk = path.join(output, 'app', 'outputs', 'apk', 'debug', 'app-debug.apk');
        fs.mkdirSync(path.dirname(apk), { recursive: true }); fs.writeFileSync(apk, 'apk');
      }
      if (command === aaptReal) return { stdout: "package: name='com.example.app'\nlaunchable-activity: name='com.example.app.MainActivity'", stderr: '' };
      if (command === adb && args.includes('pidof')) return { stdout: '1234\n', stderr: '' };
      return { stdout: '', stderr: '' };
    };
    const phases = [];
    const result = await buildInstallLaunchAndroid({ workspaceRoot: root, serial: 'emulator-5554', sdkRoot: sdk, adbPath: adb, javaPath: java, platform: 'darwin', exec, onPhase: (phase) => phases.push(phase) });
    assert.equal(result.packageName, 'com.example.app');
    assert.deepEqual(phases, ['building', 'installing', 'launching', 'completed']);
    assert.ok(calls.some((call) => call.command === adb && call.args.includes('install')));
    assert.ok(calls.some((call) => call.command === adb && call.args.includes('pidof')));
    const init = calls.find((call) => call.command === javaReal).args;
    const operation = path.dirname(init[init.indexOf('--init-script') + 1]);
    assert.equal(fs.existsSync(operation), false);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
