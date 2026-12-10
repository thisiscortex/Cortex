import assert from 'node:assert/strict';
import {
  createCortexCallAudioCoreAudioDeviceReader,
  parseCortexCallAudioCoreAudioProbeDocument,
} from '../lib/local-concierge/call-audio-coreaudio-evidence';

const ready = JSON.stringify({
  schemaVersion: 1,
  status: 'ready',
  devices: [
    { name: 'Cortex AI Voice', uid: 'com.local.cortex.call-audio.ai-voice', direction: 'output', sampleRate: 48_000, channelCount: 2, transport: 'virtual' },
    { name: 'Cortex Phone Mic', uid: 'com.local.cortex.call-audio.phone-mic', direction: 'input', sampleRate: 48_000, channelCount: 2, transport: 'virtual' },
    { name: 'Cortex Call Output', uid: 'com.local.cortex.call-audio.call-output', direction: 'output', sampleRate: 48_000, channelCount: 2, transport: 'virtual' },
    { name: 'Cortex Call Capture', uid: 'com.local.cortex.call-audio.call-capture', direction: 'input', sampleRate: 48_000, channelCount: 2, transport: 'virtual' },
  ],
  blocker: null,
});

assert.deepEqual(parseCortexCallAudioCoreAudioProbeDocument(ready), [
  { name: 'Cortex AI Voice', uid: 'com.local.cortex.call-audio.ai-voice', direction: 'output' },
  { name: 'Cortex Phone Mic', uid: 'com.local.cortex.call-audio.phone-mic', direction: 'input' },
  { name: 'Cortex Call Output', uid: 'com.local.cortex.call-audio.call-output', direction: 'output' },
  { name: 'Cortex Call Capture', uid: 'com.local.cortex.call-audio.call-capture', direction: 'input' },
]);

const reader = createCortexCallAudioCoreAudioDeviceReader(() => ({ status: 0, stdout: ready, stderr: '' }));
assert.equal(reader().length, 4);

for (const invalid of [
  JSON.stringify({ ...JSON.parse(ready), extra: true }),
  JSON.stringify({ ...JSON.parse(ready), status: 'blocked', devices: [], blocker: 'missing_or_ambiguous' }),
  JSON.stringify({ ...JSON.parse(ready), devices: JSON.parse(ready).devices.toReversed() }),
  JSON.stringify({ ...JSON.parse(ready), devices: JSON.parse(ready).devices.map((device: object, index: number) => index === 0 ? { ...device, transport: 'usb' } : device) }),
  JSON.stringify({ ...JSON.parse(ready), devices: JSON.parse(ready).devices.map((device: object, index: number) => index === 0 ? { ...device, channelCount: 0 } : device) }),
  JSON.stringify({ ...JSON.parse(ready), devices: JSON.parse(ready).devices.map((device: object, index: number) => index === 0 ? { ...device, sampleRate: 44_100 } : device) }),
  JSON.stringify({ ...JSON.parse(ready), devices: JSON.parse(ready).devices.map((device: object, index: number) => index === 0 ? { ...device, channelCount: 1 } : device) }),
]) assert.throws(() => parseCortexCallAudioCoreAudioProbeDocument(invalid));

assert.throws(createCortexCallAudioCoreAudioDeviceReader(() => ({ status: 1, stdout: ready, stderr: '' })));
assert.throws(createCortexCallAudioCoreAudioDeviceReader(() => ({ status: 0, stdout: ready, stderr: '', timedOut: true })));

console.log('PASS: TypeScript adapter accepts only exact successful CoreAudio probe evidence.');
