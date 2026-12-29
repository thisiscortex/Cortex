'use client';

import { endTurnMetrics, mark } from './metrics';
import { VoiceNarrator } from './narration/coalescer';
import { voicePlayback } from './tts/web-speech';
import type { VoiceNarrationVerbosity } from './types';

type Playback = Pick<typeof voicePlayback, 'begin' | 'push' | 'finish' | 'cancel' | 'narrate'>;
type VoiceEvent = { type: string; text?: unknown; reply?: unknown; name?: unknown; input?: unknown };

const SILENT_PLAYBACK: Playback = {
  begin: () => {}, push: () => {}, finish: async () => {}, cancel: () => {}, narrate: async () => {},
};

/** Owns local voice effects for both draft and existing-session streams. */
export class LocalVoiceTurnPlayback {
  private readonly playback: Playback;
  private readonly narrator: VoiceNarrator;
  private started = false;
  private markedFirstDelta = false;
  private answered = false;
  private answerQueued = false;
  private cancelled = false;
  private metricsEnded = false;

  constructor(private readonly options: {
    language: string;
    narration: VoiceNarrationVerbosity;
    playback?: Playback;
    onReply?: (reply: string) => void;
  }) {
    this.playback = options.playback ?? (options.onReply ? SILENT_PLAYBACK : voicePlayback);
    this.narrator = new VoiceNarrator({
      language: options.language,
      verbosity: options.narration,
      onNarration: (text) => { void this.playback.narrate(text, options.language); },
    });
  }

  markVoiceEngineEvent(event: VoiceEvent): void {
    if (event.type === 'stopped' || event.type === 'error') {
      this.cancel();
      return;
    }
    if (this.cancelled || this.answered || event.type === 'turn') return;
    if (!this.started) {
      this.started = true;
      mark('t3');
      this.narrator.start();
    }
    if (!this.markedFirstDelta && (event.type === 'delta' || event.type === 'done')) {
      this.markedFirstDelta = true;
      mark('t4');
    }
    // Provider deltas include commentary as well as answers. They remain
    // visible in chat, but only the canonical done.reply can enter TTS.
    if (event.type === 'done') {
      this.answered = true;
      this.narrator.markAnswerStarted();
      if (typeof event.reply === 'string') this.options.onReply?.(event.reply);
      if (typeof event.reply === 'string' && event.reply.trim()) {
        this.answerQueued = true;
        this.playback.begin(this.options.language);
        this.playback.push(event.reply);
      }
    } else if (event.type === 'tool') {
      this.narrator.add({ name: String(event.name || ''), input: event.input });
    } else if (event.type === 'thinking') {
      this.narrator.addThinking();
    }
  }

  async finish(): Promise<void> {
    this.narrator.dispose();
    try {
      if (this.answerQueued && !this.cancelled) await this.playback.finish();
    } finally {
      this.endVoiceMetricsOnce();
    }
  }

  cancel(): void {
    if (this.cancelled) return;
    this.cancelled = true;
    this.narrator.dispose();
    this.playback.cancel();
    this.endVoiceMetricsOnce();
  }

  private endVoiceMetricsOnce(): void {
    if (this.metricsEnded) return;
    this.metricsEnded = true;
    endTurnMetrics();
  }
}
