'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { LAUNCHER_SHUTDOWN_SIGNALS, childExitCode, localBinLaunch } = require('./electron-dev-platform');
const {
  applyCheckoutLocalLaunchProfile,
  BLACKHOLE_GUARD_ENV,
  CALL_AUDIO_PROFILE,
  FROZEN_LAUNCH_ENVIRONMENT,
  LAUNCH_PROFILE_ENV,
  LAUNCH_PROFILE_VALUE,
  LocalConciergeDevLaunchPresetError,
  expectedGuardPath,
  parseCheckoutLocalLaunchProfile,
  prepareLocalConciergeDevLaunchPreset,
  readCheckoutLocalLaunchProfile,
  resolveLocalConciergeDevLaunchPreset,
} = require('./local-concierge-dev-launch-preset');

test('Windows prefers a Bun .exe shim over an npm .cmd shim', () => {
  const binDir = path.win32.join('C:\\repo with spaces', 'node_modules', '.bin');
  const seen = [];
  const launch = localBinLaunch(binDir, 'electron', ['.'], {
    platform: 'win32',
    exists(candidate) { seen.push(candidate); return true; },
    comspec: 'C:\\Windows\\System32\\cmd.exe',
  });
  assert.equal(launch.kind, 'exe');
  assert.equal(launch.command, path.join(binDir, 'electron.exe'));
  assert.deepEqual(launch.args, ['.']);
  assert.deepEqual(seen, [path.join(binDir, 'electron.exe')]);
});

test('Darwin/POSIX selection remains the extensionless binary', () => {
  const binDir = '/repo with spaces/node_modules/.bin';
  assert.deepEqual(localBinLaunch(binDir, 'next', ['dev'], { platform: 'darwin' }), {
    command: '/repo with spaces/node_modules/.bin/next',
    args: ['dev'],
    kind: 'posix',
  });
});

test('child exit and signal status are preserved', () => {
  assert.equal(childExitCode(17, null), 17);
  assert.equal(childExitCode(null, 'SIGINT'), 130);
  assert.equal(childExitCode(null, 'SIGTERM'), 143);
  assert.equal(childExitCode(null, null), 1);
  assert.equal(childExitCode(null, 'SIGHUP'), 129);
  assert.equal(childExitCode(null, 'SIGKILL'), 1);
  assert.equal(childExitCode(null, 'toString'), 1, 'only own signal entries map to an exit code');
});

