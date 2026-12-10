import type { StateCreator } from 'zustand';

/**
 * Whether the Codex-or-offline-voice prompt (components/voice-model-gate) is on
 * screen. Triggers live in unrelated places (the composer's Live voice start,
 * the PCM player when `/api/voice/tts` answers `needs_voice_model`, a future
 * read-aloud/voice-conversion entry), which is the fan-out that belongs in the
 * shared store. One boolean means one prompt no matter how many triggers fire,
 * and a host-ownership token keeps a second mounted host from drawing a copy.
 */
export type VoiceModelPromptSource = 'live-voice' | 'tts';

export interface VoiceModelGateSlice {
  voiceModelPromptOpen: boolean;
  voiceModelPromptSource: VoiceModelPromptSource;
  /** The user said "not now" in this app session; automatic triggers stay quiet. */
  voiceModelPromptDeclined: boolean;
  voiceModelPromptHost: string | null;
  /** `automatic` triggers respect a prior decline; an explicit click (`force`) never does. */
  requestVoiceModelPrompt: (source: VoiceModelPromptSource, options?: { force?: boolean }) => boolean;
  closeVoiceModelPrompt: (options?: { declined?: boolean }) => void;
  claimVoiceModelPromptHost: (id: string) => boolean;
  releaseVoiceModelPromptHost: (id: string) => void;
}

export const createVoiceModelGateSlice: StateCreator<
  VoiceModelGateSlice,
  [],
  [],
  VoiceModelGateSlice
> = (set, get) => ({
  voiceModelPromptOpen: false,
  voiceModelPromptSource: 'live-voice',
  voiceModelPromptDeclined: false,
  voiceModelPromptHost: null,
  requestVoiceModelPrompt: (source, options) => {
    const state = get();
    if (state.voiceModelPromptDeclined && !options?.force) return false;
    // Already open: keep the richer source (live-voice includes the Codex card).
    set({
      voiceModelPromptOpen: true,
      voiceModelPromptDeclined: options?.force ? false : state.voiceModelPromptDeclined,
      voiceModelPromptSource: state.voiceModelPromptOpen && state.voiceModelPromptSource === 'live-voice' ? 'live-voice' : source,
    });
    return true;
  },
  closeVoiceModelPrompt: (options) => set({
    voiceModelPromptOpen: false,
    ...(options?.declined ? { voiceModelPromptDeclined: true } : {}),
  }),
  claimVoiceModelPromptHost: (id) => {
    const owner = get().voiceModelPromptHost;
    if (owner && owner !== id) return false;
    set({ voiceModelPromptHost: id });
    return true;
  },
  releaseVoiceModelPromptHost: (id) => {
    if (get().voiceModelPromptHost === id) set({ voiceModelPromptHost: null });
  },
});
