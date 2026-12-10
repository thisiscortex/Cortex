export const VOICE_TURN_STALLS = ['input_endpoint_stalled', 'input_transport_stalled', 'speech_response_stalled', 'relay_routing_stalled'] as const;
export type VoiceTurnStall = typeof VOICE_TURN_STALLS[number];
export const isVoiceTurnStall = (value: unknown): value is VoiceTurnStall =>
  typeof value === 'string' && (VOICE_TURN_STALLS as readonly string[]).includes(value);
type Sample = { captureAudioLevel: number | null; captureTotalAudioEnergy: number | null; outboundPacketsSent: number | null };
type Options = {
  enabled: () => boolean;
  inputTrackEnded?: () => boolean;
  sample: () => Promise<Sample>;
  onStall: (reason: VoiceTurnStall, packetsDelta: number, level: number | null, energyDelta: number | null, stillCurrent: () => boolean) => boolean | void | Promise<boolean | void>;
};

/** Detect missing protocol edges, never turn a partial transcript into work.
 * Long executor tasks have no deadline here; the reply timer starts at a host
 * result. Quiet input must be independently confirmed by capture statistics. */
export class RealtimeTurnHealth {
  private phase: 'idle' | 'input' | 'tool' | 'reply' = 'idle';
  private since = 0;
  private lastHostResultAt = 0;
  private userSequence = 0;
  private readonly turns = new Set<string>();
  private replied = false;
  private delegated = false;
  private resultAvailable = false;
  private version = 0;
  private baseline: { sample: Sample; at: number; version: number } | null = null;
  private stopped = false;
  private ticking = false;
  private endedObserved = false;
  private readonly timer: ReturnType<typeof setInterval>;

  constructor(private readonly options: Options, private readonly timeoutMs = 20_000) {
    this.timer = setInterval(() => { void this.check(); }, 1_000);
  }

  get hasUserInput(): boolean { return this.userSequence > 0 || this.phase !== 'idle'; }

  onRealtimeEvent(event: Record<string, any>, forwarded: boolean, now = Date.now()): void {
    const turn = event.turn;
    if (event.type === 'turn.created' && turn?.role === 'user' && typeof turn.id === 'string') {
      if (!this.turns.has(turn.id)) {
        this.turns.add(turn.id);
        if (this.turns.size > 64) this.turns.delete(this.turns.values().next().value!);
        this.userSequence++;
        this.replied = false;
        this.delegated = false;
        this.resultAvailable = false;
        this.setPhase('input', now);
      }
    } else if (event.type === 'input_transcript.added' && event.item?.text) {
      this.setPhase(this.delegated && !this.resultAvailable ? 'tool' : 'input', now);
    } else if (event.type === 'delegation.created') {
      this.delegated = true;
      this.setPhase('tool', now);
    } else if (event.type === 'turn.done' && turn?.role === 'user') {
      if (!this.replied) this.setPhase(this.delegated && !this.resultAvailable ? 'tool' : 'reply', now);
    } else if (forwarded && (event.type === 'output_transcript.added' && event.item?.text
      || event.type === 'turn.done' && turn?.role === 'assistant' && turn.transcript)) {
      this.replied = true;
      this.setPhase('idle', now);
    }
  }

  onHostEvent(event: Record<string, unknown>, now = Date.now()): void {
    if (event.type === 'speech_result_available') this.lastHostResultAt = now;
    if (!this.replied && event.role === 'user') {
      if (event.type === 'transcript' && event.delta) this.setPhase(this.delegated && !this.resultAvailable ? 'tool' : 'input', now);
      else if (event.type === 'transcript_done') this.setPhase(this.delegated && !this.resultAvailable ? 'tool' : 'reply', now);
    }
    if (event.type === 'speech_result_available' && this.phase !== 'idle' && !this.replied) {
      this.resultAvailable = true;
      this.setPhase('reply', now);
    }
  }

  private setPhase(phase: typeof this.phase, now: number): void {
    this.phase = phase;
    this.since = now;
    this.version++;
    this.baseline = null;
  }

  /** Public for deterministic time/race tests; the production timer uses it too. */
  async check(now = Date.now()): Promise<void> {
    const ended = this.options.inputTrackEnded?.() === true;
    if (!ended && this.endedObserved) {
      this.endedObserved = false;
      this.setPhase(this.replied ? 'idle' : this.phase, now);
    }
    if (!this.stopped && ended && this.options.enabled() && (!this.endedObserved || this.phase === 'idle')) {
      this.endedObserved = true;
      this.setPhase('input', now - this.timeoutMs);
    }
    if (this.stopped || this.ticking || this.phase === 'idle'
      || now - this.since < (this.phase === 'tool' ? 3 * this.timeoutMs : this.timeoutMs) || now - this.lastHostResultAt < 8_000 || !this.options.enabled()) {
      this.baseline = null;
      return;
    }
    this.ticking = true;
    const version = this.version;
    try {
      const sample = await this.options.sample();
      if (this.stopped || version !== this.version || !this.options.enabled()
        || (ended && this.options.inputTrackEnded?.() !== true)) return;
      const previous = this.baseline;
      this.baseline = { sample, at: now, version };
      if (!previous || now - previous.at < 750 || previous.version !== version) return;
      const seconds = (now - previous.at) / 1_000;
      const energyQuiet = sample.captureTotalAudioEnergy !== null && previous.sample.captureTotalAudioEnergy !== null
        && sample.captureTotalAudioEnergy >= previous.sample.captureTotalAudioEnergy
        && (sample.captureTotalAudioEnergy - previous.sample.captureTotalAudioEnergy) / seconds < 0.0001;
      const levelQuiet = sample.captureAudioLevel !== null && previous.sample.captureAudioLevel !== null
        && sample.captureAudioLevel < 0.01 && previous.sample.captureAudioLevel < 0.01;
      const hasLevel = sample.captureAudioLevel !== null && previous.sample.captureAudioLevel !== null;
      const hasEnergy = sample.captureTotalAudioEnergy !== null && previous.sample.captureTotalAudioEnergy !== null;
      if (!ended && ((!hasLevel && !hasEnergy) || (hasLevel && !levelQuiet) || (hasEnergy && !energyQuiet))) return;
      const packetsDelta = sample.outboundPacketsSent !== null && previous.sample.outboundPacketsSent !== null
        ? Math.max(0, sample.outboundPacketsSent - previous.sample.outboundPacketsSent) : -1;
      const reason: VoiceTurnStall = ended ? 'input_transport_stalled' : this.phase === 'tool' ? 'relay_routing_stalled'
        : this.phase === 'reply' ? 'speech_response_stalled'
        : packetsDelta === 0 ? 'input_transport_stalled' : 'input_endpoint_stalled';
      const stalledPhase = this.phase;
      this.setPhase('idle', now);
      const stalledVersion = this.version;
      const accepted = await this.options.onStall(reason, packetsDelta, sample.captureAudioLevel,
        hasEnergy ? Math.max(0, sample.captureTotalAudioEnergy! - previous.sample.captureTotalAudioEnergy!) : null,
        () => !this.stopped && this.version === stalledVersion && this.options.enabled());
      if (accepted === false && !this.stopped && this.version === stalledVersion) {
        this.setPhase(stalledPhase, now - (stalledPhase === 'tool' ? 3 * this.timeoutMs : this.timeoutMs) + 3_000);
      }
    } catch { /* Missing browser statistics are not permission to replay speech. */ }
    finally { this.ticking = false; }
  }

  stop(): void {
    this.stopped = true;
    clearInterval(this.timer);
    this.baseline = null;
  }
}
