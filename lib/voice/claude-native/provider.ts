/** Which service speaks on a Jarvis call. The chat's provider still does the work. */
export type VoiceCallProvider = 'claude' | 'codex';
export type VoiceProviderChoice = VoiceCallProvider | 'auto';

export const VOICE_PROVIDER_LABELS: Record<VoiceCallProvider, string> = {
  claude: 'Claude voice',
  codex: 'Codex Realtime',
};

const STORAGE_KEY = 'cortex.voiceProvider';

/** Primary first, then the fallback. Empty means the local voice pipeline. */
export function voiceProviderOrder(
  choice: VoiceProviderChoice,
  chatProvider: string,
  voiceMode: string,
): VoiceCallProvider[] {
  if (voiceMode === 'stt-tts') return [];
  if (choice === 'claude') return ['claude', 'codex'];
  if (choice === 'codex') return ['codex', 'claude'];
  // A strict Codex setting was an explicit choice; only the picker overrides it.
  if (voiceMode === 'codex-realtime') return ['codex'];
  if (chatProvider === 'claude') return ['claude', 'codex'];
  if (chatProvider === 'codex') return ['codex', 'claude'];
  return ['codex'];
}

export function readVoiceProviderChoice(): VoiceProviderChoice {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    return value === 'claude' || value === 'codex' ? value : 'auto';
  } catch {
    return 'auto';
  }
}

export function writeVoiceProviderChoice(choice: VoiceProviderChoice): void {
  try {
    if (choice === 'auto') window.localStorage.removeItem(STORAGE_KEY);
    else window.localStorage.setItem(STORAGE_KEY, choice);
  } catch {
    // The choice then lasts only for this call.
  }
}
