const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {
  assertSignedNotarizedCallAudioApp,
  createElectronBuilderReleaseConfig,
  notarizationCredentialStrategy,
  preflightCallAudioAppRelease,
} = require('./local-concierge-call-audio-app-release');
const {
  copyCallAudioDoctorBeforeSigning,
  copyReleaseAssetsBeforeSigning,
} = require('./local-concierge-call-audio-assets');

const VERSION = '1.2.3';
const TEAM = 'ABCDE12345';
const IDENTITY = `Developer ID Application: Cortex Test (${TEAM})`;

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function releaseManifest(packageBytes) {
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
      applicationIdentity: IDENTITY,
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
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-call-audio-app-release-'));
  const sourceDir = path.join(root, 'source');
  fs.mkdirSync(sourceDir);
  const packageBytes = Buffer.from('signed-notarized-package-fixture');
  const manifest = releaseManifest(packageBytes);
  fs.writeFileSync(path.join(sourceDir, manifest.package.file), packageBytes);
  fs.writeFileSync(path.join(sourceDir, `CortexCallAudio-${VERSION}.release.json`), `${JSON.stringify(manifest, null, 2)}\n`);
  fs.writeFileSync(path.join(sourceDir, `${manifest.package.file}.sha256`), `${manifest.package.sha256}  ${manifest.package.file}\n`);
  return { root, sourceDir, manifest };
}

function baseEnv(sourceDir) {
  return {
    CORTEX_CALL_AUDIO_APP_RELEASE: '1',
    CORTEX_CALL_AUDIO_RELEASE_ASSET_DIR: sourceDir,
    CORTEX_CALL_AUDIO_RELEASE_VERSION: VERSION,
    CORTEX_CALL_AUDIO_TEAM_ID: TEAM,
    CORTEX_CALL_AUDIO_APP_APPLICATION_IDENTITY: IDENTITY,
    APPLE_KEYCHAIN_PROFILE: 'cortex-app-notary',
  };
}

test('preflight requires exact release inputs and produces strict builder config', () => {
  const fixture = makeFixture();
  try {
    const env = baseEnv(fixture.sourceDir);
    const release = preflightCallAudioAppRelease({ env, platform: 'darwin' });
    assert.equal(release.credentialStrategy, 'keychain-profile');
    const config = createElectronBuilderReleaseConfig({ env, platform: 'darwin' });
    assert.deepEqual(config, {
      extends: 'file:package.json',
      forceCodeSigning: true,
      afterSign: 'electron/local-concierge-call-audio-after-sign.js',
      mac: {
        target: 'dmg',
        type: 'distribution',
        identity: `Cortex Test (${TEAM})`,
        hardenedRuntime: true,
        strictVerify: true,
        notarize: true,
      },
      dmg: { sign: false },
    });
    assert.throws(() => preflightCallAudioAppRelease({ env: { ...env, CORTEX_CALL_AUDIO_APP_RELEASE: '0' }, platform: 'darwin' }), /APP_RELEASE=1/);
    assert.throws(() => preflightCallAudioAppRelease({ env: { ...env, CORTEX_CALL_AUDIO_TEAM_ID: 'ZZZZZ99999' }, platform: 'darwin' }), /identity|Team ID/);
    assert.throws(() => preflightCallAudioAppRelease({ env, platform: 'linux' }), /only be built on macOS/);
  } finally {
    fs.rmSync(fixture.root, { recursive: true, force: true });
  }
});

