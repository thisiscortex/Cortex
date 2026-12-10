const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {
  RESOURCE_DIRECTORY,
  STATUS,
  copyCallAudioDoctorBeforeSigning,
  copyReleaseAssetsBeforeSigning,
  createCallAudioInstallerController,
  createPackagedCallAudioInstalledStateReader,
  enablePackagedCallAudioFeatureDefaults,
  installedDriverIdentityMatches,
  inspectPackagedReleaseAssets,
  inspectReleaseAssetDirectory,
  validateReleaseManifest,
  packagedDoctorReportsReady,
} = require('./local-concierge-call-audio-assets');

const PACKAGED_FEATURE_FLAGS = [
  'CORTEX_LOCAL_CONCIERGE_ENABLED',
  'CORTEX_LOCAL_CONCIERGE_UI',
  'CORTEX_LOCAL_CONCIERGE_DIRECT_CALL',
  'CORTEX_LOCAL_CONCIERGE_ASSISTED_DIAL',
  'CORTEX_LOCAL_CONCIERGE_MACOS_CONTINUITY_HANDOFF',
  'CORTEX_LOCAL_CONCIERGE_BUSINESS_CALL_REALTIME',
];

const VERSION = '1.2.3';
const TEAM = 'ABCDE12345';

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function releaseManifest(packageBytes = Buffer.from('signed-notarized-package-fixture')) {
  return {
    schemaVersion: 1,
    artifactId: 'cortex-call-audio-macos',
    releaseVersion: VERSION,
    buildNumber: '42',
    package: {
      file: `CortexCallAudio-${VERSION}.pkg`,
      identifier: 'com.local.cortex.call-audio.pkg',
      version: VERSION,
      sha256: sha256(packageBytes),
      teamId: TEAM,
      notarizationSubmissionId: '12345678-1234-1234-1234-123456789abc',
    },
    driver: {
      bundleIdentifier: 'com.local.cortex.call-audio',
      bundleVersion: '42',
      shortVersion: VERSION,
      teamId: TEAM,
      installPath: '/Library/Audio/Plug-Ins/HAL/CortexCallAudio.driver',
      executableSha256: 'a'.repeat(64),
      infoPlistSha256: 'b'.repeat(64),
    },
    signing: {
      teamId: TEAM,
      applicationIdentity: `Developer ID Application: Cortex Test (${TEAM})`,
      installerIdentity: `Developer ID Installer: Cortex Test (${TEAM})`,
      hardenedRuntime: true,
      timestamped: true,
      notarized: true,
      stapled: true,
    },
    receipt: {
      packageIdentifier: 'com.local.cortex.call-audio.pkg',
      packageVersion: VERSION,
      ownership: 'recommended',
      installerScripts: false,
    },
    canonicalDevices: [
      { name: 'Cortex AI Voice', uid: 'com.local.cortex.call-audio.ai-voice', direction: 'output' },
      { name: 'Cortex Phone Mic', uid: 'com.local.cortex.call-audio.phone-mic', direction: 'input' },
      { name: 'Cortex Call Output', uid: 'com.local.cortex.call-audio.call-output', direction: 'output' },
      { name: 'Cortex Call Capture', uid: 'com.local.cortex.call-audio.call-capture', direction: 'input' },
    ],
  };
}

function makeFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-call-audio-assets-test-'));
  const sourceDir = path.join(root, 'release');
  const resourcesPath = path.join(root, 'resources');
  fs.mkdirSync(sourceDir);
  fs.mkdirSync(resourcesPath);
  const packageBytes = Buffer.from('signed-notarized-package-fixture');
  const manifest = releaseManifest(packageBytes);
  const manifestPath = path.join(sourceDir, `CortexCallAudio-${VERSION}.release.json`);
  const packagePath = path.join(sourceDir, manifest.package.file);
  fs.writeFileSync(packagePath, packageBytes);
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  fs.writeFileSync(`${packagePath}.sha256`, `${manifest.package.sha256}  ${manifest.package.file}\n`);
  return { root, sourceDir, resourcesPath, manifest, manifestPath, packagePath };
}

