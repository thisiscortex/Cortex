import type { EngineKind } from './engines/types';

const OBSERVED_TRANSCRIPTS: Record<EngineKind, boolean> = {
  claude: true, codex: true, meta: true, local: true,
  antigravity: false, grok: false, kimi: false,
};

export const EXTERNAL_SESSION_ACTIVE_CODE = 'external_session_active';

export function supportsExternalTranscriptObservation(provider: EngineKind | undefined): boolean {
  return !!provider && OBSERVED_TRANSCRIPTS[provider];
}

export function externalSessionActiveMessage(provider: EngineKind): string {
  return `This ${provider} session is active in another app or CLI. Wait for it to finish before sending from Cortex.`;
}
