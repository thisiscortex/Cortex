import assert from 'node:assert/strict';
import {
  CORTEX_CALL_AUDIO_DRIVER_BUNDLE_NAME,
  CORTEX_CALL_AUDIO_DRIVER_INSTALL_PATH,
  CORTEX_CALL_AUDIO_INSTALL_RECEIPT_SCHEMA_VERSION,
  CORTEX_CALL_AUDIO_PACKAGE_FILENAME,
  CORTEX_CALL_AUDIO_PACKAGE_MANIFEST_SCHEMA_VERSION,
  inspectCortexCallAudioArtifactProvisioning,
  isForbiddenInheritedCallAudioArtifact,
  validateCortexCallAudioInstallReceipt,
  validateCortexCallAudioPackageManifest,
} from '../lib/local-concierge/call-audio-artifact';
import {
  CORTEX_CALL_AUDIO_MACOS_ARTIFACT_ID,
  CORTEX_CALL_AUDIO_MACOS_BUNDLE_IDENTIFIER,
} from '../lib/local-concierge/call-audio-runtime';

const artifact = {
  artifactId: CORTEX_CALL_AUDIO_MACOS_ARTIFACT_ID,
  platform: 'darwin' as const,
  package: {
    fileName: CORTEX_CALL_AUDIO_PACKAGE_FILENAME,
    version: '1.0.0',
    sha256: 'a'.repeat(64),
    teamIdentifier: 'ABCDE12345',
  },
  driver: {
    bundleName: CORTEX_CALL_AUDIO_DRIVER_BUNDLE_NAME,
    bundleIdentifier: CORTEX_CALL_AUDIO_MACOS_BUNDLE_IDENTIFIER,
    version: '1.0.0',
    sha256: 'b'.repeat(64),
    teamIdentifier: 'ABCDE12345',
    installPath: CORTEX_CALL_AUDIO_DRIVER_INSTALL_PATH,
  },
};
const manifest = {
  schemaVersion: CORTEX_CALL_AUDIO_PACKAGE_MANIFEST_SCHEMA_VERSION,
  artifact,
};
const receipt = {
  schemaVersion: CORTEX_CALL_AUDIO_INSTALL_RECEIPT_SCHEMA_VERSION,
  artifactId: artifact.artifactId,
  packageFileName: artifact.package.fileName,
  packageVersion: artifact.package.version,
  packageSha256: artifact.package.sha256,
  packageTeamIdentifier: artifact.package.teamIdentifier,
  driverBundleName: artifact.driver.bundleName,
  driverBundleIdentifier: artifact.driver.bundleIdentifier,
  driverVersion: artifact.driver.version,
  driverSha256: artifact.driver.sha256,
  driverTeamIdentifier: artifact.driver.teamIdentifier,
  driverInstallPath: artifact.driver.installPath,
  installedAt: '2026-08-13T12:00:00.000Z',
};

assert.deepEqual(validateCortexCallAudioPackageManifest(manifest), manifest);
assert.deepEqual(validateCortexCallAudioInstallReceipt(receipt), receipt);
assert.deepEqual(
  inspectCortexCallAudioArtifactProvisioning({ platform: 'darwin' }),
  { status: 'blocked', blocker: 'artifact_unavailable' },
  'an absent optional manifest must not be treated as an installed audio pipeline',
);
assert.deepEqual(
  inspectCortexCallAudioArtifactProvisioning({ platform: 'linux', manifest, installReceipt: receipt }),
  { status: 'blocked', blocker: 'artifact_unsupported_platform' },
);
assert.deepEqual(
  inspectCortexCallAudioArtifactProvisioning({ platform: 'darwin', manifest }),
  { status: 'blocked', blocker: 'artifact_receipt_unavailable' },
);
const proof = inspectCortexCallAudioArtifactProvisioning({ platform: 'darwin', manifest, installReceipt: receipt });
assert.equal(proof.status, 'artifact_receipt_validated');
if (proof.status === 'artifact_receipt_validated') {
  assert.equal(proof.audioPipeline, 'not_proven');
  assert.equal(proof.artifact.driver.bundleName, 'CortexCallAudio.driver');
  assert.equal(proof.artifact.package.fileName, 'CortexCallAudio.pkg');
}
assert.deepEqual(
  inspectCortexCallAudioArtifactProvisioning({
    platform: 'darwin',
    manifest,
    installReceipt: { ...receipt, packageSha256: 'c'.repeat(64) },
  }),
  { status: 'blocked', blocker: 'artifact_receipt_mismatch' },
);
assert.deepEqual(
  inspectCortexCallAudioArtifactProvisioning({
    platform: 'darwin',
    manifest,
    installReceipt: { ...receipt, driverBundleName: 'BlackHole2ch.driver' },
  }),
  { status: 'blocked', blocker: 'forbidden_inherited_artifact' },
);
assert.deepEqual(
  inspectCortexCallAudioArtifactProvisioning({
    platform: 'darwin',
    manifest,
    installReceipt: { ...receipt, driverBundleIdentifier: 'com.whatsapp.WAAudioBridge' },
  }),
  { status: 'blocked', blocker: 'forbidden_inherited_artifact' },
);
assert.equal(isForbiddenInheritedCallAudioArtifact('BlackHole 2ch'), true);
assert.equal(isForbiddenInheritedCallAudioArtifact('WA Agent 2ch'), true);
assert.equal(isForbiddenInheritedCallAudioArtifact('CortexCallAudio.driver'), false);

console.log('PASS: Cortex Call Audio package evidence is canonical and does not claim a usable audio pipeline.');
