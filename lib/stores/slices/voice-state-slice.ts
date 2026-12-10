import type { StateCreator } from 'zustand';
import type {
  VoiceFilterPreset,
  VoiceModePreference,
  VoiceNarrationVerbosity,
} from '@/lib/voice/types';
import type { RealtimePersonaId } from '@/lib/voice/persona';
import {
  DEFAULT_VOICE_FILTER_PRESET,
  DEFAULT_VOICE_MODE_PREFERENCE,
} from '@/lib/voice/types';
import { DEFAULT_REALTIME_PERSONA } from '@/lib/voice/persona';

export interface VoiceStateSlice {
  voiceMode: VoiceModePreference;
  voiceNarration: VoiceNarrationVerbosity;
  voiceFilter: VoiceFilterPreset;
  voicePersona: RealtimePersonaId;
  setVoiceMode: (mode: VoiceModePreference) => void;
  setVoiceNarration: (verbosity: VoiceNarrationVerbosity) => void;
  setVoiceFilter: (filter: VoiceFilterPreset) => void;
  setVoicePersona: (persona: RealtimePersonaId) => void;
}

export const createVoiceStateSlice: StateCreator<
  VoiceStateSlice,
  [],
  [],
  VoiceStateSlice
> = (set) => ({
  voiceMode: DEFAULT_VOICE_MODE_PREFERENCE,
  voiceNarration: 'normal',
  voiceFilter: DEFAULT_VOICE_FILTER_PRESET,
  voicePersona: DEFAULT_REALTIME_PERSONA,
  setVoiceMode: (voiceMode) => set({ voiceMode }),
  setVoiceNarration: (voiceNarration) => set({ voiceNarration }),
  setVoiceFilter: (voiceFilter) => set({ voiceFilter }),
  setVoicePersona: (voicePersona) => set({ voicePersona }),
});
