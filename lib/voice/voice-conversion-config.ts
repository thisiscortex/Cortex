import fs from 'node:fs';
import path from 'node:path';
import { CORTEX_DATA_DIR } from '@/lib/paths';
import { VOICE_CONVERSION_POLICY_V1 } from '@/lib/voice/voice-conversion-policy';

export type VoiceConversionRuntimeState = 'not-installed' | 'ready' | 'invalid' | 'repair-required';

export interface VoiceConversionManifestSummary {
  runtimeId: string;
  backend: string;
  hosted: boolean;
  realtimeBenchEligible: boolean;
  realtimeMode: 'none' | 'half-duplex' | 'full-duplex';
  sourceVoices: string[];
  manifestPath: string;
}

export interface VoiceConversionRuntimeStatus {
  state: VoiceConversionRuntimeState;
  reason: string;
  manifest: VoiceConversionManifestSummary | null;
}

function root(): string {
  return process.env.CORTEX_VOICE_CONVERSION_ROOT?.trim()
    ? path.resolve(process.env.CORTEX_VOICE_CONVERSION_ROOT)
    : path.join(CORTEX_DATA_DIR, 'voice-conversion');
}

function manifestPath(): string { return path.join(root(), 'current', 'manifest.json'); }

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function validManifest(value: unknown): VoiceConversionManifestSummary | null {
  if (!isPlainObject(value) || value.schemaVersion !== 1 || value.protocolVersion !== 1
    || value.policyRevision !== 'VOICE_CONVERSION_POLICY_V1'
    || typeof value.runtimeId !== 'string' || !isPlainObject(value.backend)
    || typeof value.backend.kind !== 'string' || !isPlainObject(value.capabilities)
    || !isPlainObject(value.platformAttestation) || !Array.isArray(value.sourceVoices)) return null;
  const realtimeMode = value.capabilities.realtimeMode;
  if (realtimeMode !== 'none' && realtimeMode !== 'half-duplex' && realtimeMode !== 'full-duplex') return null;
  if (value.capabilities.hosted !== true) return null;
  const sourceVoices = value.sourceVoices
    .filter(isPlainObject)
    .map((entry) => typeof entry.voice === 'string' ? entry.voice : typeof entry.voiceId === 'string' ? entry.voiceId : '')
    .filter(Boolean);
  return {
    runtimeId: value.runtimeId,
    backend: value.backend.kind,
    hosted: true,
    realtimeBenchEligible: value.capabilities.realtimeBenchEligible === true,
    realtimeMode,
    sourceVoices,
    manifestPath: manifestPath(),
  };
}

export function readVoiceConversionStatus(): VoiceConversionRuntimeStatus {
  const file = manifestPath();
  if (!fs.existsSync(file)) {
    return { state: 'not-installed', reason: 'No reviewed voice-conversion runtime is installed.', manifest: null };
  }
  try {
    const manifest = validManifest(JSON.parse(fs.readFileSync(file, 'utf8')));
    if (!manifest) return { state: 'invalid', reason: 'The voice-conversion manifest is invalid.', manifest: null };
    if (manifest.realtimeMode !== 'none' && !manifest.realtimeBenchEligible) {
      return { state: 'repair-required', reason: 'The realtime capability evidence is incomplete.', manifest };
    }
    return { state: 'ready', reason: 'A reviewed voice-conversion runtime is installed.', manifest };
  } catch {
    return { state: 'invalid', reason: 'The voice-conversion manifest could not be read.', manifest: null };
  }
}

export function voiceConversionPolicyRevision(): string {
  return `VOICE_CONVERSION_POLICY_V1:${VOICE_CONVERSION_POLICY_V1.protocolVersion}`;
}
