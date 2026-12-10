import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  CORTEX_CALL_AUDIO_AI_VOICE,
  CORTEX_CALL_AUDIO_CALL_CAPTURE,
  CORTEX_CALL_AUDIO_CALL_OUTPUT,
  CORTEX_CALL_AUDIO_PHONE_MIC,
} from '../lib/local-concierge/call-audio-runtime';
import {
  CORTEX_CALL_AUDIO_DRIVER_INSTALL_PATH,
} from '../lib/local-concierge/call-audio-artifact';
import {
  inspectCortexCallAudioProductionReadiness,
  type CortexCallAudioProductionDoctorPort,
} from '../lib/local-concierge/call-audio-doctor';
import {
  createDevelopmentBusinessRealtimeAdapter,
  createProductionBusinessRealtimeAdapter,
} from '../lib/local-concierge/business-realtime-adapter';

const version = '1.2.3';
const teamId = 'ABCDE12345';
const executable = Buffer.from('signed Cortex Call Audio fixture');
const infoPlist = Buffer.from('signed Cortex Call Audio plist fixture');
const devices = [
  { ...CORTEX_CALL_AUDIO_AI_VOICE },
  { ...CORTEX_CALL_AUDIO_PHONE_MIC },
  { ...CORTEX_CALL_AUDIO_CALL_OUTPUT },
  { ...CORTEX_CALL_AUDIO_CALL_CAPTURE },
];
const manifest = {
  schemaVersion: 1,
  artifactId: 'cortex-call-audio-macos',
  releaseVersion: version,
  buildNumber: '42',
  package: {
    file: `CortexCallAudio-${version}.pkg`,
    identifier: 'com.local.cortex.call-audio.pkg',
    version,
    sha256: 'a'.repeat(64),
    teamId,
    notarizationSubmissionId: '12345678-1234-1234-1234-123456789abc',
  },
  driver: {
    bundleIdentifier: 'com.local.cortex.call-audio',
    bundleVersion: '42',
    shortVersion: version,
    teamId,
    installPath: CORTEX_CALL_AUDIO_DRIVER_INSTALL_PATH,
    executableSha256: createHash('sha256').update(executable).digest('hex'),
    infoPlistSha256: createHash('sha256').update(infoPlist).digest('hex'),
  },
  signing: {
    teamId,
    applicationIdentity: `Developer ID Application: Cortex Test (${teamId})`,
    installerIdentity: `Developer ID Installer: Cortex Test (${teamId})`,
    hardenedRuntime: true,
    timestamped: true,
    notarized: true,
    stapled: true,
  },
  receipt: {
    packageIdentifier: 'com.local.cortex.call-audio.pkg',
    packageVersion: version,
    ownership: 'recommended',
    installerScripts: false,
  },
  canonicalDevices: devices,
};
const bytes = Buffer.from(JSON.stringify(manifest));
const input = {
  platform: 'darwin',
  releaseManifestBytes: bytes,
  releaseManifestSha256: createHash('sha256').update(bytes).digest('hex'),
};

const commands: string[] = [];
function port(overrides: Partial<CortexCallAudioProductionDoctorPort> = {}): CortexCallAudioProductionDoctorPort {
  return {
    runFixedCommand(command) {
      commands.push(command);
      if (command === 'verify-driver-signature') return { status: 0, stdout: '', stderr: `${CORTEX_CALL_AUDIO_DRIVER_INSTALL_PATH}: valid on disk` };
      if (command === 'describe-driver-signature') return {
        status: 0,
        stdout: '',
        stderr: `Identifier=com.local.cortex.call-audio\nCodeDirectory v=20500 size=1 flags=0x10000(runtime) hashes=1+2 location=embedded\nAuthority=Developer ID Application: Cortex Test (${teamId})\nTimestamp=Aug 14, 2026 at 12:00:00\nTeamIdentifier=${teamId}`,
      };
      if (command === 'read-driver-version') return { status: 0, stdout: `${version}\n`, stderr: '' };
      return {
        status: 0,
        stdout: `<?xml version="1.0"?><plist><dict><key>pkgid</key><string>com.local.cortex.call-audio.pkg</string><key>pkg-version</key><string>${version}</string></dict></plist>`,
        stderr: '',
      };
    },
    readCanonicalCoreAudioDevices: () => devices,
    lstatFixedPath(target) {
      return target === 'driver-bundle'
        ? { symbolicLink: false, file: false, directory: true, size: 0 }
        : { symbolicLink: false, file: true, directory: false, size: target === 'driver-executable' ? executable.byteLength : infoPlist.byteLength };
    },
    realpathFixedPath(target) {
      return target === 'driver-bundle'
        ? CORTEX_CALL_AUDIO_DRIVER_INSTALL_PATH
        : target === 'driver-executable'
          ? `${CORTEX_CALL_AUDIO_DRIVER_INSTALL_PATH}/Contents/MacOS/CortexCallAudio`
          : `${CORTEX_CALL_AUDIO_DRIVER_INSTALL_PATH}/Contents/Info.plist`;
    },
    readDriverExecutable: () => executable,
    readDriverInfoPlist: () => infoPlist,
    ...overrides,
  };
}

