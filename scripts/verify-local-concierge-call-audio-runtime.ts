import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import {
  CORTEX_CALL_AUDIO_AI_VOICE,
  CORTEX_CALL_AUDIO_CALL_CAPTURE,
  CORTEX_CALL_AUDIO_CALL_OUTPUT,
  CORTEX_CALL_AUDIO_MACOS_ARTIFACT_ID,
  CORTEX_CALL_AUDIO_MACOS_BUNDLE_IDENTIFIER,
  CORTEX_CALL_AUDIO_PHONE_MIC,
  CORTEX_CALL_AUDIO_RUNTIME_ID,
  cortexCallAudioDescriptorSigningPayload,
  inspectCortexCallAudioRuntime,
  isForbiddenInheritedCallAudioDevice,
  validateCortexCallAudioRuntimeDescriptor,
} from '../lib/local-concierge/call-audio-runtime';

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const keyId = 'cortex-call-audio-test-key';

const unsigned = {
  schemaVersion: 1,
  runtimeId: CORTEX_CALL_AUDIO_RUNTIME_ID,
  platform: 'darwin',
  devices: {
    aiVoice: { ...CORTEX_CALL_AUDIO_AI_VOICE },
    phoneMic: { ...CORTEX_CALL_AUDIO_PHONE_MIC },
    callOutput: { ...CORTEX_CALL_AUDIO_CALL_OUTPUT },
    callCapture: { ...CORTEX_CALL_AUDIO_CALL_CAPTURE },
  },
  artifact: {
    artifactId: CORTEX_CALL_AUDIO_MACOS_ARTIFACT_ID,
    version: '1.0.0',
    sha256: 'a'.repeat(64),
    bundleIdentifier: CORTEX_CALL_AUDIO_MACOS_BUNDLE_IDENTIFIER,
    teamIdentifier: 'ABCDE12345',
    signature: { algorithm: 'ed25519', keyId, value: 'A'.repeat(86) },
  },
};

const parsedUnsigned = validateCortexCallAudioRuntimeDescriptor(unsigned);
const signature = sign(null, cortexCallAudioDescriptorSigningPayload(parsedUnsigned), privateKey).toString('base64url');
const descriptor = {
  ...unsigned,
  artifact: { ...unsigned.artifact, signature: { algorithm: 'ed25519' as const, keyId, value: signature } },
};
const installed = {
  artifactId: CORTEX_CALL_AUDIO_MACOS_ARTIFACT_ID,
  version: '1.0.0',
  sha256: 'a'.repeat(64),
  bundleIdentifier: CORTEX_CALL_AUDIO_MACOS_BUNDLE_IDENTIFIER,
  teamIdentifier: 'ABCDE12345',
  devices: {
    aiVoice: { ...CORTEX_CALL_AUDIO_AI_VOICE },
    phoneMic: { ...CORTEX_CALL_AUDIO_PHONE_MIC },
    callOutput: { ...CORTEX_CALL_AUDIO_CALL_OUTPUT },
    callCapture: { ...CORTEX_CALL_AUDIO_CALL_CAPTURE },
  },
};

assert.deepEqual(CORTEX_CALL_AUDIO_AI_VOICE, {
  name: 'Cortex AI Voice', uid: 'com.local.cortex.call-audio.ai-voice', direction: 'output',
});
assert.deepEqual(CORTEX_CALL_AUDIO_PHONE_MIC, {
  name: 'Cortex Phone Mic', uid: 'com.local.cortex.call-audio.phone-mic', direction: 'input',
});
assert.deepEqual(CORTEX_CALL_AUDIO_CALL_OUTPUT, {
  name: 'Cortex Call Output', uid: 'com.local.cortex.call-audio.call-output', direction: 'output',
});
assert.deepEqual(CORTEX_CALL_AUDIO_CALL_CAPTURE, {
  name: 'Cortex Call Capture', uid: 'com.local.cortex.call-audio.call-capture', direction: 'input',
});

assert.deepEqual(
  inspectCortexCallAudioRuntime({ platform: 'darwin' }),
  { status: 'blocked', blocker: 'cortex_call_audio_artifact_unavailable' },
  'a build with no optional artifact must remain blocked',
);
assert.deepEqual(
  inspectCortexCallAudioRuntime({ platform: 'linux', descriptor }),
  { status: 'blocked', blocker: 'cortex_call_audio_unsupported_platform' },
);
assert.deepEqual(
  inspectCortexCallAudioRuntime({ platform: 'darwin', descriptor: { ...descriptor, artifact: undefined } }),
  { status: 'blocked', blocker: 'cortex_call_audio_artifact_unavailable' },
);
assert.deepEqual(
  inspectCortexCallAudioRuntime({ platform: 'darwin', descriptor, installedArtifact: installed }),
  { status: 'blocked', blocker: 'cortex_call_audio_artifact_signature_untrusted' },
  'a descriptor-supplied key is never trusted',
);

const ready = inspectCortexCallAudioRuntime({
  platform: 'darwin', descriptor, installedArtifact: installed, trustedSigningKeys: { [keyId]: publicKey },
});
assert.equal(ready.status, 'ready');
if (ready.status === 'ready') {
  assert.deepEqual(ready.devices.aiVoice, CORTEX_CALL_AUDIO_AI_VOICE);
  assert.deepEqual(ready.devices.phoneMic, CORTEX_CALL_AUDIO_PHONE_MIC);
  assert.deepEqual(ready.devices.callOutput, CORTEX_CALL_AUDIO_CALL_OUTPUT);
  assert.deepEqual(ready.devices.callCapture, CORTEX_CALL_AUDIO_CALL_CAPTURE);
}

assert.deepEqual(
  inspectCortexCallAudioRuntime({
    platform: 'darwin', descriptor,
    installedArtifact: { ...installed, sha256: 'b'.repeat(64) },
    trustedSigningKeys: { [keyId]: publicKey },
  }),
  { status: 'blocked', blocker: 'cortex_call_audio_artifact_integrity_mismatch' },
);
assert.deepEqual(
  inspectCortexCallAudioRuntime({
    platform: 'darwin', descriptor,
    installedArtifact: {
      ...installed,
      devices: { ...installed.devices, phoneMic: { name: 'WA Agent 2ch', uid: 'com.whatsapp.agent', direction: 'input' } },
    },
    trustedSigningKeys: { [keyId]: publicKey },
  }),
  { status: 'blocked', blocker: 'cortex_call_audio_forbidden_device' },
  'the contract must never reuse a WhatsApp/WA virtual microphone',
);
assert.equal(isForbiddenInheritedCallAudioDevice('BlackHole 2ch', 'audio.existential.blackhole'), true);
assert.equal(isForbiddenInheritedCallAudioDevice('WA Bot Mic 2ch', 'com.whatsapp.bot'), true);
assert.equal(isForbiddenInheritedCallAudioDevice(CORTEX_CALL_AUDIO_AI_VOICE.name, CORTEX_CALL_AUDIO_AI_VOICE.uid), false);

console.log('PASS: Cortex Call Audio runtime contract is canonical, signed, and fail-closed.');
