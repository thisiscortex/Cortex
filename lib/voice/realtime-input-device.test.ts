import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shouldReplaceMicrophoneForDeviceChange as replace } from './realtime-input-device';

const active = { readyState: 'live', muted: false, deviceId: 'mic-a', groupId: 'group-a' };
const devices = [
  { kind: 'audioinput', deviceId: 'default', groupId: 'group-a' },
  { kind: 'audioinput', deviceId: 'mic-a', groupId: 'group-a' },
  { kind: 'audioinput', deviceId: 'mic-b', groupId: 'group-b' },
];

test('unrelated speaker/camera notifications cannot cut a healthy microphone', () => {
  assert.equal(replace(active, [...devices, { kind: 'audiooutput', deviceId: 'speaker-b', groupId: 'output' }]), false);
  assert.equal(replace({ readyState: 'live', muted: false }, []), false, 'redacted identity is not proof of a changed input');
});

test('follow default changes while retaining an explicitly chosen healthy input', () => {
  const moved = devices.map(device => device.deviceId === 'default' ? { ...device, groupId: 'group-b' } : device);
  assert.equal(replace(active, moved), true);
  assert.equal(replace(active, moved, 'mic-a'), false);
  assert.equal(replace({ ...active, readyState: 'ended' }, devices), true);
  assert.equal(replace({ ...active, muted: true }, devices), true);
});
