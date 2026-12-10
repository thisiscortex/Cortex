'use client';

import { mark } from '@/lib/voice/metrics';
import { PcmTts } from './pcm-tts';
import type { VoiceFilterPreset, VoiceTtsProvider } from '@/lib/voice/types';

export type VoiceProfile = 'answer' | 'narration';
export type VoicePlaybackEvent = {
  phase: 'start' | 'end';
  profile: VoiceProfile;
};
type VoicePlaybackListener = (event: VoicePlaybackEvent) => void;

class SilentTts {
  push(_delta: string): void {}
  finish(): Promise<void> {
    mark('t8');
    return Promise.resolve();
  }
  cancel(): void {}
}

type VoiceTtsInstance = Pick<SilentTts, 'push' | 'finish' | 'cancel'>;

let activeAnswer: VoiceTtsInstance | null = null;
let activeNarration: VoiceTtsInstance | null = null;
// `activeAnswer` is the current audible sink, while this language marks the
// logical streamed answer. Deaf cancels buffered audio immediately but keeps
// the logical stream open so Undeaf can attach a fresh sink for later chunks.
let activeAnswerStreamLanguage: string | null = null;
let configuredTts: VoiceTtsProvider = 'none';
let configuredDuplex = false;
let configuredVoiceFilter: VoiceFilterPreset = 'cinematic';
let sharedAudioContext: AudioContext | null = null;
let outputMuted = false;
let heardChunks: string[] = [];
const playbackListeners = new Set<VoicePlaybackListener>();

function emitPlayback(event: VoicePlaybackEvent): void {
  for (const listener of playbackListeners) listener(event);
}

function pcmEnabled(): boolean {
  return configuredTts === 'gpt-4o-mini-tts' || configuredTts === 'pcm';
}

function rememberHeard(text: string): void {
  if (!text.trim()) return;
  heardChunks.push(text.trim());
  if (heardChunks.join(' ').length > 1200) heardChunks = heardChunks.slice(-6);
}

function createTts(language: string, profile: VoiceProfile): VoiceTtsInstance {
  if (!outputMuted && pcmEnabled()) {
    return new PcmTts(
      language,
      profile,
      sharedAudioContext ?? undefined,
      profile === 'answer' ? rememberHeard : undefined,
      () => emitPlayback({ phase: 'start', profile }),
      () => emitPlayback({ phase: 'end', profile }),
      configuredVoiceFilter,
    );
  }
  return new SilentTts();
}

export const voicePlayback = {
  subscribe(listener: VoicePlaybackListener): () => void {
    playbackListeners.add(listener);
    return () => playbackListeners.delete(listener);
  },
  configure(options: { tts?: VoiceTtsProvider; duplex?: boolean; audioContext?: AudioContext | null; voiceFilter?: VoiceFilterPreset }): void {
    configuredTts = options.tts ?? 'none';
    configuredDuplex = options.duplex === true && pcmEnabled();
    sharedAudioContext = options.audioContext ?? null;
    configuredVoiceFilter = options.voiceFilter || 'cinematic';
  },
  setVoiceFilter(voiceFilter: VoiceFilterPreset): void {
    configuredVoiceFilter = voiceFilter;
  },
  setOutputMuted(muted: boolean): void {
    if (outputMuted === muted) return;
    outputMuted = muted;
    if (muted) {
      activeAnswer?.cancel();
      activeAnswer = null;
      activeNarration?.cancel();
      activeNarration = null;
      return;
    }
    // Do not replay text generated while Deaf. A fresh PCM sink receives only
    // chunks that arrive after Undeaf, matching realtime gain-mute semantics.
    if (activeAnswerStreamLanguage) {
      activeAnswer?.cancel();
      activeAnswer = createTts(activeAnswerStreamLanguage, 'answer');
    }
  },
  isDuplex(): boolean {
    return configuredDuplex;
  },
  begin(language: string): void {
    activeNarration?.cancel();
    activeNarration = null;
    activeAnswer?.cancel();
    heardChunks = [];
    activeAnswerStreamLanguage = language;
    activeAnswer = createTts(language, 'answer');
  },
  push(delta: string): void {
    // The actual answer always wins over commentary, even mid-word.
    activeNarration?.cancel();
    activeNarration = null;
    activeAnswer?.push(delta);
  },
  async finish(): Promise<void> {
    const answer = activeAnswer;
    activeAnswerStreamLanguage = null;
    if (!answer) return;
    await answer.finish();
    if (activeAnswer === answer) activeAnswer = null;
  },
  cancel(): void {
    activeAnswerStreamLanguage = null;
    activeAnswer?.cancel();
    activeAnswer = null;
    activeNarration?.cancel();
    activeNarration = null;
  },
  cancelNarration(): void {
    activeNarration?.cancel();
    activeNarration = null;
  },
  announce(text: string, language: string): Promise<void> {
    // Approval/error announcements address the user directly through the same
    // PCM Jarvis provider. If no PCM provider is available, stay silent.
    activeNarration?.cancel();
    activeNarration = null;
    activeAnswer?.cancel();
    activeAnswerStreamLanguage = null;
    activeAnswer = createTts(language, 'answer');
    activeAnswer.push(text);
    return activeAnswer.finish();
  },
  narrate(text: string, language: string): Promise<void> {
    activeNarration?.cancel();
    const narration = createTts(language, 'narration');
    activeNarration = narration;
    narration.push(`${text}.`);
    return narration.finish().finally(() => {
      if (activeNarration === narration) activeNarration = null;
    });
  },
  consumeHeardPrefix(): string {
    const value = heardChunks.join(' ').trim();
    heardChunks = [];
    return value;
  },
  playAcknowledgement(): void {
    if (outputMuted) return;
    const ctx = sharedAudioContext;
    if (!ctx || ctx.state === 'closed') return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = 660;
    gain.gain.setValueAtTime(0.0001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.05, ctx.currentTime + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.16);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.18);
  },
};