test('a terminal hangup shuts the development tree down instead of orphaning it', () => {
  // Children are spawned detached, so only the launcher receives SIGHUP when
  // its terminal or launching tool session goes away. Without a handler it
  // exited immediately and left Next and Electron running unowned.
  assert.deepEqual(LAUNCHER_SHUTDOWN_SIGNALS, { SIGHUP: 129, SIGINT: 130, SIGTERM: 143 });
  const launcher = fs.readFileSync(path.join(__dirname, 'electron-dev.js'), 'utf8');
  assert.match(launcher, /for \(const \[signal, exitCode\] of Object\.entries\(LAUNCHER_SHUTDOWN_SIGNALS\)\)[\s\S]{0,120}process\.on\(signal, \(\) => \{ void shutdown\(exitCode\); \}\)/,
    'the launcher registers its shutdown handler for every signal in the shared table');
  assert.doesNotMatch(launcher, /process\.on\('SIG(INT|TERM|HUP)'/,
    'no signal is registered outside the shared table, where it could drift from it');
});

test('the launcher derives its desktop range and preallocates every split-process bridge', () => {
  const launcher = fs.readFileSync(path.join(__dirname, 'electron-dev.js'), 'utf8');
  assert.match(launcher, /productPortRange\(activeProductProfile, 'desktop', 'development'\)/);
  assert.match(launcher, /selectDevelopmentPort\(\)/);
  for (const url of [
    'ELECTRON_INTERNAL_BROWSER_URL',
    'ELECTRON_COMPUTER_CONTROL_URL',
  ]) {
    assert.match(launcher, new RegExp(`baseEnv\\.${url} =`));
  }
  assert.doesNotMatch(launcher, /127\.0\.0\.1:(?:3221|3224|3231)/);
});

test('Local Concierge one-command preset stays disabled until the exact local opt-in is present', () => {
  assert.equal(resolveLocalConciergeDevLaunchPreset({
    environment: {},
    platform: 'darwin',
    nodeEnv: 'development',
  }), null);
  assert.equal(resolveLocalConciergeDevLaunchPreset({
    environment: { [LAUNCH_PROFILE_ENV]: '' },
    platform: 'darwin',
    nodeEnv: 'development',
  }), null);
});

test('Local Concierge one-command preset reads only its exact selector from checkout-local configuration', () => {
  const source = [
    'OTHER_SECRET=do-not-load-me',
    '# local setup',
    `${LAUNCH_PROFILE_ENV}=macos-phone-blackhole-v1`,
  ].join('\n');
  assert.equal(parseCheckoutLocalLaunchProfile(source), LAUNCH_PROFILE_VALUE);
  assert.equal(parseCheckoutLocalLaunchProfile('OTHER_VALUE=1\n'), undefined);
  assert.throws(
    () => parseCheckoutLocalLaunchProfile(`${LAUNCH_PROFILE_ENV}=one\n${LAUNCH_PROFILE_ENV}=two\n`),
    (error) => error instanceof LocalConciergeDevLaunchPresetError && error.exitCode === 64,
  );

  const localProfile = readCheckoutLocalLaunchProfile({
    filePath: '/checkout/.env.local',
    fs: {
      existsSync: () => true,
      readFileSync: () => source,
    },
  });
  const localEnvironment = applyCheckoutLocalLaunchProfile({
    environment: { PORT: '3100' },
    localProfile,
  });
  assert.equal(localEnvironment[LAUNCH_PROFILE_ENV], LAUNCH_PROFILE_VALUE);
  assert.equal(localEnvironment.OTHER_SECRET, undefined);
  assert.equal(applyCheckoutLocalLaunchProfile({
    environment: { [LAUNCH_PROFILE_ENV]: '' },
    localProfile,
  })[LAUNCH_PROFILE_ENV], '');
});

test('Local Concierge one-command preset rejects an arbitrary profile, production, and non-macOS', () => {
  const invalid = [
    {
      environment: { [LAUNCH_PROFILE_ENV]: 'blackhole-dual-development-v1' },
      platform: 'darwin',
      nodeEnv: 'development',
    },
    {
      environment: { [LAUNCH_PROFILE_ENV]: LAUNCH_PROFILE_VALUE },
      platform: 'linux',
      nodeEnv: 'development',
    },
    {
      environment: { [LAUNCH_PROFILE_ENV]: LAUNCH_PROFILE_VALUE },
      platform: 'darwin',
      nodeEnv: 'PRODUCTION',
    },
  ];
  for (const options of invalid) {
    assert.throws(
      () => resolveLocalConciergeDevLaunchPreset(options),
      (error) => error instanceof LocalConciergeDevLaunchPresetError && error.exitCode === 64,
    );
  }
});

test('Local Concierge one-command preset injects only the frozen call development gates after preflight', () => {
  const preset = resolveLocalConciergeDevLaunchPreset({
    environment: { [LAUNCH_PROFILE_ENV]: LAUNCH_PROFILE_VALUE },
    platform: 'darwin',
    nodeEnv: 'development',
  });
  assert.equal(preset.callAudioProfile, CALL_AUDIO_PROFILE);
  assert.equal(preset.environment, FROZEN_LAUNCH_ENVIRONMENT);
  assert.equal(preset.environment.CORTEX_LOCAL_CONCIERGE_DEV_PHONE_DIAL_STRATEGY, 'keypad');
  assert.equal(preset.environment.CORTEX_LOCAL_CONCIERGE_DEV_CALL_AUDIO_PROFILE, CALL_AUDIO_PROFILE);
  assert.ok(Object.keys(preset.environment).every((key) => !key.startsWith('ELECTRON_')));
});

test('Local Concierge one-command preset requires the wrapper to prepare the fixed guard before spawn', () => {
  const root = '/checkout';
  const guardPath = expectedGuardPath(root);
  const preset = resolveLocalConciergeDevLaunchPreset({
    environment: { [LAUNCH_PROFILE_ENV]: LAUNCH_PROFILE_VALUE },
    platform: 'darwin',
    nodeEnv: 'development',
  });
  let invocation = null;
  const environment = prepareLocalConciergeDevLaunchPreset({
    preset,
    root,
    environment: { USER: 'tester' },
    launcherPid: 4242,
    fs: {
      lstatSync(candidate) {
        assert.equal(candidate, guardPath);
        return {
          isFile: () => true,
          isSymbolicLink: () => false,
          mode: 0o755,
        };
      },
    },
    run(command, args, options) {
      invocation = { command, args, options };
      return {
        status: 0,
        signal: null,
        stdout: [
          `CORTEX_LOCAL_CONCIERGE_DEV_PREPARED_PROFILE=${CALL_AUDIO_PROFILE}`,
          `${BLACKHOLE_GUARD_ENV}=${guardPath}`,
          '',
        ].join('\n'),
        stderr: '',
      };
    },
  });

  assert.equal(invocation.command, '/bin/zsh');
  assert.deepEqual(invocation.args, [
    path.join(root, 'scripts', 'run-local-concierge-macos-dev.sh'),
    '--prepare-for-electron-dev',
  ]);
  assert.equal(invocation.options.cwd, root);
  assert.equal(invocation.options.env.CORTEX_LOCAL_CONCIERGE_DEV_CALL_AUDIO_PROFILE, CALL_AUDIO_PROFILE);
  assert.equal(invocation.options.env.CORTEX_LOCAL_CONCIERGE_DEV_LAUNCHER_PID, '4242');
  assert.equal(environment[BLACKHOLE_GUARD_ENV], guardPath);
  assert.equal(environment.CORTEX_LOCAL_CONCIERGE_DEV_PRESS_ONLY_DIAL, '1');
});

test('Local Concierge one-command preset rejects a preflight that returns a different guard', () => {
  const root = '/checkout';
  const preset = resolveLocalConciergeDevLaunchPreset({
    environment: { [LAUNCH_PROFILE_ENV]: LAUNCH_PROFILE_VALUE },
    platform: 'darwin',
    nodeEnv: 'development',
  });
  assert.throws(() => prepareLocalConciergeDevLaunchPreset({
    preset,
    root,
    launcherPid: 4242,
    fs: { lstatSync: () => ({ isFile: () => true, isSymbolicLink: () => false, mode: 0o755 }) },
    run: () => ({
      status: 0,
      signal: null,
      stdout: [
        `CORTEX_LOCAL_CONCIERGE_DEV_PREPARED_PROFILE=${CALL_AUDIO_PROFILE}`,
        `${BLACKHOLE_GUARD_ENV}=/tmp/not-the-fixed-guard`,
        '',
      ].join('\n'),
      stderr: '',
    }),
  }), (error) => error instanceof LocalConciergeDevLaunchPresetError && error.exitCode === 69);
});

test('trusted .cmd fallback handles spaces, forwards arguments, and returns its exit code', {
  skip: process.platform !== 'win32',
}, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex launcher with spaces-'));
  try {
    const binDir = path.join(root, 'node_modules', '.bin');
    fs.mkdirSync(binDir, { recursive: true });
    const fixture = path.join(root, 'fixture.js');
    const capture = path.join(root, 'captured.json');
    fs.writeFileSync(fixture, [
      "const fs = require('node:fs');",
      'fs.writeFileSync(process.env.CORTEX_LAUNCH_CAPTURE, JSON.stringify(process.argv.slice(2)));',
      'process.exit(23);',
    ].join('\n'));
    fs.writeFileSync(path.join(binDir, 'fixture.cmd'), '@echo off\r\nnode "%~dp0\\..\\..\\fixture.js" %*\r\n');
    const launch = localBinLaunch(binDir, 'fixture', ['first value', 'C:\\target with spaces\\file.txt'], {
      platform: 'win32',
      comspec: process.env.ComSpec,
    });
    assert.equal(launch.kind, 'cmd');

    const result = await new Promise((resolve, reject) => {
      const child = spawn(launch.command, launch.args, {
        env: { ...process.env, CORTEX_LAUNCH_CAPTURE: capture },
        stdio: 'ignore',
        windowsHide: true,
        windowsVerbatimArguments: launch.windowsVerbatimArguments,
      });
      child.once('error', reject);
      child.once('exit', (code, signal) => resolve({ code, signal }));
    });
    assert.deepEqual(result, { code: 23, signal: null });
    assert.deepEqual(JSON.parse(fs.readFileSync(capture, 'utf8')), [
      'first value',
      'C:\\target with spaces\\file.txt',
    ]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
