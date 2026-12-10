type InputState = { readyState: string; muted: boolean; deviceId?: string; groupId?: string };
type Device = { kind: string; deviceId: string; groupId: string };

/** Output-device notifications must not interrupt a healthy microphone.
 * Unknown/permission-redacted identities are not evidence that input changed. */
export function shouldReplaceMicrophoneForDeviceChange(
  active: InputState | null,
  devices: readonly Device[],
  requestedDeviceId?: string,
): boolean {
  if (!active || active.readyState !== 'live' || active.muted) return true;
  const inputs = devices.filter(device => device.kind === 'audioinput');
  const desiredId = requestedDeviceId || 'default';
  const desired = inputs.find(device => device.deviceId === desiredId);
  if (desired && active.groupId && desired.groupId) return desired.groupId !== active.groupId;
  const concrete = inputs.filter(device => device.deviceId !== 'default' && device.deviceId !== 'communications');
  if (active.deviceId && active.deviceId !== 'default' && active.deviceId !== 'communications' && concrete.length) {
    return !concrete.some(device => device.deviceId === active.deviceId);
  }
  return false;
}