function copyFixtureDoctor(fixture) {
  const doctor = path.join(fixture.root, 'cortex-call-audio-doctor');
  fs.writeFileSync(doctor, Buffer.concat([Buffer.from('cffaedfe', 'hex'), Buffer.alloc(64)]), { mode: 0o755 });
  copyCallAudioDoctorBeforeSigning({ doctorPath: doctor, resourcesDir: fixture.resourcesPath });
}

test('strict release validation accepts only the exact v1 production contract', () => {
  const manifest = releaseManifest();
  assert.equal(validateReleaseManifest(manifest, { expectedVersion: VERSION, expectedTeamId: TEAM }), manifest);
  assert.throws(() => validateReleaseManifest({ ...manifest, unexpected: true }), /unexpected schema/);
  assert.throws(() => validateReleaseManifest({ ...manifest, releaseVersion: 'latest' }), /releaseVersion/);
  assert.throws(() => validateReleaseManifest({
    ...manifest,
    package: { ...manifest.package, file: '../CortexCallAudio-1.2.3.pkg' },
  }), /filename/);
  assert.throws(() => validateReleaseManifest({
    ...manifest,
    signing: { ...manifest.signing, notarized: false },
  }), /signing policy/);
});

test('inspection is read-only and packaging copies only hash-matched real files', () => {
  const fixture = makeFixture();
  try {
    const beforePackage = fs.statSync(fixture.packagePath);
    const beforeManifest = fs.statSync(fixture.manifestPath);
    const inspected = inspectReleaseAssetDirectory({
      sourceDir: fixture.sourceDir,
      releaseVersion: VERSION,
      expectedTeamId: TEAM,
    });
    assert.equal(inspected.manifest.package.file, `CortexCallAudio-${VERSION}.pkg`);
    assert.equal(fs.statSync(fixture.packagePath).mtimeMs, beforePackage.mtimeMs);
    assert.equal(fs.statSync(fixture.manifestPath).mtimeMs, beforeManifest.mtimeMs);

    copyReleaseAssetsBeforeSigning({
      sourceDir: fixture.sourceDir,
      releaseVersion: VERSION,
      expectedTeamId: TEAM,
      resourcesDir: fixture.resourcesPath,
    });
    copyFixtureDoctor(fixture);
    const packaged = inspectPackagedReleaseAssets({ resourcesPath: fixture.resourcesPath });
    assert.equal(packaged.available, true);
    assert.equal(fs.readFileSync(packaged.packagePath, 'utf8'), 'signed-notarized-package-fixture');
    assert.equal(fs.existsSync(path.join(fixture.resourcesPath, RESOURCE_DIRECTORY, 'CortexCallAudio.release.json')), true);
    assert.equal(fs.existsSync(path.join(fixture.resourcesPath, RESOURCE_DIRECTORY, 'CortexCallAudio.release.sha256')), true);
    assert.equal(
      fs.readFileSync(path.join(fixture.resourcesPath, RESOURCE_DIRECTORY, 'CortexCallAudio.release.sha256'), 'utf8'),
      `${sha256(fs.readFileSync(path.join(fixture.resourcesPath, RESOURCE_DIRECTORY, 'CortexCallAudio.release.json')))}\n`,
    );
    assert.throws(() => copyReleaseAssetsBeforeSigning({
      sourceDir: fixture.sourceDir,
      releaseVersion: VERSION,
      expectedTeamId: TEAM,
      resourcesDir: fixture.resourcesPath,
    }), /already exists/);
  } finally {
    fs.rmSync(fixture.root, { recursive: true, force: true });
  }
});

test('tamper and symlink rejection happen before any packaged destination mutation', () => {
  const tampered = makeFixture();
  try {
    fs.appendFileSync(tampered.packagePath, 'tampered');
    assert.throws(() => copyReleaseAssetsBeforeSigning({
      sourceDir: tampered.sourceDir,
      releaseVersion: VERSION,
      expectedTeamId: TEAM,
      resourcesDir: tampered.resourcesPath,
    }), /SHA-256/);
    assert.equal(fs.existsSync(path.join(tampered.resourcesPath, RESOURCE_DIRECTORY)), false);
  } finally {
    fs.rmSync(tampered.root, { recursive: true, force: true });
  }

  const linked = makeFixture();
  try {
    const realPackage = path.join(linked.root, 'outside.pkg');
    fs.renameSync(linked.packagePath, realPackage);
    fs.symlinkSync(realPackage, linked.packagePath);
    assert.throws(() => inspectReleaseAssetDirectory({
      sourceDir: linked.sourceDir,
      releaseVersion: VERSION,
      expectedTeamId: TEAM,
    }), /real regular file/);
    assert.equal(fs.existsSync(path.join(linked.resourcesPath, RESOURCE_DIRECTORY)), false);
  } finally {
    fs.rmSync(linked.root, { recursive: true, force: true });
  }
});

