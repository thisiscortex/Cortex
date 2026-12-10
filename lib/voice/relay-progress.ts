import type { TurnStreamEvent } from '@/lib/engines/types';
import { describeTool, type VoiceToolCategory } from './narration/describe';
import {
  relayPhrase,
  type RelayLocale,
  type RelayPersona,
  type RelayPhraseKind,
  type SafeSpeechFragment,
} from './relay-phrases';

export interface RelayProgressDecision {
  kind: RelayPhraseKind;
  activity?: string;
  context: string;
  at: number;
}

export interface RelayProgressStats {
  lines: number;
  heartbeats: number;
  largestGapMs: number;
}

/** Only actual executor activity belongs in the speech thread's context. */
export function hasRelayProgressContext(decision: RelayProgressDecision): boolean {
  return Boolean(decision.activity);
}

export class RelayProgressTracker {
  private readonly now: () => number;
  private readonly startedAt: number;
  private readonly milestoneMinGapMs: number;
  private readonly heartbeatLadderMs: readonly number[];
  private lastCategory: VoiceToolCategory | null = null;
  private lastActivity: string | null = null;
  private lastHostActivity: string | null = null;
  private lastDecisionAt: number;
  private nextHeartbeatAt: number;
  private heartbeatIndex = 0;
  private lineCount = 0;
  private heartbeatCount = 0;
  private largestGap = 0;

  constructor(private readonly options: {
    locale: RelayLocale;
    now?: () => number;
    milestoneMinGapMs?: number;
    heartbeatLadderMs?: readonly number[];
  }) {
    this.now = options.now || Date.now;
    this.startedAt = this.now();
    this.lastDecisionAt = this.startedAt;
    this.milestoneMinGapMs = options.milestoneMinGapMs ?? 8_000;
    this.heartbeatLadderMs = options.heartbeatLadderMs?.length
      ? options.heartbeatLadderMs
      : [15_000, 30_000, 60_000];
    this.nextHeartbeatAt = this.startedAt + this.heartbeatLadderMs[0];
  }

  private decision(kind: RelayPhraseKind, activity?: string): RelayProgressDecision {
    const at = this.now();
    const gap = Math.max(0, at - this.lastDecisionAt);
    this.largestGap = Math.max(this.largestGap, gap);
    this.lastDecisionAt = at;
    this.lineCount += 1;
    if (kind === 'heartbeat') this.heartbeatCount += 1;
    return {
      kind,
      ...(activity ? { activity } : {}),
      context: activity || '',
      at,
    };
  }

  onEvent(event: TurnStreamEvent): RelayProgressDecision | null {
    if (event.type === 'message') return null;
    const now = this.now();
    let category: VoiceToolCategory = 'other';
    let activity: string | null = null;
    if (event.type === 'tool') {
      const described = describeTool(event, this.options.locale);
      category = described.category;
      activity = described.category === 'other' ? null : described.text;
    }
    if (!activity) return null;
    const firstActivity = this.lastCategory === null && this.lastActivity === null;
    const changed = category !== this.lastCategory || activity !== this.lastActivity;
    this.lastCategory = category;
    this.lastActivity = activity;
    // Speak the first observed action immediately, then only changed activity.
    if (!changed || (!firstActivity && now - this.lastDecisionAt < this.milestoneMinGapMs)) return null;
    this.nextHeartbeatAt = now + this.heartbeatLadderMs[0];
    this.heartbeatIndex = 0;
    return this.decision('milestone', activity);
  }

  onTick(observe?: (tick: RelayProgressDecision) => RelayProgressDecision): RelayProgressDecision | null {
    const now = this.now();
    if (now < this.nextHeartbeatAt) return null;
    // A timer is not new evidence of work. The host may enrich this observation
    // with a live Builder phase; otherwise it has no speech or model context.
    this.heartbeatIndex = Math.min(this.heartbeatIndex + 1, this.heartbeatLadderMs.length - 1);
    this.nextHeartbeatAt = now + this.heartbeatLadderMs[this.heartbeatIndex];
    const observed = observe?.({ kind: 'heartbeat', context: '', at: now });
    if (!observed?.activity || observed.activity === this.lastHostActivity) return null;
    this.lastHostActivity = observed.activity;
    this.lastActivity = observed.activity;
    return { ...this.decision('heartbeat', observed.activity), context: observed.context };
  }

  onCompleted(status: 'completed' | 'failed' | 'cancelled'): RelayProgressDecision | null {
    return status === 'completed' ? this.decision('finishing') : null;
  }

  snapshot(): { elapsedMs: number; lastActivity: string | null; lines: number } {
    return { elapsedMs: Math.max(0, this.now() - this.startedAt), lastActivity: this.lastActivity, lines: this.lineCount };
  }

  stats(): RelayProgressStats {
    return { lines: this.lineCount, heartbeats: this.heartbeatCount, largestGapMs: this.largestGap };
  }
}

export class PhraseBankSpeaker {
  private readonly now: () => number;
  private readonly startedAt: number;
  private readonly spoken: Array<{ at: number; text: string; kind: RelayPhraseKind }> = [];
  private lastSpokenActivity: string | null = null;
  private pending: { decision: RelayProgressDecision; ticks: number } | null = null;
  private suppressed = 0;

  constructor(private readonly options: {
    persona: () => RelayPersona;
    locale: RelayLocale;
    now?: () => number;
    spokenBudget?: { windowMs: number; maxLines: number; maxChars: number };
    isChannelBusy?: () => boolean;
  }) {
    this.now = options.now || Date.now;
    this.startedAt = this.now();
  }

  private render(decision: RelayProgressDecision): SafeSpeechFragment | null {
    if (!decision.activity || decision.activity === this.lastSpokenActivity) return null;
    const phrase = relayPhrase({
      kind: decision.kind,
      locale: this.options.locale,
      persona: this.options.persona(),
      activity: decision.activity,
      variant: 0,
    });
    if (!phrase) return null;
    const now = this.now();
    if (now - this.startedAt < 20_000) return null;
    const budget = this.options.spokenBudget || { windowMs: 120_000, maxLines: 2, maxChars: 160 };
    while (this.spoken[0] && now - this.spoken[0].at >= budget.windowMs) this.spoken.shift();
    const lastSpeech = this.spoken.at(-1);
    if (lastSpeech && now - lastSpeech.at < 30_000) return null;
    const chars = this.spoken.reduce((sum, item) => sum + item.text.length, 0);
    if (this.spoken.length >= budget.maxLines || chars + phrase.length > budget.maxChars) return null;
    this.lastSpokenActivity = decision.activity;
    this.spoken.push({ at: now, text: phrase, kind: decision.kind });
    return phrase;
  }

  speechFor(decision: RelayProgressDecision): SafeSpeechFragment | null {
    if (this.options.isChannelBusy?.()) {
      this.pending = { decision, ticks: 0 };
      return null;
    }
    return this.render(decision);
  }

  retryPending(): SafeSpeechFragment | null {
    if (!this.pending) return null;
    if (this.options.isChannelBusy?.()) {
      this.pending.ticks += 1;
      if (this.pending.ticks >= 3) {
        this.pending = null;
        this.suppressed += 1;
      }
      return null;
    }
    const decision = this.pending.decision;
    this.pending = null;
    return this.render(decision);
  }

  clearPending(): void {
    this.pending = null;
  }

  cancelPending(kind: RelayPhraseKind): void {
    if (this.pending?.decision.kind !== kind) return;
    this.pending = null;
    this.suppressed += 1;
  }

  stats(): { suppressed: number } {
    return { suppressed: this.suppressed };
  }
}
