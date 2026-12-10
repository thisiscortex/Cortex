import type { ModelKey } from './types';

/**
 * Models Cortex's own features are known to use, declared next to the
 * inventory rather than written to the ledger at runtime.
 *
 * These features download through upstream libraries (mlx-whisper,
 * openai-whisper) that know nothing about the ledger, so the claim lives here.
 * Keep each entry in step with the code that picks the model.
 */
export const FEATURE_MODEL_CLAIMS: Record<string, { label: string; models: ModelKey[] }> = {
  // electron/voice-main.js (MLX model) + scripts/stt_daemon.py (fallback size).
  'voice-stt': {
    label: 'Cortex live voice',
    models: ['hf:mlx-community/whisper-small-mlx', 'whisper-pt:small'],
  },
  // scripts/local_whisper_transcribe.py default WHISPER_MODEL.
  'local-transcribe': {
    label: 'Cortex transcribe',
    models: ['whisper-pt:base'],
  },
};

export function featureClaimsByModel(): Map<ModelKey, string[]> {
  const byModel = new Map<ModelKey, string[]>();
  for (const [featureId, claim] of Object.entries(FEATURE_MODEL_CLAIMS)) {
    for (const key of claim.models) byModel.set(key, [...(byModel.get(key) ?? []), featureId]);
  }
  return byModel;
}
