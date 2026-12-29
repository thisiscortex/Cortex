/** Which service speaks on a Jarvis call. The chat's provider still does the work. */
export type VoiceCallProvider = 'claude' | 'codex';

export const VOICE_PROVIDER_LABELS: Record<VoiceCallProvider, string> = {
  claude: 'Claude voice',
  codex: 'Codex Realtime',
};

/** Primary first, then the fallback. Empty means the local voice pipeline. */
export function voiceProviderOrder(choice: VoiceCallProvider, voiceMode: string): VoiceCallProvider[] {
  if (voiceMode === 'stt-tts') return [];
  if (choice === 'claude') return ['claude', 'codex'];
  // Codex Realtime is the default on every chat; Claude voice covers for it,
  // unless the strict Codex setting rules that out.
  return voiceMode === 'codex-realtime' ? ['codex'] : ['codex', 'claude'];
}

export function normalizeVoiceProviderChoice(value: unknown): VoiceCallProvider {
  return value === 'claude' ? 'claude' : 'codex';
}

/** The default voice lives in app settings, so Settings, Jarvis and MCP agree. */
export async function fetchVoiceProviderChoice(fallback: VoiceCallProvider): Promise<VoiceCallProvider> {
  try {
    const response = await fetch('/api/voice/provider', { cache: 'no-store' });
    return response.ok ? normalizeVoiceProviderChoice((await response.json()).voiceProvider) : fallback;
  } catch {
    return fallback;
  }
}

export async function saveVoiceProviderChoice(choice: VoiceCallProvider): Promise<void> {
  const response = await fetch('/api/settings', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ voiceProvider: choice }),
  });
  if (!response.ok) throw new Error('The default voice could not be saved.');
}
