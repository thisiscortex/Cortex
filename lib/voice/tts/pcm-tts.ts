'use client';

import { mark } from '@/lib/voice/metrics';
import { useAppStore } from '@/lib/stores/app-store';
import { CINEMATIC_BRITISH_INSTRUCTION } from '@/lib/voice/voice-profile';
import { SentenceChunker } from './chunker';
import { PcmPlayer } from './pcm-player';
import type { VoiceProfile } from './web-speech';
import { DEFAULT_VOICE_FILTER_PRESET, type VoiceFilterPreset } from '@/lib/voice/types';

// A warm provider normally responds in under a second. Keep a longer ceiling
// for a first request that reaches an isolated server worker or waits behind a
// cancelled narration chunk; the timeout does not delay warm playback.
const TTS_RESPONSE_TIMEOUT_MS = 10_000;
// Pocket and hosted providers stream PCM.  A response that does not produce its
// first audio quickly is unhealthy, rather than a normal completed-waveform
// delay as it was for the earlier local voice path.
const TTS_FIRST_AUDIO_TIMEOUT_MS = 10_000;
// Let complete short answers ("Yes.", for example) speak immediately. Pocket
// streams long text internally, so a final-only answer can remain a natural
// thought instead of being split into artificial 24-character clauses.
const LOW_LATENCY_FIRST_SENTENCE_MINIMUM_CHARS = 4;
const STREAMING_PREFERRED_CHUNK_CHARS = 480;
const STREAMING_COMPLETE_SENTENCE_SLACK_CHARS = 480;
const STREAMING_CLAUSE_MINIMUM_CHARS = 480;

export class PcmTts {
  private readonly chunker = new SentenceChunker({
    firstMinimumChars: LOW_LATENCY_FIRST_SENTENCE_MINIMUM_CHARS,
    preferredChunkChars: STREAMING_PREFERRED_CHUNK_CHARS,
    completeSentenceSlackChars: STREAMING_COMPLETE_SENTENCE_SLACK_CHARS,
    clauseMinimumChars: STREAMING_CLAUSE_MINIMUM_CHARS,
  });
  private readonly player: PcmPlayer;
  private queue: Promise<void> = Promise.resolve();
  private cancelled = false;
  private firstEnqueue = true;
  private activeRequest: AbortController | null = null;
  private playbackStarted = false;
  private playbackEnded = false;
  private readonly playbackId = crypto.randomUUID();
  private sequence = 0;

  constructor(
    private readonly language: string,
    private readonly profile: VoiceProfile = 'answer',
    ctx?: AudioContext,
    private readonly onChunkStarted?: (text: string) => void,
    private readonly onPlaybackStarted?: () => void,
    private readonly onPlaybackEnded?: () => void,
    private readonly voiceFilter: VoiceFilterPreset = DEFAULT_VOICE_FILTER_PRESET,
  ) {
    this.player = new PcmPlayer(ctx);
    this.player.setMarks(() => mark('t6'), () => {
      mark('t7');
      if (this.playbackStarted) return;
      this.playbackStarted = true;
      this.onPlaybackStarted?.();
    });
  }

  push(delta: string): void {
    for (const chunk of this.chunker.push(delta)) this.enqueue(chunk);
  }

  finish(): Promise<void> {
    for (const chunk of this.chunker.flush()) this.enqueue(chunk);
    return this.queue.then(async () => {
      await this.player.whenDrained();
      mark('t8');
      this.endPlayback();
    });
  }

  cancel(): void {
    this.cancelled = true;
    this.activeRequest?.abort();
    this.activeRequest = null;
    this.player.stopNow();
    this.endPlayback();
  }

  private endPlayback(): void {
    if (!this.playbackStarted || this.playbackEnded) return;
    this.playbackEnded = true;
    this.onPlaybackEnded?.();
  }

  private enqueue(text: string): void {
    if (this.firstEnqueue) {
      this.firstEnqueue = false;
      mark('t5');
    }
    this.queue = this.queue.then(() => this.speak(text));
  }

  private async speak(text: string): Promise<void> {
    if (this.cancelled || !text.trim()) return;
    const controller = new AbortController();
    this.activeRequest = controller;
    const timeout = window.setTimeout(() => controller.abort(), TTS_RESPONSE_TIMEOUT_MS);
    try {
      const response = await fetch('/api/voice/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          text,
          lang: this.language,
          instruction: this.profile === 'answer' ? CINEMATIC_BRITISH_INSTRUCTION : undefined,
          playbackId: this.playbackId,
          sequence: this.sequence++,
          voiceFilter: this.voiceFilter,
        }),
      }).catch(() => null);
      window.clearTimeout(timeout);
      // Typed `needs_voice_model`: nothing can speak and the offline voice is not
      // downloaded. Ask once (the store keeps a single prompt) instead of staying silent forever.
      if (response?.status === 409) { useAppStore.getState().requestVoiceModelPrompt('tts'); return; }
      if (!response?.ok || !response.body || response.status === 204) return;

      const reader = response.body.getReader();
      let started = false;
      let ended = false;
      const firstAudioTimeout = window.setTimeout(() => controller.abort(), TTS_FIRST_AUDIO_TIMEOUT_MS);
      try {
        for (;;) {
          const { value, done } = await reader.read().catch(() => ({ value: undefined, done: true }));
          if (done) {
            ended = true;
            break;
          }
          if (this.cancelled) break;
          if (!value?.byteLength) continue;
          if (!started) {
            started = true;
            window.clearTimeout(firstAudioTimeout);
            this.onChunkStarted?.(text);
          }
          this.player.writePcm16(value);
        }
      } finally {
        window.clearTimeout(firstAudioTimeout);
        if (!ended) await reader.cancel().catch(() => {});
      }
    } finally {
      window.clearTimeout(timeout);
      if (this.activeRequest === controller) this.activeRequest = null;
    }
  }
}
