import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import type { CortexCallAudioDeviceBinding } from './call-audio-runtime';

export const CORTEX_CALL_AUDIO_COREAUDIO_PROBE_MAX_BYTES = 4 * 1024;
export const CORTEX_CALL_AUDIO_COREAUDIO_PROBE_MAX_BINARY_BYTES = 8 * 1024 * 1024;
export const CORTEX_CALL_AUDIO_COREAUDIO_PROBE_TIMEOUT_MS = 2_500;

const EXPECTED = Object.freeze([
  Object.freeze({ name: 'Cortex AI Voice', uid: 'com.local.cortex.call-audio.ai-voice', direction: 'output' as const }),
  Object.freeze({ name: 'Cortex Phone Mic', uid: 'com.local.cortex.call-audio.phone-mic', direction: 'input' as const }),
  Object.freeze({ name: 'Cortex Call Output', uid: 'com.local.cortex.call-audio.call-output', direction: 'output' as const }),
  Object.freeze({ name: 'Cortex Call Capture', uid: 'com.local.cortex.call-audio.call-capture', direction: 'input' as const }),
]);

export interface CortexCallAudioCoreAudioProbeCommandResult {
  status: number;
  stdout: string;
  stderr: string;
  timedOut?: boolean;
}

function plainRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null ? value as Record<string, unknown> : null;
}

function exactKeys(value: Record<string, unknown>, expected: readonly string[]): boolean {
  const keys = Object.keys(value);
  return keys.length === expected.length && expected.every((key) => keys.includes(key));
}

/** Parses only the fixed, successful native evidence schema and down-projects no routing selectors. */
export function parseCortexCallAudioCoreAudioProbeDocument(stdout: string): readonly CortexCallAudioDeviceBinding[] {
  if (typeof stdout !== 'string' || Buffer.byteLength(stdout, 'utf8') > CORTEX_CALL_AUDIO_COREAUDIO_PROBE_MAX_BYTES) {
    throw new Error('CoreAudio probe output exceeded its fixed bound');
  }
  let value: unknown;
  try { value = JSON.parse(stdout); } catch { throw new Error('CoreAudio probe output was not JSON'); }
  const root = plainRecord(value);
  if (!root || !exactKeys(root, ['schemaVersion', 'status', 'devices', 'blocker'])
      || root.schemaVersion !== 1 || root.status !== 'ready' || root.blocker !== null
      || !Array.isArray(root.devices) || root.devices.length !== EXPECTED.length) {
    throw new Error('CoreAudio probe did not return ready canonical evidence');
  }
  const devices = root.devices.map((raw, index) => {
    const device = plainRecord(raw);
    const expected = EXPECTED[index];
    if (!device || !expected || !exactKeys(device, [
      'name', 'uid', 'direction', 'sampleRate', 'channelCount', 'transport',
    ]) || device.name !== expected.name || device.uid !== expected.uid || device.direction !== expected.direction
      || device.sampleRate !== 48_000 || device.channelCount !== 2 || device.transport !== 'virtual') {
      throw new Error('CoreAudio probe device evidence was not canonical');
    }
    return Object.freeze({ ...expected });
  });
  return Object.freeze(devices);
}

/** Creates the exact reader accepted by `CortexCallAudioProductionDoctorPort`. */
export function createCortexCallAudioCoreAudioDeviceReader(
  runFixedProbe: () => CortexCallAudioCoreAudioProbeCommandResult,
): () => readonly CortexCallAudioDeviceBinding[] {
  return () => {
    const result = runFixedProbe();
    if (!Number.isSafeInteger(result.status) || result.status !== 0 || result.timedOut === true
      || Buffer.byteLength(result.stderr, 'utf8') > CORTEX_CALL_AUDIO_COREAUDIO_PROBE_MAX_BYTES) {
      throw new Error('CoreAudio probe failed closed');
    }
    return parseCortexCallAudioCoreAudioProbeDocument(result.stdout);
  };
}

function fixedBundledProbePath(): string {
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  if (!resourcesPath || !path.isAbsolute(resourcesPath)) throw new Error('Signed app resources are unavailable');
  const root = path.join(resourcesPath, 'cortex-call-audio');
  const executable = path.join(root, 'cortex-call-audio-doctor');
  const rootStat = fs.lstatSync(root);
  const executableStat = fs.lstatSync(executable);
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()
      || executableStat.isSymbolicLink() || !executableStat.isFile()
      || executableStat.size < 1 || executableStat.size > CORTEX_CALL_AUDIO_COREAUDIO_PROBE_MAX_BINARY_BYTES) {
    throw new Error('Bundled CoreAudio probe path is invalid');
  }
  const realRoot = fs.realpathSync(root);
  if (fs.realpathSync(executable) !== path.join(realRoot, 'cortex-call-audio-doctor')) {
    throw new Error('Bundled CoreAudio probe escaped its signed resource root');
  }
  return executable;
}

/**
 * Production runner for the app-signature-owned native resource. It accepts
 * no caller path, arguments, selectors, cwd, environment, stdin, or PCM.
 */
export function runBundledCortexCallAudioCoreAudioProbe(): CortexCallAudioCoreAudioProbeCommandResult {
  const result = spawnSync(fixedBundledProbePath(), [], {
    cwd: '/',
    encoding: 'utf8',
    env: { NODE_ENV: 'production' },
    timeout: CORTEX_CALL_AUDIO_COREAUDIO_PROBE_TIMEOUT_MS,
    maxBuffer: CORTEX_CALL_AUDIO_COREAUDIO_PROBE_MAX_BYTES,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return {
    status: result.status ?? -1,
    stdout: result.stdout || '',
    stderr: result.stderr || '',
    timedOut: result.error?.name === 'ETIMEDOUT' || result.signal === 'SIGTERM',
  };
}

/** Fixed-path reader ready to attach to `readCanonicalCoreAudioDevices`. */
export const readBundledCortexCallAudioCoreAudioDevices = createCortexCallAudioCoreAudioDeviceReader(
  runBundledCortexCallAudioCoreAudioProbe,
);
