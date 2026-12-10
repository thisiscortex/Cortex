import assert from 'node:assert/strict';
import { VOICE_CONVERSION_POLICY_V1 } from '../lib/voice/voice-conversion-policy';
import { readVoiceConversionStatus, voiceConversionPolicyRevision } from '../lib/voice/voice-conversion-config';
import { voiceConversionService } from '../lib/voice/voice-conversion-service';
import { VOICE_FILTER_PRESETS, VOICE_OUTPUT_RESOLUTION_COPY, VOICE_OUTPUT_RESOLUTION_STATES, normalizeVoiceFilterPreset } from '../lib/voice/types';

assert.deepEqual(VOICE_FILTER_PRESETS, ['off', 'cinematic', 'voice-conversion']);
assert.equal(VOICE_CONVERSION_POLICY_V1.protocolVersion, 1);
assert.equal(VOICE_CONVERSION_POLICY_V1.maxHeaderBytes, 16_384);
assert.equal(VOICE_CONVERSION_POLICY_V1.maxPayloadBytes, 393_216);
assert.equal(VOICE_CONVERSION_POLICY_V1.maxActiveStreams, 8);
assert.equal(voiceConversionPolicyRevision(), 'VOICE_CONVERSION_POLICY_V1:1');
assert.equal(normalizeVoiceFilterPreset('voice-conversion'), 'voice-conversion');
assert.equal(normalizeVoiceFilterPreset('unsafe'), 'cinematic');
for (const state of VOICE_OUTPUT_RESOLUTION_STATES) assert.ok(VOICE_OUTPUT_RESOLUTION_COPY[state]);

const status = readVoiceConversionStatus();
const serviceStatus = voiceConversionService().status();
assert.equal(serviceStatus.state, status.state);
assert.equal(serviceStatus.realtimeMode, status.manifest?.realtimeMode || 'none');
if (status.state !== 'ready') {
  assert.equal(serviceStatus.hosted, false);
  await assert.rejects(() => voiceConversionService().convert(), /No reviewed voice-conversion runtime/);
}
console.log('voice-conversion verification passed');