test('production doctor copy accepts only a bounded executable Mach-O regular file', () => {
  const fixture = makeFixture();
  try {
    copyReleaseAssetsBeforeSigning({
      sourceDir: fixture.sourceDir,
      releaseVersion: VERSION,
      expectedTeamId: TEAM,
      resourcesDir: fixture.resourcesPath,
    });
    const doctor = path.join(fixture.root, 'cortex-call-audio-doctor');
    fs.writeFileSync(doctor, Buffer.concat([Buffer.from('cffaedfe', 'hex'), Buffer.alloc(64)]), { mode: 0o755 });
    copyCallAudioDoctorBeforeSigning({ doctorPath: doctor, resourcesDir: fixture.resourcesPath });
    const packagedDoctor = path.join(fixture.resourcesPath, RESOURCE_DIRECTORY, 'cortex-call-audio-doctor');
    assert.equal(fs.lstatSync(packagedDoctor).isFile(), true);
    assert.notEqual(fs.lstatSync(packagedDoctor).mode & 0o111, 0);

    const script = path.join(fixture.root, 'not-a-doctor');
    fs.writeFileSync(script, '#!/bin/sh\n', { mode: 0o755 });
    assert.throws(() => copyCallAudioDoctorBeforeSigning({ doctorPath: script, resourcesDir: fixture.resourcesPath }), /Mach-O/);
  } finally {
    fs.rmSync(fixture.root, { recursive: true, force: true });
  }
});

test('runtime IPC accepts only the exact main top frame and opens only the fixed packaged file', async () => {
  const fixture = makeFixture();
  try {
    copyReleaseAssetsBeforeSigning({
      sourceDir: fixture.sourceDir,
      releaseVersion: VERSION,
      expectedTeamId: TEAM,
      resourcesDir: fixture.resourcesPath,
    });
    copyFixtureDoctor(fixture);
    const handlers = new Map();
    const opened = [];
    const mainFrame = { url: 'http://127.0.0.1:3210/' };
    const sender = { id: 7, mainFrame };
    const controller = createCallAudioInstallerController({
      ipcMain: { handle: (channel, handler) => handlers.set(channel, handler) },
      shell: { openPath: async (file) => { opened.push(file); return ''; } },
      getMainWindow: () => ({ isDestroyed: () => false, webContents: { id: 7 } }),
      getAppUrl: () => 'http://127.0.0.1:3210',
      resourcesPath: fixture.resourcesPath,
      isPackaged: true,
      platform: 'darwin',
      getInstalledState: () => STATUS.installRequired,
    });
    assert.equal(controller.registerIpc(), true);
    const statusHandler = handlers.get('local-concierge-call-audio:status');
    const openHandler = handlers.get('local-concierge-call-audio:open-installer');
    const trusted = { sender, senderFrame: mainFrame };
    assert.equal(await statusHandler(trusted), STATUS.installRequired);
    assert.equal(await openHandler(trusted), STATUS.installRequired);
    assert.equal(opened.length, 1);
    assert.equal(opened[0], path.join(fixture.resourcesPath, RESOURCE_DIRECTORY, `CortexCallAudio-${VERSION}.pkg`));

    assert.throws(() => statusHandler({ sender, senderFrame: { url: 'http://127.0.0.1:3210/evil' } }), /only available/);
    assert.throws(() => statusHandler({ sender: { id: 8, mainFrame }, senderFrame: mainFrame }), /only available/);
    assert.throws(() => statusHandler({ sender, senderFrame: { url: 'https://attacker.invalid/' } }), /only available/);
    assert.equal(opened.length, 1);
  } finally {
    fs.rmSync(fixture.root, { recursive: true, force: true });
  }
});

