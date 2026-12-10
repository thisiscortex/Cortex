import { describeTool, type VoiceToolEvent } from './describe';
import type { VoiceNarrationVerbosity } from '../types';

export interface VoiceNarratorOptions {
  language: string;
  verbosity?: VoiceNarrationVerbosity;
  onNarration: (text: string) => void;
  now?: () => number;
}

/**
 * Coalesces a long local-agent turn into sparse status phrases. It receives
 * only tool metadata, never reasoning or raw tool arguments.
 */
export class VoiceNarrator {
  private readonly startedAt: number;
  private readonly now: () => number;
  private timer: number | null = null;
  private activity: string | null = null;
  private lastNarration: string | null = null;
  private lastNarrationAt = 0;
  private answerStarted = false;

  constructor(private readonly options: VoiceNarratorOptions) {
    this.now = options.now || (() => Date.now());
    this.startedAt = this.now();
  }

  start(): void {
    if (this.timer !== null) return;
    this.timer = window.setInterval(() => this.flush(), 1_000);
  }

  add(event: VoiceToolEvent): void {
    if (this.verbosity === 'off' || this.verbosity === 'minimal') return;
    const described = describeTool(event, this.options.language);
    if (described.category !== 'other') this.activity = described.text;
  }

  addThinking(): void {
    // Thinking alone is not a new observed action or finding to announce.
  }

  markAnswerStarted(): void {
    this.answerStarted = true;
    this.activity = null;
    this.dispose();
  }

  dispose(): void {
    if (this.timer !== null) window.clearInterval(this.timer);
    this.timer = null;
    this.activity = null;
  }

  flush(): void {
    if (this.verbosity === 'off') return;
    if (this.answerStarted) return;
    const elapsed = this.now() - this.startedAt;
    if (elapsed < 20_000) return;
    if (!this.activity) return;
    const cadence = this.verbosity === 'detailed' ? 10_000 : 30_000;
    if (this.lastNarrationAt && this.now() - this.lastNarrationAt < cadence) return;
    const phrase = this.activity;
    this.activity = null;
    if (phrase === this.lastNarration) return;
    this.lastNarration = phrase;
    this.lastNarrationAt = this.now();
    this.options.onNarration(phrase);
  }

  private get verbosity(): VoiceNarrationVerbosity {
    return this.options.verbosity || 'normal';
  }
}