test('notarization credentials require exactly one complete supported strategy', () => {
  assert.equal(notarizationCredentialStrategy({ APPLE_KEYCHAIN_PROFILE: 'profile' }), 'keychain-profile');
  assert.equal(notarizationCredentialStrategy({
    APPLE_API_KEY: '/private/key.p8',
    APPLE_API_KEY_ID: 'KEYID12345',
    APPLE_API_ISSUER: '12345678-1234-1234-1234-123456789abc',
  }), 'api-key');
  assert.equal(notarizationCredentialStrategy({
    APPLE_ID: 'release@example.invalid',
    APPLE_APP_SPECIFIC_PASSWORD: 'secret',
    APPLE_TEAM_ID: TEAM,
    CORTEX_CALL_AUDIO_TEAM_ID: TEAM,
  }), 'apple-id');
  assert.throws(() => notarizationCredentialStrategy({}), /Exactly one complete/);
  assert.throws(() => notarizationCredentialStrategy({ APPLE_API_KEY: '/private/key.p8' }), /Incomplete api-key/);
  assert.throws(() => notarizationCredentialStrategy({
    APPLE_KEYCHAIN_PROFILE: 'profile',
    APPLE_API_KEY: '/private/key.p8',
    APPLE_API_KEY_ID: 'KEYID12345',
    APPLE_API_ISSUER: 'issuer',
  }), /Multiple notarization/);
  assert.throws(() => notarizationCredentialStrategy({
    APPLE_ID: 'release@example.invalid',
    APPLE_APP_SPECIFIC_PASSWORD: 'secret',
    APPLE_TEAM_ID: 'ZZZZZ99999',
    CORTEX_CALL_AUDIO_TEAM_ID: TEAM,
  }), /must match/);
});

test('after-sign verification requires exact signed resources, identity, hardened runtime, timestamp, staple, and Gatekeeper', () => {
  const fixture = makeFixture();
  try {
    const appPath = path.join(fixture.root, 'Cortex.app');
    const resourcesPath = path.join(appPath, 'Contents', 'Resources');
    fs.mkdirSync(resourcesPath, { recursive: true });
    copyReleaseAssetsBeforeSigning({
      sourceDir: fixture.sourceDir,
      releaseVersion: VERSION,
      expectedTeamId: TEAM,
      resourcesDir: resourcesPath,
    });
    const doctor = path.join(fixture.root, 'doctor');
    fs.writeFileSync(doctor, Buffer.concat([Buffer.from('cffaedfe', 'hex'), Buffer.alloc(64)]), { mode: 0o755 });
    copyCallAudioDoctorBeforeSigning({ doctorPath: doctor, resourcesDir: resourcesPath });
    const commands = [];
    const signature = [
      'Executable=/Applications/Cortex.app/Contents/MacOS/Cortex',
      'Identifier=com.appfactory123.w3i',
      'CodeDirectory v=20500 size=1 flags=0x10000(runtime) hashes=1+1 location=embedded',
      `Authority=${IDENTITY}`,
      `TeamIdentifier=${TEAM}`,
      'Timestamp=Aug 14, 2026 at 1:00:00 AM',
      '',
    ].join('\n');
    const run = (file, args) => {
      commands.push([file, args]);
      return file === '/usr/bin/codesign' && args[0] === '-dvvv' ? signature : '';
    };
    const release = preflightCallAudioAppRelease({ env: baseEnv(fixture.sourceDir), platform: 'darwin' });
    assert.deepEqual(assertSignedNotarizedCallAudioApp({ appPath, resourcesPath, release, run }), {
      verified: true,
      releaseVersion: VERSION,
      teamId: TEAM,
    });
    assert.deepEqual(commands.map(([file, args]) => [file, ...args]), [
      ['/usr/bin/codesign', '--verify', '--deep', '--strict', '--verbose=4', appPath],
      ['/usr/bin/codesign', '-dvvv', appPath],
      ['/usr/bin/xcrun', 'stapler', 'validate', appPath],
      ['/usr/sbin/spctl', '--assess', '--type', 'execute', '--verbose=4', appPath],
    ]);
    assert.throws(() => assertSignedNotarizedCallAudioApp({
      appPath,
      resourcesPath,
      release,
      run: (file, args) => file === '/usr/bin/codesign' && args[0] === '-dvvv'
        ? signature.replace('(runtime)', '')
        : '',
    }), /exact timestamped hardened/);
    fs.writeFileSync(path.join(resourcesPath, 'cortex-call-audio', 'CortexCallAudio.release.sha256'), `${'0'.repeat(64)}\n`);
    assert.throws(() => assertSignedNotarizedCallAudioApp({ appPath, resourcesPath, release, run }), /missing the exact Call Audio/);
  } finally {
    fs.rmSync(fixture.root, { recursive: true, force: true });
  }
});