test('an installed but not-ready driver may explicitly reopen the fixed package for update or repair', async () => {
  const fixture = makeFixture();
  try {
    copyReleaseAssetsBeforeSigning({
      sourceDir: fixture.sourceDir,
      releaseVersion: VERSION,
      expectedTeamId: TEAM,
      resourcesDir: fixture.resourcesPath,
    });
    copyFixtureDoctor(fixture);
    const opened = [];
    const mainFrame = { url: 'http://127.0.0.1:3210/' };
    const sender = { id: 7, mainFrame };
    const controller = createCallAudioInstallerController({
      ipcMain: { handle: () => {} },
      shell: { openPath: async (file) => { opened.push(file); return ''; } },
      getMainWindow: () => ({ isDestroyed: () => false, webContents: { id: 7 } }),
      getAppUrl: () => 'http://127.0.0.1:3210',
      resourcesPath: fixture.resourcesPath,
      isPackaged: true,
      platform: 'darwin',
      getInstalledState: () => STATUS.restartRequired,
    });
    assert.equal(await controller.openInstaller({ sender, senderFrame: mainFrame }), STATUS.restartRequired);
    assert.equal(opened.length, 1);
  } finally {
    fs.rmSync(fixture.root, { recursive: true, force: true });
  }
});

test('packaged tampering degrades to unavailable and never opens a file', async () => {
  const fixture = makeFixture();
  try {
    copyReleaseAssetsBeforeSigning({
      sourceDir: fixture.sourceDir,
      releaseVersion: VERSION,
      expectedTeamId: TEAM,
      resourcesDir: fixture.resourcesPath,
    });
    copyFixtureDoctor(fixture);
    const packagedFile = path.join(fixture.resourcesPath, RESOURCE_DIRECTORY, `CortexCallAudio-${VERSION}.pkg`);
    fs.appendFileSync(packagedFile, 'post-sign-tamper');
    assert.deepEqual(inspectPackagedReleaseAssets({ resourcesPath: fixture.resourcesPath }), { available: false });

    let opened = false;
    const mainFrame = { url: 'http://127.0.0.1:3210/' };
    const sender = { id: 7, mainFrame };
    const controller = createCallAudioInstallerController({
      ipcMain: { handle: () => {} },
      shell: { openPath: async () => { opened = true; return ''; } },
      getMainWindow: () => ({ isDestroyed: () => false, webContents: { id: 7 } }),
      getAppUrl: () => 'http://127.0.0.1:3210',
      resourcesPath: fixture.resourcesPath,
      isPackaged: true,
      platform: 'darwin',
      getInstalledState: () => STATUS.installRequired,
    });
    assert.equal(await controller.openInstaller({ sender, senderFrame: mainFrame }), STATUS.unavailable);
    assert.equal(opened, false);
  } finally {
    fs.rmSync(fixture.root, { recursive: true, force: true });
  }
});

test('manifest tampering invalidates the signed-resource digest pin', () => {
  const fixture = makeFixture();
  try {
    copyReleaseAssetsBeforeSigning({
      sourceDir: fixture.sourceDir,
      releaseVersion: VERSION,
      expectedTeamId: TEAM,
      resourcesDir: fixture.resourcesPath,
    });
    copyFixtureDoctor(fixture);
    const manifest = path.join(fixture.resourcesPath, RESOURCE_DIRECTORY, 'CortexCallAudio.release.json');
    fs.appendFileSync(manifest, ' ');
    assert.deepEqual(inspectPackagedReleaseAssets({ resourcesPath: fixture.resourcesPath }), { available: false });
  } finally {
    fs.rmSync(fixture.root, { recursive: true, force: true });
  }
});