const commandsBeforeIntel = commands.length;
assert.deepEqual(inspectCortexCallAudioProductionReadiness({ ...input, arch: 'x64' }, port()), { status: 'blocked', blocker: 'unsupported_platform' });
assert.equal(commands.length, commandsBeforeIntel, 'Intel must not probe arm64 driver artifacts/devices');
const ready = inspectCortexCallAudioProductionReadiness(input, port());
assert.equal(ready.status, 'ready');
if (ready.status === 'ready') {
  assert.match(ready.nativeRouteDigest, /^[a-f0-9]{64}$/);
  assert.match(ready.nativeReceiptDigest, /^[a-f0-9]{64}$/);
  assert.notEqual(ready.nativeRouteDigest, ready.nativeReceiptDigest);
}
assert.deepEqual(commands, [
  'verify-driver-signature', 'describe-driver-signature', 'read-driver-version', 'read-package-receipt',
]);

assert.deepEqual(
  inspectCortexCallAudioProductionReadiness({ ...input, releaseManifestSha256: 'b'.repeat(64) }, port()),
  { status: 'blocked', blocker: 'release_manifest_integrity_mismatch' },
);
assert.deepEqual(
  inspectCortexCallAudioProductionReadiness(input, port({
    lstatFixedPath: (target) => target === 'driver-bundle'
      ? { symbolicLink: true, file: false, directory: true, size: 0 }
      : { symbolicLink: false, file: true, directory: false, size: target === 'driver-executable' ? executable.byteLength : infoPlist.byteLength },
  })),
  { status: 'blocked', blocker: 'driver_path_invalid' },
);
assert.deepEqual(
  inspectCortexCallAudioProductionReadiness(input, port({
    readCanonicalCoreAudioDevices: () => [
      ...devices.slice(0, 3),
      { name: 'BlackHole 2ch', uid: 'BlackHole2ch_UID', direction: 'input' },
    ],
  })),
  { status: 'blocked', blocker: 'coreaudio_devices_mismatch' },
);
assert.deepEqual(
  inspectCortexCallAudioProductionReadiness(input, port({
    runFixedCommand: () => ({ status: 0, stdout: 'x'.repeat(70_000), stderr: '' }),
  })),
  { status: 'blocked', blocker: 'driver_signature_invalid' },
);

const productionEnv: NodeJS.ProcessEnv = {
  NODE_ENV: 'production',
  CORTEX_LOCAL_CONCIERGE_ENABLED: '1',
  CORTEX_LOCAL_CONCIERGE_BUSINESS_CALL_REALTIME: '1',
};
assert.ok(createProductionBusinessRealtimeAdapter({ env: productionEnv, platform: 'darwin', doctorInput: input, doctorPort: port() }));
assert.equal(createProductionBusinessRealtimeAdapter({
  env: productionEnv,
  platform: 'darwin',
  doctorInput: input,
  doctorPort: port({ readCanonicalCoreAudioDevices: () => [] }),
}), null, 'production must not enable from environment and receipt evidence alone');
assert.equal(createProductionBusinessRealtimeAdapter({
  env: { ...productionEnv, CORTEX_LOCAL_CONCIERGE_DEV_CALL_AUDIO_PROFILE: 'blackhole-dual-development-v1' },
  platform: 'darwin', doctorInput: input, doctorPort: port({ readCanonicalCoreAudioDevices: () => [] }),
}), null, 'the development BlackHole selector must never make a production adapter available');

let productionEvidenceReady = true;
const changingPort = port({
  readCanonicalCoreAudioDevices: () => productionEvidenceReady ? devices : [],
});
const freshProductionAdapter = createProductionBusinessRealtimeAdapter({
  env: productionEnv,
  platform: 'darwin',
  doctorInput: input,
  doctorPort: changingPort,
});
assert.ok(freshProductionAdapter);
const productionScope = {
  owner: { provider: 'codex' as const, sessionId: 'production-owner' },
  campaignId: 'production-campaign',
  attemptId: 'production-attempt',
};
const productionProof = await freshProductionAdapter.prepare({
  ...productionScope,
  signal: new AbortController().signal,
});
productionEvidenceReady = false;
await assert.rejects(
  freshProductionAdapter.prepare({ ...productionScope, signal: new AbortController().signal }),
  /evidence changed|no longer ready/i,
  'production prepare must re-run the doctor instead of trusting startup evidence',
);
await assert.rejects(
  freshProductionAdapter.startMuted({
    lease: {
      ...productionScope,
      origin: 'http://127.0.0.1:3210',
      ...productionProof,
      expiresAt: Date.now() + 30_000,
    },
    callBrief: 'Ask a bounded test question.',
    signal: new AbortController().signal,
  }),
  /evidence changed|no longer ready/i,
  'production start must re-run the doctor immediately before minting renderer media',
);

const devRoot: NodeJS.ProcessEnv = {
  NODE_ENV: 'development',
  CORTEX_LOCAL_CONCIERGE_ENABLED: '1',
  CORTEX_LOCAL_CONCIERGE_BUSINESS_CALL_REALTIME: '1',
  CORTEX_LOCAL_CONCIERGE_DEV_CALL_AUDIO: '1',
};
assert.ok(createDevelopmentBusinessRealtimeAdapter({
  ...devRoot,
  CORTEX_LOCAL_CONCIERGE_DEV_CALL_AUDIO_PROFILE: 'blackhole-dual-development-v1',
}, 'darwin'));
assert.equal(createDevelopmentBusinessRealtimeAdapter({
  ...devRoot,
  CORTEX_LOCAL_CONCIERGE_DEV_CALL_AUDIO_PROFILE: 'BlackHole 2ch',
}, 'darwin'), null, 'an arbitrary device-label-like profile must fail closed');

console.log('PASS: production Call Audio doctor and adapter are fixed-path, evidence-bound, Cortex-only, and fail closed.');
