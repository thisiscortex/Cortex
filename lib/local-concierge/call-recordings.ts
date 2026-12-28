import fs from 'node:fs';
import path from 'node:path';
import { callDataRoot } from '@/lib/voice/call-recording-setting';

export { callRecordingEnabled, setCallRecordingEnabled } from '@/lib/voice/call-recording-setting';

/** Opt-in audio of outgoing calls, kept beside the campaign store (git-ignored). */
export const MAX_CALL_RECORDING_BYTES = 50 * 1024 * 1024;
const ATTEMPT_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

export function callRecordingPath(attemptId: string, root = callDataRoot()): string {
  if (!ATTEMPT_ID.test(attemptId)) throw new Error('Invalid call recording id.');
  return path.join(root, 'recordings', `${attemptId}.webm`);
}

export function saveCallRecording(attemptId: string, audio: Uint8Array, root = callDataRoot()): void {
  const target = callRecordingPath(attemptId, root);
  if (!audio.byteLength || audio.byteLength > MAX_CALL_RECORDING_BYTES) throw new Error('Invalid call recording size.');
  fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
  fs.writeFileSync(target, audio, { mode: 0o600 });
}