test('advisory installed-state reader requires exact canonical probe evidence', async () => {
  const ready = JSON.stringify({
    schemaVersion: 1,
    status: 'ready',
    devices: releaseManifest().canonicalDevices.map((device) => ({
      ...device,
      sampleRate: 48_000,
      channelCount: 2,
      transport: 'virtual',
    })),
    blocker: null,
  });
  assert.equal(packagedDoctorReportsReady(ready), true);
  assert.equal(packagedDoctorReportsReady(ready.replace('48000', '44100')), false);
  assert.equal(packagedDoctorReportsReady('{"schemaVersion":1,"status":"blocked","devices":[],"blocker":"missing_or_ambiguous"}'), false);

  const reader = createPackagedCallAudioInstalledStateReader(
    () => ready,
    () => STATUS.restartRequired,
    () => true,
  );
  assert.equal(await reader({}, { doctorPath: '/fixed/doctor' }), STATUS.ready);
  let outdatedDoctorRuns = 0;
  const outdated = createPackagedCallAudioInstalledStateReader(
    () => { outdatedDoctorRuns += 1; return ready; },
    () => STATUS.restartRequired,
    () => false,
  );
  assert.equal(await outdated(releaseManifest(), { doctorPath: '/fixed/doctor' }), STATUS.restartRequired);
  assert.equal(outdatedDoctorRuns, 0);
  const missing = createPackagedCallAudioInstalledStateReader(
    () => ready,
    () => STATUS.installRequired,
    () => false,
  );
  assert.equal(await missing({}, { doctorPath: '/fixed/doctor' }), STATUS.installRequired);
});

test('quick setup identity detects an older installed driver without shelling out', () => {
  const manifest = releaseManifest();
  const plist = (version, build = manifest.driver.bundleVersion) => Buffer.from(`<?xml version="1.0"?>
<plist><dict>
<key>CFBundleIdentifier</key><string>${manifest.driver.bundleIdentifier}</string>
<key>CFBundleShortVersionString</key><string>${version}</string>
<key>CFBundleVersion</key><string>${build}</string>
</dict></plist>`);
  assert.equal(installedDriverIdentityMatches(manifest, plist(manifest.driver.shortVersion)), true);
  assert.equal(installedDriverIdentityMatches(manifest, plist('1.2.2')), false);
  assert.equal(installedDriverIdentityMatches(manifest, plist(manifest.driver.shortVersion, '41')), false);
  assert.equal(installedDriverIdentityMatches(manifest, Buffer.alloc(1024 * 1024 + 1)), false);
});

test('valid signed resources enable packaged product defaults without overriding an operator', () => {
  const fixture = makeFixture();
  try {
    copyReleaseAssetsBeforeSigning({
      sourceDir: fixture.sourceDir,
      releaseVersion: VERSION,
      expectedTeamId: TEAM,
      resourcesDir: fixture.resourcesPath,
    });
    copyFixtureDoctor(fixture);
    const env = { CORTEX_LOCAL_CONCIERGE_DIRECT_CALL: '0' };
    assert.equal(enablePackagedCallAudioFeatureDefaults({
      env,
      resourcesPath: fixture.resourcesPath,
      isPackaged: true,
      platform: 'darwin',
    }), true);
    for (const flag of PACKAGED_FEATURE_FLAGS) {
      assert.equal(env[flag], flag === 'CORTEX_LOCAL_CONCIERGE_DIRECT_CALL' ? '0' : '1');
    }

    const disabled = {};
    assert.equal(enablePackagedCallAudioFeatureDefaults({
      env: disabled,
      resourcesPath: fixture.resourcesPath,
      isPackaged: false,
      platform: 'darwin',
    }), false);
    assert.deepEqual(disabled, {});
  } finally {
    fs.rmSync(fixture.root, { recursive: true, force: true });
  }
});

test('development and non-mac controllers do not register or expose an installer action', async () => {
  for (const input of [
    { isPackaged: false, platform: 'darwin' },
    { isPackaged: true, platform: 'win32' },
  ]) {
    let registrations = 0;
    const controller = createCallAudioInstallerController({
      ipcMain: { handle: () => { registrations += 1; } },
      shell: { openPath: async () => '' },
      getMainWindow: () => null,
      getAppUrl: () => 'http://127.0.0.1:3210',
      resourcesPath: '/does/not/matter',
      ...input,
    });
    assert.equal(controller.registerIpc(), false);
    assert.equal(await controller.status(), STATUS.unavailable);
    assert.equal(registrations, 0);
  }
});
